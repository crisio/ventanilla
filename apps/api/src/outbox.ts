import type { AuditEntry, CustomerAccount, CustomerHit, DataPort, Payment, SessionRecord } from '@ventanilla/core';

/**
 * Escrituras que no se pueden perder. Si D1 no contesta justo cuando el banco aprobó, el
 * hub ya no volvería a pedirlo: aquí se guardan en el propio Durable Object y la alarma
 * las repite hasta que entren. Todas son idempotentes.
 */

type Callback = Parameters<DataPort['addCallback']>[0];
type Outage = Parameters<DataPort['addOutage']>[0];
export type Job =
  | { op: 'updatePayment' | 'settlePayment'; value: Payment }
  | { op: 'saveSession'; value: SessionRecord }
  | { op: 'addCallback'; value: Callback }
  | { op: 'addOutage'; value: Outage };

const FIRST_WAIT = 5_000;
const LONGEST_WAIT = 5 * 60_000;

export class Outbox {
  constructor(private readonly sql: SqlStorage, private readonly onChange: () => void) {
    sql.exec('CREATE TABLE IF NOT EXISTS outbox (key TEXT PRIMARY KEY, job TEXT NOT NULL, tries INTEGER NOT NULL, next_at INTEGER NOT NULL)');
  }

  get(key: string): Job | null {
    const row = this.sql.exec<{ job: string }>('SELECT job FROM outbox WHERE key = ?', key).toArray()[0];
    return row ? (JSON.parse(row.job) as Job) : null;
  }
  put(key: string, job: Job): void {
    this.sql.exec(
      'INSERT INTO outbox (key, job, tries, next_at) VALUES (?1, ?2, 0, ?3) ON CONFLICT (key) DO UPDATE SET job = excluded.job',
      key, JSON.stringify(job), Date.now() + FIRST_WAIT,
    );
    this.onChange();
  }
  drop(key: string): void {
    this.sql.exec('DELETE FROM outbox WHERE key = ?', key);
  }
  /** Facturas que el banco ya cobró y D1 todavía muestra pendientes. */
  settling(customerCode: string): Set<string> {
    const rows = this.sql.exec<{ id: string }>(
      `SELECT i.value AS id FROM outbox, json_each(outbox.job, '$.value.invoiceIds') AS i
       WHERE json_extract(outbox.job, '$.op') = 'settlePayment' AND json_extract(outbox.job, '$.value.customerCode') = ?`,
      customerCode,
    );
    return new Set(rows.toArray().map((r) => r.id));
  }
  nextAt(): number | null {
    return this.sql.exec<{ at: number | null }>('SELECT MIN(next_at) AS at FROM outbox').one().at;
  }

  async flush(apply: (job: Job) => Promise<void>): Promise<void> {
    const due = this.sql.exec<{ key: string; job: string; tries: number }>('SELECT key, job, tries FROM outbox WHERE next_at <= ? ORDER BY next_at LIMIT 50', Date.now()).toArray();
    for (const row of due) {
      try {
        await apply(JSON.parse(row.job) as Job);
        // Si mientras tanto llegó una versión más nueva de lo mismo, esa se queda esperando su turno.
        this.sql.exec('DELETE FROM outbox WHERE key = ? AND job = ?', row.key, row.job);
      } catch (e) {
        const wait = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** Math.min(row.tries + 1, 10));
        this.sql.exec('UPDATE outbox SET tries = tries + 1, next_at = ? WHERE key = ?', Date.now() + wait, row.key);
        console.error('pendiente sin guardar', row.key, e instanceof Error ? e.message : '');
      }
    }
  }
}

export class SafeData implements DataPort {
  constructor(private readonly db: DataPort, private readonly box: Outbox, private readonly keepAlive: (p: Promise<unknown>) => void) {}

  /** Lo cobrado que sigue en espera se da por pagado: si no, se le ofrecería pagarlo otra vez. */
  async findCustomer(code: string): Promise<CustomerAccount | null> {
    // Antes de leer D1: si la liquidación entra mientras tanto, la respuesta puede ser la de antes.
    const paid = this.box.settling(code);
    const a = await this.db.findCustomer(code);
    if (!a || paid.size === 0) return a;
    const invoices = a.invoices.map((i) => (paid.has(i.id) ? { ...i, status: 'pagada' as const } : i));
    return { ...a, invoices, status: invoices.some((i) => i.status === 'pendiente') ? a.status : 'activo' };
  }
  searchCustomers(query: string): Promise<CustomerHit[]> { return this.db.searchCustomers(query); }
  /** Este sí debe fallar en voz alta: sin registro no se enciende el lector. */
  createPayment(p: Payment): Promise<void> { return this.db.createPayment(p); }

  updatePayment(p: Payment): Promise<void> {
    const key = `cobro:${p.id}`;
    // Con la liquidación en espera, lo nuevo viaja con ella; adelantarse la perdería.
    if (this.box.get(key)?.op === 'settlePayment') {
      this.box.put(key, { op: 'settlePayment', value: p });
      return Promise.resolve();
    }
    return this.write(key, { op: 'updatePayment', value: p });
  }

  /**
   * El banco ya cobró, así que pase lo que pase el cliente ve su aprobación. Sin D1 se
   * responde "por revisar" y las facturas se marcan en cuanto vuelva.
   */
  async settlePayment(p: Payment): Promise<{ account: CustomerAccount | null; clean: boolean }> {
    const key = `cobro:${p.id}`;
    try {
      const r = await twice(() => this.db.settlePayment(p));
      this.box.drop(key);
      return r;
    } catch {
      this.box.put(key, { op: 'settlePayment', value: p });
      return { account: null, clean: false };
    }
  }

  saveSession(r: SessionRecord): Promise<void> { return this.write(`visita:${r.id}`, { op: 'saveSession', value: r }); }
  addCallback(r: Callback): Promise<void> { return this.write(`llamada:${r.id}`, { op: 'addCallback', value: r }); }
  addOutage(r: Outage): Promise<void> { return this.write(`falla:${r.id}`, { op: 'addOutage', value: r }); }

  /** El hub no espera a la bitácora; el objeto sí, para no dormirse antes de escribirla. */
  audit(e: AuditEntry): Promise<void> {
    const job = twice(() => this.db.audit(e)).catch(() => console.error('bitácora sin guardar', e.action));
    this.keepAlive(job);
    return job;
  }

  flush(): Promise<void> { return this.box.flush((job) => this.apply(job)); }

  private async write(key: string, job: Job): Promise<void> {
    try {
      await twice(() => this.apply(job));
      this.box.drop(key);
    } catch {
      this.box.put(key, job);
    }
  }

  private async apply(job: Job): Promise<void> {
    switch (job.op) {
      case 'updatePayment': return this.db.updatePayment(job.value);
      case 'settlePayment': await this.db.settlePayment(job.value); return;
      case 'saveSession': return this.db.saveSession(job.value);
      case 'addCallback': return this.db.addCallback(job.value);
      case 'addOutage': return this.db.addOutage(job.value);
    }
  }
}

const twice = <T>(fn: () => Promise<T>): Promise<T> => fn().catch(fn);
