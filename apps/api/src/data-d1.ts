import {
  normalize,
  type AuditEntry, type CustomerAccount, type CustomerHit, type DataPort, type Invoice, type Payment, type PaymentState, type ServiceStatus, type SessionRecord,
} from '@ventanilla/core';
import { sha256 } from './crypto.ts';

/** Clientes, facturas y cobros en D1, con las mismas reglas que `MemoryData` del núcleo. */

interface CustomerRow { code: string; name: string; last4: string; town: string; plan: string; status: ServiceStatus }
interface InvoiceRow { id: string; period: string; amount_cents: number; due_date: string; status: Invoice['status'] }

/** Un cobro tal como está guardado, para listarlo o armar un recibo. */
export interface StoredPayment {
  id: string;
  kiosk_id: string;
  customer_code: string;
  amount_cents: number;
  currency: 'HNL';
  state: PaymentState;
  requested_by: string;
  session_id: string;
  created_at: number;
  expires_at: number;
  simulated: number;
  auth_code: string | null;
  last4: string | null;
  brand: string | null;
  decline_reason: string | null;
  decided_at: number | null;
  needs_review: number;
  receipt_key_hash: string | null;
}

/** Los pagados de hace años no ayudan a nadie en una llamada. */
const PAID_SHOWN = 12;

export class D1DataPort implements DataPort {
  constructor(private readonly db: D1Database) {}

  async findCustomer(code: string): Promise<CustomerAccount | null> {
    const [c, i] = await this.db.batch<unknown>([
      this.db.prepare('SELECT code, name, substr(phone, -4) AS last4, town, plan, status FROM customers WHERE code = ?1').bind(code),
      this.db.prepare(
        `SELECT id, period, amount_cents, due_date, status FROM invoices
         WHERE customer_code = ?1 AND (status = 'pendiente' OR id IN (
           SELECT id FROM invoices WHERE customer_code = ?1 AND status = 'pagada' ORDER BY period DESC LIMIT ${PAID_SHOWN}))
         ORDER BY period, id`,
      ).bind(code),
    ]);
    const row = c?.results[0] as CustomerRow | undefined;
    if (!row) return null;
    return {
      code: row.code, name: row.name, town: row.town, plan: row.plan, status: row.status,
      phoneMasked: row.last4 ? `•••• ${row.last4}` : '',
      invoices: ((i?.results ?? []) as InvoiceRow[]).map((v) => ({ id: v.id, period: v.period, amountCents: v.amount_cents, dueDate: v.due_date, status: v.status })),
    };
  }

  async searchCustomers(query: string): Promise<CustomerHit[]> {
    const words = normalize(query).split(' ').filter(Boolean).slice(0, 8);
    if (words.length === 0) return [];
    const where = words.map((_, n) => `instr(c.search, ?${n + 1}) > 0`).join(' AND ');
    const { results } = await this.db.prepare(
      `SELECT c.code, c.name, c.town, c.status,
         (SELECT COALESCE(SUM(i.amount_cents), 0) FROM invoices i WHERE i.customer_code = c.code AND i.status = 'pendiente') AS pendingCents
       FROM customers c WHERE ${where} ORDER BY c.code = ?1 DESC, c.name LIMIT 8`,
    ).bind(...words).all<CustomerHit>();
    return results;
  }

