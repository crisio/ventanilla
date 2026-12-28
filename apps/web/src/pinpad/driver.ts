import { batch, signal, type ReadonlySignal } from '@preact/signals';
import type { KioskPayment, PaymentOutcome } from '@ventanilla/core';
import type { KioskLink } from '../lib/link.ts';

/**
 * El lector de tarjetas visto desde la pantalla. La página nunca ve la tarjeta:
 * manda un monto y recibe "aprobado" o "rechazado" con los últimos 4 dígitos.
 *
 * Regla de `charge()`, la única que importa con dinero de por medio:
 *  · se resuelve  → es la respuesta del banco.
 *  · se rechaza   → `PinpadError`; si `safe` es true, es seguro que no se cobró nada.
 *  · sigue abierta → todavía no se sabe. Un tiempo agotado NO es un rechazo.
 */
export type PinpadStatus = 'listo' | 'ocupado' | 'desconectado';

export interface PinpadDriver {
  readonly kind: 'simulado' | 'puente';
  readonly status: ReadonlySignal<PinpadStatus>;
  /**
   * Enciende el lector por el monto exacto. Llamarla otra vez con el mismo cobro
   * (recarga, reconexión) no cobra dos veces: devuelve la misma espera.
   * `onCard` avisa que ya hay tarjeta: desde ahí no se puede cancelar.
   */
  charge(p: KioskPayment, cb: { onCard(): void }, again?: boolean): Promise<PaymentOutcome>;
  /** Apaga el lector si todavía no hay tarjeta. Con tarjeta no hace nada. */
  cancel(): void;
  dispose(): void;
}

export type PinpadErrorCode =
  | 'cancelado'
  /** Hay otro cobro en curso o uno anterior sin confirmar. */
  | 'ocupado'
  | 'desconectado'
  /** Hubo tarjeta pero el puente no tiene registro: lo revisa una persona. */
  | 'desconocido'
  | 'no_permitido'
  | 'cerrado';

export class PinpadError extends Error {
  constructor(readonly code: PinpadErrorCode, message: string, /** Es seguro que no se cobró nada. */ readonly safe = true) {
    super(message);
    this.name = 'PinpadError';
  }
}

/** Una promesa que se resuelve desde afuera. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

type Timer = ReturnType<typeof setTimeout>;

/* ─────────────── simulado ─────────────── */

export type SimulatedCard = 'aprobada' | 'rechazada' | 'sin_fondos';
export type SimulatedPhase = 'apagado' | 'esperando' | 'leyendo' | 'banco';

const DECLINED: Record<Exclude<SimulatedCard, 'aprobada'>, string> = {
  rechazada: 'El banco no autorizó la tarjeta',
  sin_fondos: 'Fondos insuficientes',
};
const BRANDS = ['VISA', 'VISA', 'MASTERCARD'] as const;

interface SimulatedJob {
  id: string;
  cb: { onCard(): void };
  done: ReturnType<typeof deferred<PaymentOutcome>>;
}

/** Pinpad de mentira para la demostración: lo mueve el dibujo en pantalla con `tap()`. */
export class SimulatedPinpad implements PinpadDriver {
  readonly kind = 'simulado';
  readonly status = signal<PinpadStatus>('listo');
  /** Para dibujar qué está haciendo el lector. */
  readonly phase = signal<SimulatedPhase>('apagado');
  private job: SimulatedJob | null = null;
  private timer: Timer | undefined;
  private closed = false;

  constructor(private readonly o: { cardMs?: number; bankMs?: number; random?: () => number } = {}) {}

  charge(p: KioskPayment, cb: { onCard(): void }): Promise<PaymentOutcome> {
    if (this.closed) return Promise.reject(new PinpadError('cerrado', 'El lector ya se cerró.'));
    if (this.job?.id === p.id) {
      this.job.cb = cb;
      return this.job.done.promise;
    }
    if (this.job) return Promise.reject(new PinpadError('ocupado', 'Ya hay un cobro en el lector.'));
    // Un cobro de verdad jamás se aprueba con el lector de mentira.
    if (!p.simulated) return Promise.reject(new PinpadError('no_permitido', 'Este cobro necesita el lector de tarjetas del banco.'));
    const job: SimulatedJob = { id: p.id, cb, done: deferred() };
    this.job = job;
    this.status.value = 'ocupado';
    if (p.state === 'procesando') {
      // Se recargó la pantalla con la tarjeta puesta: el banco de mentira contesta igual.
      this.phase.value = 'banco';
      this.timer = setTimeout(() => {
        this.finish();
        job.done.resolve(this.answer('aprobada'));
      }, this.around(this.o.bankMs ?? 2200));
    } else this.phase.value = 'esperando';
    return job.done.promise;
  }

