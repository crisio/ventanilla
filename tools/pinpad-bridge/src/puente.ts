import { sameText, sign, type Outcome } from './firma.ts';
import type { Entry, Ledger } from './libro.ts';
import type { SaleRequest, SaleResult, TerminalAdapter } from './terminal.ts';
import type { Socket } from './ws.ts';

export const PROTOCOL = 'ventanilla-pinpad.v1';

export interface BridgeOptions {
  token: string;
  secret: string;
  ledger: Ledger;
  terminal: TerminalAdapter;
  /** Tope por cobro: un monto absurdo se rechaza antes de llegar a la terminal. */
  maxCents: number;
  /** Deja usar la terminal simulada con un hub que no está en modo simulado. Solo para pruebas. */
  allowSimulatedForReal?: boolean;
  log?(line: string): void;
  now?(): number;
  /** Cuánto queda encendida la terminal sin tarjeta. Un poco más que los 120 s del hub. */
  cardWaitMs?: number;
  /** Primera espera para volver a preguntar por un cobro incierto. */
  recoverMs?: number;
  authMs?: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[\w-]{1,64}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
/** El hub reconoce esta frase: no es un rechazo del banco. */
const CANCELLED = 'Se canceló en el lector';

/**
 * Un cobro a la vez, sin adivinar nunca. El monto llega de la página, pero el
 * resultado sale firmado con el monto que de verdad se cobró.
 */
export class Bridge {
  private readonly o: Required<Omit<BridgeOptions, 'allowSimulatedForReal'>> & { allowSimulatedForReal: boolean };
  private client: Socket | null = null;
  private ready = false;
  private stopSale: AbortController | null = null;
  private selling: Promise<void> = Promise.resolve();
  private recovering: ReturnType<typeof setTimeout> | undefined;
  private recoverTries = 0;
  private closed = false;

  constructor(o: BridgeOptions) {
    this.o = { log: () => undefined, now: Date.now, cardWaitMs: 130_000, recoverMs: 3000, authMs: 5000, allowSimulatedForReal: false, ...o };
  }

  async start(): Promise<void> {
    // Lo que quedó abierto cuando el proceso murió: nadie sabe si se cobró.
    for (const e of [...this.o.ledger.entries.values()]) {
      if (e.phase === 'esperando' || e.phase === 'con_tarjeta') this.move(e, 'incierto');
      // Si el secreto cambió mientras había un resultado sin entregar, la firma vieja ya no sirve.
      else if (e.outcome && !e.delivered) {
        const signature = sign(this.o.secret, e, e.outcome);
        if (signature !== e.outcome.signature) this.o.ledger.save({ ...e, outcome: { ...e.outcome, signature } });
      }
    }
    await this.o.terminal.start((ready) => {
      this.ready = ready;
      this.o.log(ready ? `Terminal lista: ${this.o.terminal.name}` : 'La terminal no responde.');
      this.tell({ t: 'terminal', ready, busy: this.busy() });
      if (ready) this.recoverSoon(0);
    });
  }

  /** Apaga la terminal si nadie ha puesto tarjeta; si ya hay una, al volver se le pregunta al banco. */
  async stop(): Promise<void> {
    this.stopSale?.abort();
    await Promise.race([this.selling, new Promise((r) => setTimeout(r, 1500).unref())]);
    this.closed = true;
    clearTimeout(this.recovering);
    this.client?.close(1001, 'El puente se apagó');
    await this.o.terminal.stop();
  }

  /* ───────── conexión ───────── */

  attach(s: Socket): void {
    // Sin la clave correcta nadie recibe nada ni desplaza a la pantalla conectada.
    const timer = setTimeout(() => s.close(4003, 'Falta la clave'), this.o.authMs);
    s.onClose = () => clearTimeout(timer);
    s.onText = (text) => {
      const m = json(text);
      clearTimeout(timer);
      if (m?.t !== 'hola' || m.v !== 1 || typeof m.token !== 'string' || !sameText(m.token, this.o.token)) {
        this.o.log('Se rechazó una conexión: clave incorrecta.');
        return s.close(4003, 'Clave incorrecta');
      }
      const old = this.client;
      this.client = s;
      old?.close(4001, 'Se abrió en otra pantalla');
      s.onClose = () => {
        if (this.client === s) this.client = null;
      };
      s.onText = (t) => this.receive(s, t);
      this.o.log('Pantalla conectada.');
      this.tell({ t: 'lista', v: 1, terminal: this.o.terminal.name, simulated: this.o.terminal.simulated, ready: this.ready, busy: this.busy(), pending: this.pending() });
    };
  }