  async createPayment(p: Payment): Promise<void> {
    await this.db.batch([
      this.db.prepare(
        `INSERT INTO payments (id, session_id, kiosk_id, customer_code, amount_cents, currency, state, requested_by, created_at, expires_at, nonce, simulated)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
      ).bind(p.id, p.sessionId, p.kioskId, p.customerCode, p.amountCents, p.currency, p.state, p.requestedBy, p.createdAt, p.expiresAt, p.nonce, p.simulated ? 1 : 0),
      ...p.invoiceIds.map((id) => this.db.prepare('INSERT INTO payment_invoices (payment_id, invoice_id) VALUES (?1, ?2)').bind(p.id, id)),
    ]);
  }

  /**
   * Un cobro terminado no retrocede, aunque una escritura vieja llegue tarde. Y si con
   * pinpad real venció con la tarjeta puesta, nadie sabe si el banco cobró: también queda
   * para que lo revise una persona. Lo único que sí corrige a un vencido es un rechazo tardío.
   */
  async updatePayment(p: Payment): Promise<void> {
    await this.db.batch([
      this.db.prepare(
        `UPDATE payments SET
           needs_review = CASE
             WHEN ?2 = 'rechazado' THEN 0
             WHEN state = 'procesando' AND ?2 IN ('vencido', 'cancelado') AND simulated = 0 THEN 1
             ELSE needs_review END,
           state = ?2, expires_at = ?3, decided_at = ?4, last4 = ?5, brand = ?6, decline_reason = ?7
         WHERE id = ?1 AND ?2 <> 'aprobado'
           AND (state IN ('esperando_tarjeta', 'procesando') OR (state IN ('vencido', 'cancelado') AND ?2 = 'rechazado'))`,
      ).bind(p.id, p.state, p.expiresAt, p.decidedAt ?? null, p.last4 ?? null, p.brand ?? null, p.declineReason ?? null),
      // Lo ya revisado solo vuelve a la lista si se dudó después: su lector seguía encendido y entró una tarjeta.
      this.db.prepare('UPDATE payments SET needs_review = 1, reviewed_at = NULL, reviewed_by = NULL WHERE id = ?1 AND ?2 = 1 AND (reviewed_at IS NULL OR reviewed_at < ?3)')
        .bind(p.id, p.needsReview ? 1 : 0, p.decidedAt ?? 0),
    ]);
  }

  /**
   * Las tres escrituras van en una sola transacción y todas dependen de que el cobro no se
   * haya aplicado antes, así que repetirla (o que lleguen dos a la vez) no cambia nada.
   */
  async settlePayment(p: Payment): Promise<{ account: CustomerAccount | null; clean: boolean }> {
    const now = p.decidedAt ?? Date.now();
    const fresh = 'EXISTS (SELECT 1 FROM payments WHERE id = ?1 AND settled_at IS NULL)';
    const [invoices, , payment] = await this.db.batch([
      this.db.prepare(
        `UPDATE invoices SET status = 'pagada', payment_id = ?1, paid_at = ?3
         WHERE customer_code = ?2 AND status = 'pendiente' AND ${fresh}
           AND id IN (SELECT invoice_id FROM payment_invoices WHERE payment_id = ?1)`,
      ).bind(p.id, p.customerCode, now),
      this.db.prepare(
        `UPDATE customers SET status = 'activo'
         WHERE code = ?2 AND ${fresh}
           AND NOT EXISTS (SELECT 1 FROM invoices WHERE customer_code = ?2 AND status = 'pendiente')`,
      ).bind(p.id, p.customerCode),
      this.db.prepare(
        `UPDATE payments SET state = 'aprobado', settled_at = ?2, decided_at = ?2, auth_code = ?3, last4 = ?4, brand = ?5, receipt_key_hash = ?6,
           needs_review = CASE
             WHEN (SELECT COUNT(*) FROM invoices WHERE payment_id = ?1) = (SELECT COUNT(*) FROM payment_invoices WHERE payment_id = ?1) THEN ?7
             ELSE 1 END
         WHERE id = ?1 AND settled_at IS NULL`,
      ).bind(p.id, now, p.authCode ?? null, p.last4 ?? null, p.brand ?? null, p.receiptKey ? await sha256(p.receiptKey) : null, p.needsReview ? 1 : 0),
    ]);
    const first = payment?.meta.changes === 1;
    // El hub se reinició a medias: el recibo que se va a mostrar es el de ahora.
    if (!first && p.receiptKey) await this.db.prepare('UPDATE payments SET receipt_key_hash = ?2 WHERE id = ?1').bind(p.id, await sha256(p.receiptKey)).run();
    const clean = first
      ? invoices?.meta.changes === p.invoiceIds.length
      : (await this.db.prepare('SELECT needs_review FROM payments WHERE id = ?1').bind(p.id).first<number>('needs_review')) === 0;
    return { account: await this.findCustomer(p.customerCode), clean };
  }

  async saveSession(r: SessionRecord): Promise<void> {
    await this.db.prepare(
      `INSERT OR IGNORE INTO visits (id, kiosk_id, started_at, ended_at, goal, customer_code, operator_id, talked_to_person, paid_cents, stars)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(r.id, r.kioskId, r.startedAt, r.endedAt, r.goal, r.customerCode, r.operatorId, r.talkedToPerson ? 1 : 0, r.paidCents, r.stars).run();
  }

  async addCallback(r: { id: string; at: number; kioskId: string; phone: string; customerCode: string | null; reason: string }): Promise<void> {
    await this.db.prepare(`INSERT INTO callbacks (id, at, kiosk_id, phone, customer_code, reason) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (id) DO UPDATE SET phone = excluded.phone, at = excluded.at, resolved_at = NULL, resolved_by = NULL WHERE excluded.at > callbacks.at`)
      .bind(r.id, r.at, r.kioskId, r.phone, r.customerCode, r.reason).run();
  }

  async addOutage(r: { id: string; at: number; kioskId: string; customerCode: string }): Promise<void> {
    await this.db.prepare('INSERT OR IGNORE INTO outages (id, at, kiosk_id, customer_code) VALUES (?1, ?2, ?3, ?4)').bind(r.id, r.at, r.kioskId, r.customerCode).run();
  }

  async audit(e: AuditEntry): Promise<void> {
    await auditStatement(this.db, e).run();
  }
}

/** Suelta, para poder meterla en la misma transacción que lo que registra. */
export function auditStatement(db: D1Database, e: AuditEntry): D1PreparedStatement {
  return db.prepare('INSERT INTO audit (at, actor, action, subject, detail) VALUES (?1, ?2, ?3, ?4, ?5)').bind(e.at, e.actor, e.action, e.subject ?? null, e.detail?.slice(0, 200) ?? null);
}