  /** El cliente acercó una tarjeta, o en su teléfono escogió con qué (`as`). Devuelve false si no se estaba esperando ninguna. */
  tap(card: SimulatedCard, as?: { brand: string; last4: string }): boolean {
    const job = this.job;
    if (!job || this.phase.value !== 'esperando') return false;
    this.phase.value = 'leyendo';
    this.timer = setTimeout(() => {
      this.phase.value = 'banco';
      this.timer = setTimeout(() => {
        this.finish();
        job.done.resolve({ ...this.answer(card), ...as });
      }, this.around(this.o.bankMs ?? 2200));
      job.cb.onCard();
    }, this.around(this.o.cardMs ?? 1200));
    return true;
  }

  cancel(): void {
    if (this.phase.value !== 'banco') this.abort('cancelado', 'Se canceló el cobro.');
  }

  dispose(): void {
    this.closed = true;
    this.abort('cerrado', 'El lector se cerró.');
  }

  private abort(code: PinpadErrorCode, message: string): void {
    const job = this.job;
    this.finish();
    job?.done.reject(new PinpadError(code, message));
  }

  private finish(): void {
    clearTimeout(this.timer);
    this.job = null;
    this.phase.value = 'apagado';
    this.status.value = this.closed ? 'desconectado' : 'listo';
  }

  private answer(card: SimulatedCard): PaymentOutcome {
    const last4 = this.digits(4);
    const brand = BRANDS[Math.floor(this.rnd() * BRANDS.length)] ?? 'VISA';
    return card === 'aprobada'
      ? { approved: true, authCode: this.digits(6), last4, brand }
      : { approved: false, last4, brand, declineReason: DECLINED[card] };
  }

  private rnd = (): number => (this.o.random ?? Math.random)();
  private digits = (n: number): string => Array.from({ length: n }, () => Math.floor(this.rnd() * 10)).join('');
  /** ±15 %: un tiempo siempre idéntico se siente falso. */
  private around = (ms: number): number => Math.round(ms * (0.85 + this.rnd() * 0.3));
}

/* ─────────────── puente ─────────────── */

/** Por qué no hay lector. Lo muestra la pantalla de instalación, no el cliente. */
export type BridgeProblem = 'sin_configurar' | 'permiso' | 'permiso_pendiente' | 'clave' | 'apagado' | 'terminal' | 'otra_pantalla';

export const BRIDGE_HELP: Record<BridgeProblem, string> = {
  sin_configurar: 'Falta conectar el lector: escriba el puerto y la clave que imprime el puente al instalarlo.',
  permiso: 'Chrome tiene bloqueado el acceso a este equipo. Permita «Acceder a otras apps y servicios de este dispositivo» en los permisos del sitio.',
  permiso_pendiente: 'Falta darle permiso a Chrome para hablar con el lector. Toque «Conectar el lector» y acepte.',
  clave: 'El puente no aceptó la clave. Cópiela otra vez del archivo de configuración del puente en este equipo.',
  apagado: 'No responde el programa del lector. Revise que el puente esté encendido en este equipo y que este sitio esté en su lista de orígenes.',
  terminal: 'El puente está encendido, pero la terminal del banco no responde. Revise el cable y la corriente.',
  otra_pantalla: 'El lector lo está usando otra ventana del tótem. Cierre las demás y recargue esta.',
};

export interface BridgeConfig {
  port: number;
  token: string;
}

const PROTOCOL = 'ventanilla-pinpad.v1';
const CONFIG_KEY = 'ventanilla.pinpad';

/** Vive en este equipo y nada más: la clave del puente jamás va en el código del sitio. */
export function loadBridgeConfig(): BridgeConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null') as Partial<BridgeConfig> | null;
    return c && Number.isInteger(c.port) && typeof c.token === 'string' && c.token ? { port: c.port as number, token: c.token } : null;
  } catch {
    return null;
  }
}
export function saveBridgeConfig(c: BridgeConfig | null): void {
  if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  else localStorage.removeItem(CONFIG_KEY);
}

/** El lector que corresponde: lo dice el hub en `bienvenida.simulated`, no la pantalla. */
export const createPinpad = (simulated: boolean): SimulatedPinpad | BridgePinpad => (simulated ? new SimulatedPinpad() : new BridgePinpad(loadBridgeConfig()));