  private receive(s: Socket, text: string): void {
    if (text === 'ping') return s.send('pong');
    const m = json(text);
    switch (m?.t) {
      case 'cobrar':
        return this.charge(m.payment);
      case 'consultar':
        if (isId(m.paymentId)) return this.answer(m.paymentId);
        break;
      case 'cancelar':
        if (isId(m.paymentId)) return this.cancel(m.paymentId, m);
        break;
      case 'registrado': {
        const e = isId(m.paymentId) ? this.o.ledger.get(m.paymentId) : undefined;
        if (e?.outcome && !e.delivered) this.o.ledger.save({ ...e, delivered: true });
        return;
      }
    }
    s.send(JSON.stringify({ t: 'error', message: 'Mensaje inválido.' }));
  }

  /* ───────── cobro ───────── */

  private charge(raw: unknown): void {
    if (!isObj(raw) || !isId(raw.id)) return this.tell({ t: 'error', message: 'Cobro inválido.' });
    const { id, nonce, amountCents, currency, simulated } = raw;
    const refuse = (message: string) => {
      this.o.log(`Cobro ${id} rechazado antes de empezar: ${message}`);
      this.tell({ t: 'cobro', paymentId: id, phase: 'rehusado', message });
    };
    const known = this.o.ledger.get(id);
    if (known) {
      // La pantalla se recargó o reconectó: se sigue con el mismo cobro, no se empieza otro.
      if (known.phase !== 'cancelado' && (known.nonce !== nonce || known.amountCents !== amountCents)) return refuse('Ese cobro ya existe con otro monto.');
      return this.answer(id);
    }
    if (!isId(nonce) || !Number.isSafeInteger(amountCents) || (amountCents as number) <= 0 || currency !== 'HNL') return refuse('El cobro llegó incompleto.');
    const cents = amountCents as number;
    if (cents > this.o.maxCents) return refuse('El monto pasa del máximo permitido en este lector.');
    if (this.o.terminal.simulated && simulated !== true && !this.o.allowSimulatedForReal) return refuse('El puente está usando la terminal simulada y este cobro es de verdad.');
    const open = this.o.ledger.open();
    if (open) return refuse(open.phase === 'incierto' ? 'Hay un cobro anterior sin confirmar con el banco.' : 'Ya hay un cobro en el lector.');
    if (!this.ready) return refuse('La terminal no responde.');

    const now = this.o.now();
    const e: Entry = { id, nonce, amountCents: cents, currency, phase: 'esperando', createdAt: now, updatedAt: now };
    this.o.ledger.save(e);
    this.o.log(`Cobro ${id} por L ${(cents / 100).toFixed(2)}: esperando tarjeta.`);
    this.answer(id);
    this.floor();
    this.selling = this.sell(e);
  }

  private async sell(e: Entry): Promise<void> {
    const stop = new AbortController();
    this.stopSale = stop;
    const timer = setTimeout(() => stop.abort(), this.o.cardWaitMs);
    const onCard = () => {
      clearTimeout(timer);
      if (this.o.ledger.get(e.id)?.phase === 'esperando') this.move(e, 'con_tarjeta');
    };
    let r: SaleResult;
    try {
      r = await this.o.terminal.sale(request(e), onCard, stop.signal);
    } catch (err) {
      this.o.log(`La terminal falló: ${(err as Error).message}`);
      r = { state: 'incierto' };
    }
    clearTimeout(timer);
    this.stopSale = null;
    if (this.closed) return; // Queda abierto en el cuaderno: al volver se le pregunta al banco.
    this.settle(e, r);
  }

  private settle(e: Entry, r: SaleResult): void {
    if (r.state === 'incierto') {
      this.move(e, 'incierto');
      return this.recoverSoon(this.o.recoverMs);
    }
    // Cancelado también se firma: si el hub se quedó con la duda, es la prueba de que no se cobró.
    const outcome = this.outcome(e, r.state === 'cancelado' ? { state: 'rechazado', reason: CANCELLED } : r);
    const phase = r.state === 'cancelado' && this.current(e).phase === 'esperando' ? 'cancelado' : 'final';
    this.o.ledger.save({ ...this.current(e), phase, outcome, updatedAt: this.o.now() });
    this.o.log(`Cobro ${e.id}: ${outcome.approved ? `aprobado, autorización ${outcome.authCode ?? 'sin código'}` : phase === 'cancelado' ? 'cancelado sin tarjeta' : `rechazado (${outcome.declineReason ?? 'sin motivo'})`}.`);
    this.answer(e.id);
    this.floor();
  }

  /**
   * Recorta y limpia lo que devolvió la terminal con los mismos límites que valida el
   * hub, y firma lo ya limpio: un campo largo no puede hacer que se pierda un aprobado.
   */
  private outcome(e: Entry, r: Extract<SaleResult, { state: 'aprobado' | 'rechazado' }>): Outcome {
    const approved = r.state === 'aprobado';
    const authCode = r.state === 'aprobado' ? r.authCode.replace(/[^\w-]/g, '').slice(0, 24) : '';
    const last4 = r.last4?.replace(/\D/g, '').slice(-4) ?? '';
    const brand = clean(r.brand, 24);
    const declineReason = r.state === 'rechazado' ? clean(r.reason, 120) : '';
    const signed = { approved, ...(authCode ? { authCode } : {}), ...(last4.length === 4 ? { last4 } : {}) };
    return { ...signed, ...(brand ? { brand } : {}), ...(declineReason ? { declineReason } : {}), signature: sign(this.o.secret, e, signed) };
  }

  private cancel(id: string, m: Obj): void {
    const e = this.o.ledger.get(id);
    if (!e) {
      // Se anota igual: si la orden de cobrar llegara tarde, ya no enciende nada.
      const now = this.o.now();
      const e: Entry = { id, nonce: '', amountCents: 0, currency: 'HNL', phase: 'cancelado', createdAt: now, updatedAt: now };
      // Si es seguro que aquí nunca se encendió, eso también se firma y el hub suelta la factura.
      if (isId(m.nonce) && Number.isSafeInteger(m.amountCents) && this.o.ledger.covers(Number(m.createdAt))) {
        e.nonce = m.nonce;
        e.amountCents = m.amountCents as number;
        e.outcome = this.outcome(e, { state: 'rechazado', reason: CANCELLED });
      }
      this.o.ledger.save(e);
      return this.answer(id);
    }
    if (e.phase === 'esperando') this.stopSale?.abort(); // La terminal tiene la última palabra.
    else this.answer(id);
  }

  /** Mientras algo esté incierto no se cobra nada más: así nadie paga dos veces. */
  private recoverSoon(ms: number): void {
    clearTimeout(this.recovering);
    const e = [...this.o.ledger.entries.values()].find((x) => x.phase === 'incierto');
    if (!e || this.closed) return;
    this.recovering = setTimeout(() => {
      void this.o.terminal.recover(request(e)).catch((): SaleResult => ({ state: 'incierto' })).then((r) => {
        if (this.closed || this.o.ledger.get(e.id)?.phase !== 'incierto') return;
        if (r.state !== 'incierto') {
          this.recoverTries = 0;
          this.settle(e, r);
          return this.recoverSoon(0);
        }
        if (this.recoverTries++ === 0) this.o.log(`Cobro ${e.id} sin confirmar: le sigo preguntando a la terminal.`);
        // Seguido mientras el cliente espera (unos dos minutos); después, una vez por minuto.
        this.recoverSoon(this.recoverTries < 40 ? this.o.recoverMs : 60_000);
      });
    }, ms);
  }

  /* ───────── salida ───────── */

  private current = (e: Entry): Entry => this.o.ledger.get(e.id) ?? e;
  private busy = (): boolean => !!this.o.ledger.open();
  private floor = (): void => this.tell({ t: 'terminal', ready: this.ready, busy: this.busy() });

  private move(e: Entry, phase: Entry['phase']): void {
    this.o.ledger.save({ ...this.current(e), phase, updatedAt: this.o.now() });
    this.o.log(`Cobro ${e.id}: ${phase.replace('_', ' ')}.`);
    this.answer(e.id);
    this.floor();
  }

  private pending(): { paymentId: string; outcome: Outcome }[] {
    const left = [...this.o.ledger.entries.values()].filter((e) => e.outcome && !e.delivered);
    // Los aprobados primero: es dinero que ya salió de la cuenta de alguien.
    return left.sort((a, b) => Number(b.outcome!.approved) - Number(a.outcome!.approved))
      .slice(0, 50)
      .map((e) => ({ paymentId: e.id, outcome: e.outcome! }));
  }

  private answer(id: string): void {
    const e = this.o.ledger.get(id);
    this.tell({ t: 'cobro', paymentId: id, phase: e?.phase ?? 'no_existe', ...(e?.outcome ? { outcome: e.outcome } : {}) });
  }

  private tell(m: Obj): void {
    this.client?.send(JSON.stringify(m));
  }
}

const request = (e: Entry): SaleRequest => ({ id: e.id, amountCents: e.amountCents, currency: e.currency });

/** Texto corto y sin nada que parezca un número de tarjeta. */
const clean = (s: string | undefined, max: number): string => (s ?? '').replace(/\d[\d -]{10,}\d/g, '••••').replace(/\s+/g, ' ').trim().slice(0, max);

function json(text: string): Obj | null {
  try {
    const v: unknown = JSON.parse(text);
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}