type BridgePhase = 'esperando' | 'con_tarjeta' | 'incierto' | 'final' | 'cancelado' | 'no_existe' | 'rehusado';
type FromBridge =
  | { t: 'lista'; ready: boolean; busy: boolean; pending: { paymentId: string; outcome: PaymentOutcome }[] }
  | { t: 'terminal'; ready: boolean; busy: boolean }
  | { t: 'cobro'; paymentId: string; phase: BridgePhase; outcome?: PaymentOutcome; message?: string };

const PHASES: readonly string[] = ['esperando', 'con_tarjeta', 'incierto', 'final', 'cancelado', 'no_existe', 'rehusado'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** En ese puerto podría contestar otro programa: nada se usa sin revisarlo. */
function outcomeOf(v: unknown): PaymentOutcome | null {
  if (!isObj(v) || typeof v.approved !== 'boolean') return null;
  const o: PaymentOutcome = { approved: v.approved };
  for (const k of ['authCode', 'last4', 'brand', 'declineReason', 'signature'] as const) {
    const x = v[k];
    if (typeof x === 'string' && x) o[k] = x;
  }
  return o;
}

function parse(raw: unknown): FromBridge | null {
  let m: unknown;
  try {
    m = JSON.parse(String(raw));
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  if (m.t === 'lista' && typeof m.ready === 'boolean' && Array.isArray(m.pending)) {
    const pending: { paymentId: string; outcome: PaymentOutcome }[] = [];
    for (const x of m.pending as unknown[]) {
      const outcome = isObj(x) ? outcomeOf(x.outcome) : null;
      if (isObj(x) && typeof x.paymentId === 'string' && outcome) pending.push({ paymentId: x.paymentId, outcome });
    }
    return { t: 'lista', ready: m.ready, busy: m.busy === true, pending };
  }
  if (m.t === 'terminal' && typeof m.ready === 'boolean') return { t: 'terminal', ready: m.ready, busy: m.busy === true };
  if (m.t === 'cobro' && typeof m.paymentId === 'string' && typeof m.phase === 'string' && PHASES.includes(m.phase)) {
    const outcome = outcomeOf(m.outcome);
    if (m.phase === 'final' && !outcome) return null;
    return {
      t: 'cobro', paymentId: m.paymentId, phase: m.phase as BridgePhase,
      ...(outcome ? { outcome } : {}),
      ...(typeof m.message === 'string' ? { message: m.message } : {}),
    };
  }
  return null;
}

/**
 * Desde Chrome 142 una página pública necesita permiso para hablar con programas de
 * este mismo equipo. `loopback-network` es el nombre actual; el otro, el de 142 a 144.
 */
async function loopbackPermission(): Promise<PermissionStatus | null> {
  if (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return null;
  if (typeof navigator === 'undefined' || !navigator.permissions) return null;
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return await navigator.permissions.query({ name: name as PermissionName });
    } catch {
      // Este navegador no conoce ese nombre.
    }
  }
  return null;
}

interface BridgeJob {
  p: KioskPayment;
  cb: { onCard(): void };
  done: ReturnType<typeof deferred<PaymentOutcome>>;
  /** El puente pudo haber recibido la orden de cobrar. */
  sent: boolean;
  /** Ya hubo tarjeta, según el puente o según el hub. */
  card: boolean;
  told: boolean;
  stopping: boolean;
  giveUp: Timer | undefined;
  asking: ReturnType<typeof setInterval>;
}

export interface BridgeTimings {
  /** Cuánto se espera al puente antes de decir que no hay lector. */
  connectMs: number;
  /** Cada cuánto se vuelve a preguntar por un cobro con tarjeta. */
  askMs: number;
  /** Primera espera para reconectar; se duplica cada vez. */
  retryMs: number;
}

/** Habla con `tools/pinpad-bridge`, que corre en el mismo equipo y maneja la terminal del banco. */
export class BridgePinpad implements PinpadDriver {
  readonly kind = 'puente';
  readonly status = signal<PinpadStatus>('desconectado');
  readonly problem = signal<BridgeProblem | null>(null);
  /** Resultados que el puente ya tiene y el hub todavía no confirma. Ver `deliverOutcomes`. */
  readonly undelivered = signal<ReadonlyMap<string, PaymentOutcome>>(new Map());

  private readonly t: BridgeTimings;
  private ws: WebSocket | null = null;
  private authed = false;
  private terminalReady = false;
  /** El puente tiene un cobro en curso o uno sin confirmar, aunque no sea de esta pantalla. */
  private bridgeBusy = false;
  private opening = false;
  private closed = false;
  private mayAsk = false;
  private tries = 0;
  private retryTimer: Timer | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private lastHeard = 0;
  private permission: PermissionStatus | null = null;
  private job: BridgeJob | null = null;
  private readonly acked = new Set<string>();
  private unclear: readonly Pick<KioskPayment, 'id' | 'nonce' | 'amountCents' | 'createdAt'>[] = [];

  constructor(
    private readonly config: BridgeConfig | null,
    timings: Partial<BridgeTimings> = {},
    private readonly socket: (url: string, protocol: string) => WebSocket = (url, protocol) => new WebSocket(url, protocol),
  ) {
    this.t = { connectMs: 8000, askMs: 3000, retryMs: 400, ...timings };
    void this.open();
  }

  /**
   * Llamar desde un botón de la pantalla de instalación: deja que Chrome muestre su
   * permiso. Sin esto nunca se muestra, para que no le salga a un cliente.
   */
  requestAccess(): void {
    this.mayAsk = true;
    this.retry(0);
  }

  /** `again`: el cobro es de antes de abrir esta página; la anterior quizá ya encendió el lector. */
  charge(p: KioskPayment, cb: { onCard(): void }, again = false): Promise<PaymentOutcome> {
    if (this.closed) return Promise.reject(new PinpadError('cerrado', 'El lector ya se cerró.'));
    if (this.job?.p.id === p.id) {
      this.job.cb = cb;
      return this.job.done.promise;
    }
    if (this.job) return Promise.reject(new PinpadError('ocupado', 'Ya hay un cobro en el lector.'));
    const known = this.undelivered.value.get(p.id);
    if (known) return Promise.resolve(known);

    const job: BridgeJob = {
      p, cb, done: deferred(), sent: again, card: p.state === 'procesando', told: false, stopping: false, giveUp: undefined,
      asking: setInterval(() => { if (job.card) this.ask(); }, this.t.askMs),
    };
    this.job = job;
    this.refresh();
    if (this.authed) this.ask();
    else {
      this.retry(0);
      job.giveUp = setTimeout(() => {
        if (!job.sent && !job.card) this.fail(new PinpadError('desconectado', 'El lector de tarjetas no responde.'));
      }, this.t.connectMs);
    }
    return job.done.promise;
  }

  /** El puente todavía no recibe la orden de este cobro: cancelarlo ahora es seguro. */
  unsent(paymentId: string): boolean {
    return this.job?.p.id === paymentId && !this.job.sent && !this.job.card;
  }

  cancel(): void {
    const job = this.job;
    if (!job || job.card || job.stopping) return;
    job.stopping = true;
    // La orden ni salió: con este motivo el hub sabe que es seguro que no se cobró.
    if (!job.sent) this.fail(new PinpadError('desconectado', 'Se canceló antes de que el lector respondiera.'));
    // Si la orden ya salió, solo el puente sabe si la tarjeta entró antes.
    else if (this.authed) this.ask();
    else this.unsure();
  }

  /** El puente no contesta y el lector quizá sigue encendido: que nadie diga que no se cobró. */
  private unsure(): void {
    const job = this.job;
    if (!job?.stopping || !job.sent || job.told) return;
    job.told = true;
    job.cb.onCard();
  }

  /** Cobros que el hub no sabe cómo terminaron. El puente apaga el que siga encendido y firma lo que pasó. */
  clarify(payments: typeof this.unclear): void {
    this.unclear = payments;
    for (const { id, nonce, amountCents, createdAt } of payments) if (this.job?.p.id !== id) this.send({ t: 'cancelar', paymentId: id, nonce, amountCents, createdAt });
  }

  /** El hub ya registró este resultado: el puente deja de ofrecerlo. */
  settled(paymentId: string): void {
    if (!this.undelivered.value.has(paymentId)) return;
    const next = new Map(this.undelivered.value);
    next.delete(paymentId);
    this.undelivered.value = next;
    this.acked.add(paymentId);
    this.send({ t: 'registrado', paymentId });
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.beat);
    if (this.permission) this.permission.onchange = null;
    const job = this.job;
    if (job) this.fail(new PinpadError('cerrado', 'La pantalla se cerró.', !job.sent && !job.card));
    const ws = this.ws;
    this.ws = null;
    this.authed = false;
    ws?.close(1000);
    this.refresh();
  }

  /* ───────── conexión ───────── */

  private async open(): Promise<void> {
    if (this.closed || this.ws || this.opening) return;
    if (!this.config) {
      this.problem.value = 'sin_configurar';
      return;
    }
    this.opening = true;
    const perm = await loopbackPermission();
    this.opening = false;
    if (this.closed || this.ws) return;
    this.watch(perm);
    if (perm?.state === 'denied' || (perm?.state === 'prompt' && !this.mayAsk)) {
      this.problem.value = perm.state === 'denied' ? 'permiso' : 'permiso_pendiente';
      return this.retry(10_000);
    }

    const ws = this.socket(`ws://127.0.0.1:${this.config.port}/`, PROTOCOL);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hola', v: 1, token: this.config?.token }));
    ws.onmessage = (e: MessageEvent) => {
      if (this.ws !== ws) return;
      this.lastHeard = Date.now();
      if (e.data === 'pong') return;
      const m = parse(e.data);
      if (m) this.receive(m);
    };
    ws.onclose = (e) => {
      if (this.ws === ws) this.lost(e.code);
    };
  }

  private watch(perm: PermissionStatus | null): void {
    if (this.permission) this.permission.onchange = null;
    this.permission = perm;
    if (perm) perm.onchange = () => this.retry(0);
  }

  private lost(code: number): void {
    this.ws = null;
    this.authed = false;
    this.terminalReady = false;
    clearInterval(this.beat);
    this.problem.value = code === 4003 ? 'clave' : code === 4001 ? 'otra_pantalla' : 'apagado';
    this.refresh();
    this.unsure();
    // La ventana nueva manda; si esta insistiera, se quitarían el lector una a la otra.
    if (code === 4001) return;
    if (code === 4003) return this.retry(15_000);
    const top = this.job ? 2000 : 10_000;
    this.retry(Math.min(top, this.t.retryMs * 2 ** Math.min(this.tries++, 6)) * (0.7 + Math.random() * 0.6));
  }

  private retry(ms: number): void {
    clearTimeout(this.retryTimer);
    if (!this.closed) this.retryTimer = setTimeout(() => void this.open(), ms);
  }

  private send(m: Obj): void {
    if (this.authed && this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  private refresh(): void {
    this.status.value = !this.authed || !this.terminalReady ? 'desconectado' : this.job || this.bridgeBusy ? 'ocupado' : 'listo';
  }

  /* ───────── cobro ───────── */

  /** Pregunta u ordena según lo que ya se sabe. Todo se puede repetir sin cobrar dos veces. */
  private ask(): void {
    const job = this.job;
    if (!job || !this.authed) return;
    clearTimeout(job.giveUp);
    const { id, nonce, amountCents, currency, simulated, createdAt } = job.p;
    if (job.card) this.send({ t: 'consultar', paymentId: id });
    else if (job.stopping) this.send({ t: 'cancelar', paymentId: id, nonce, amountCents, createdAt });
    else {
      job.sent = true;
      this.send({ t: 'cobrar', payment: { id, nonce, amountCents, currency, simulated } });
    }
  }

  private receive(m: FromBridge): void {
    switch (m.t) {
      case 'lista':
        this.authed = true;
        this.tries = 0;
        this.setTerminal(m.ready, m.busy);
        clearInterval(this.beat);
        this.beat = setInterval(() => {
          if (Date.now() - this.lastHeard > 25_000) this.ws?.close();
          else if (this.ws?.readyState === 1) this.ws.send('ping');
        }, 10_000);
        // Todos juntos: si cambió el secreto, no sale ninguno con la firma vieja.
        batch(() => {
          for (const { paymentId, outcome } of m.pending) {
            if (this.acked.has(paymentId)) this.send({ t: 'registrado', paymentId });
            else this.finished(paymentId, outcome);
          }
        });
        this.clarify(this.unclear);
        return this.ask();
      case 'terminal':
        return this.setTerminal(m.ready, m.busy);
      case 'cobro':
        return this.onPhase(m);
    }
  }

  private setTerminal(ready: boolean, busy: boolean): void {
    this.terminalReady = ready;
    this.bridgeBusy = busy;
    this.problem.value = ready ? null : 'terminal';
    this.refresh();
  }

  private onPhase(m: Extract<FromBridge, { t: 'cobro' }>): void {
    if (m.phase === 'final' && m.outcome) return this.finished(m.paymentId, m.outcome);
    // Viene firmado: si el hub se quedó con la duda, con esto suelta la factura.
    if (m.phase === 'cancelado' && m.outcome && !this.acked.has(m.paymentId)) this.keep(m.paymentId, m.outcome);
    const job = this.job;
    if (!job || job.p.id !== m.paymentId) return; // Lo que falte por entregar vuelve en `lista`.
    switch (m.phase) {
      case 'con_tarjeta':
      case 'incierto':
        // Desde aquí solo se pregunta, las veces que haga falta.
        job.card = true;
        if (!job.told) {
          job.told = true;
          job.cb.onCard();
        }
        return;
      case 'cancelado':
        return this.fail(new PinpadError('cancelado', m.message ?? 'Se apagó el lector. No se cobró nada.'));
      case 'rehusado':
        return this.fail(new PinpadError(this.terminalReady ? 'ocupado' : 'desconectado', m.message ?? 'El lector no pudo empezar el cobro.'));
      case 'no_existe':
        if (job.card) this.fail(new PinpadError('desconocido', 'El lector no tiene registro de ese cobro. Un asesor lo va a revisar.', false));
        return;
    }
  }

  private finished(paymentId: string, outcome: PaymentOutcome): void {
    if (this.acked.has(paymentId)) return this.send({ t: 'registrado', paymentId });
    this.keep(paymentId, outcome);
    if (this.job?.p.id === paymentId) this.end()?.done.resolve(outcome);
  }

  private keep(paymentId: string, outcome: PaymentOutcome): void {
    // La firma cambia si al puente le corrigieron el secreto: vale la nueva.
    if (this.undelivered.value.get(paymentId)?.signature === outcome.signature && this.undelivered.value.has(paymentId)) return;
    this.undelivered.value = new Map(this.undelivered.value).set(paymentId, outcome);
  }

  private fail(e: PinpadError): void {
    this.end()?.done.reject(e);
  }

  private end(): BridgeJob | null {
    const job = this.job;
    if (!job) return null;
    clearTimeout(job.giveUp);
    clearInterval(job.asking);
    this.job = null;
    this.refresh();
    return job;
  }
}

/**
 * Le entrega al hub los resultados del puente aunque la pantalla se haya recargado o
 * la conexión se cayera justo al aprobarse. Repetirlos no hace daño: el hub ignora
 * los que ya tiene. Se llama una vez, después de crear el pinpad.
 */
export function deliverOutcomes(pinpad: BridgePinpad, link: KioskLink, confirmMs = 60_000): () => void {
  const sent = new Map<string, { outcome: PaymentOutcome; timer: Timer }>();
  let retry: Timer | undefined;
  const forget = () => {
    for (const { timer } of sent.values()) clearTimeout(timer);
    sent.clear();
  };
  const push = () => {
    if (link.status.value !== 'conectado') return;
    for (const [paymentId, outcome] of pinpad.undelivered.value) {
      const before = sent.get(paymentId);
      // Con la firma corregida es otro resultado: sale ya, aunque el hub todavía no haya rechazado el anterior.
      if (before?.outcome === outcome) continue;
      clearTimeout(before?.timer);
      link.send({ t: 'pago_resultado', paymentId, outcome });
      // El hub no contesta a un resultado repetido: si la conexión siguió viva un minuto, lo recibió.
      sent.set(paymentId, { outcome, timer: setTimeout(() => pinpad.settled(paymentId), confirmMs) });
    }
  };
  const offs = [
    link.on((m) => {
      if (m.t === 'cobro' && (m.payment.state === 'aprobado' || m.payment.state === 'rechazado')) {
        clearTimeout(sent.get(m.payment.id)?.timer);
        sent.delete(m.payment.id);
        pinpad.settled(m.payment.id);
      }
      // Firma que no cuadra (secreto mal copiado): el puente lo sigue guardando hasta que se corrija.
      if (m.t === 'error' && m.code === 'no_permitido') forget();
      // El hub se cayó a medio registro: no cuenta como entregado.
      if (m.t === 'error' && m.code === 'fallo_interno') {
        forget();
        clearTimeout(retry);
        retry = setTimeout(push, 3000);
      }
    }),
    link.status.subscribe((s) => (s === 'conectado' ? push() : forget())),
    pinpad.undelivered.subscribe(push),
  ];
  return () => {
    forget();
    clearTimeout(retry);
    for (const off of offs) off();
  };
}
