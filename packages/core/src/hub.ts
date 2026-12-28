import { advance, inMinutes, newAssistant, type AssistantEvent, type AssistantState, type Ctx, type Effect } from './assistant.ts';
import { parseFromKiosk, parseFromOperator, type ErrorCode, type FromKiosk, type FromOperator, type PeerId, type ToKiosk, type ToOperator } from './protocol.ts';
import { isOpen, localTime, nextOpening } from './schedule.ts';
import { CANCELLED_AT_READER, READER_SILENT } from './types.ts';
import type {
  Availability, CompanyConfig, CustomerAccount, CustomerHit, IceServer, KioskInfo, KioskPayment, KioskStatus,
  KioskTrouble, OperatorInfo, Payment, PaymentOutcome, PublicAccount, SessionBrief, SessionMode, TranscriptLine,
} from './types.ts';
import { understand, type Understanding } from './understand.ts';

/**
 * El hub es la única autoridad: quién espera, quién atiende, cuánto se cobra y si
 * ya se pagó. No sabe de WebSockets ni de bases de datos, así que corre igual
 * dentro de un Durable Object que en una pestaña (demo local).
 */

export interface SessionRecord {
  id: string;
  kioskId: string;
  startedAt: number;
  endedAt: number;
  goal: string | null;
  customerCode: string | null;
  operatorId: string | null;
  talkedToPerson: boolean;
  paidCents: number;
  stars: number | null;
}

export interface AuditEntry {
  at: number;
  actor: string;
  action: string;
  subject?: string;
  detail?: string;
}

export interface DataPort {
  findCustomer(code: string): Promise<CustomerAccount | null>;
  searchCustomers(query: string): Promise<CustomerHit[]>;
  createPayment(p: Payment): Promise<void>;
  updatePayment(p: Payment): Promise<void>;
  /**
   * Aplica un cobro aprobado: marca facturas y reactiva el servicio en una sola
   * transacción. Repetirlo no cambia nada. `clean` es false si alguna factura ya
   * no estaba pendiente.
   */
  settlePayment(p: Payment): Promise<{ account: CustomerAccount | null; clean: boolean }>;
  saveSession(r: SessionRecord): Promise<void>;
  /** Con el mismo `id`, corrige la que ya estaba anotada. */
  addCallback(r: { id: string; at: number; kioskId: string; phone: string; customerCode: string | null; reason: string }): Promise<void>;
  addOutage(r: { id: string; at: number; kioskId: string; customerCode: string }): Promise<void>;
  audit(e: AuditEntry): Promise<void>;
}

export interface HubDeps {
  data: DataPort;
  company: CompanyConfig;
  now(): number;
  /** Identificador imposible de adivinar. */
  id(): string;
  send(to: PeerId, msg: ToKiosk | ToOperator): void;
  /** Se llama después de cada cambio con el estado completo (JSON puro). */
  persist(state: HubState): void;
  /** Pide que se llame a `tick()` a esa hora; `null` = nada pendiente. */
  wakeAt(at: number | null): void;
  ice(): Promise<IceServer[]>;
  /**
   * true = todavía no hay pinpad real; los cobros se marcan como simulados. Con pinpad real la app no
   * cobra: el resultado de Apple Pay o Google Pay lo tiene que dar el procesador, no un teléfono.
   */
  simulated: boolean;
  /** Con pinpad real, comprueba la firma del puente. */
  verifyOutcome?(p: Payment, o: PaymentOutcome): Promise<boolean>;
  /** Modelo de lenguaje para lo que las reglas no entienden. Nunca decide montos. */
  interpret?(text: string, step: string, transcript: TranscriptLine[]): Promise<Understanding | null>;
}

interface Session {
  id: string;
  kioskId: string;
  startedAt: number;
  mode: SessionMode;
  waitingSince: number | null;
  nudgedAt: number | null;
  operatorId: string | null;
  callId: string | null;
  assistant: AssistantState;
  /** Cuenta abierta por el asesor o por el avatar en esta atención. */
  customerCode: string | null;
  /** La última que se atendió, para el registro: despedirse suelta la cuenta de la pantalla. */
  servedCode?: string | null;
  /** La llamada que dejó pedida: si corrige el número, se corrige esa y no se anota otra. */
  callback?: { id: string; code: string | null };
  transcript: TranscriptLine[];
  absentSince: number | null;
  kioskLostAt: number | null;
  operatorLostAt: number | null;
  talkedToPerson: boolean;
  lastOperatorId: string | null;
  paidCents: number;
  stars: number | null;
}

interface KioskState extends KioskInfo {
  connId: string | null;
  present: boolean;
  trouble?: KioskTrouble[];
  /** Cuándo se consultó cada cuenta sin un asesor de por medio. */
  lookups?: { at: number; found: boolean }[];
}
/** `login`: con qué sesión está conectado. Es lo que distingue recargar la página de abrir la cuenta en otro equipo. */
interface OperatorState extends OperatorInfo { connId: string | null; available: boolean; login?: string }

export interface HubState {
  kiosks: Record<string, KioskState>;
  operators: Record<string, OperatorState>;
  sessions: Record<string, Session>;
  payments: Record<string, Payment>;
}

export const LIMITS = {
  paymentMs: 120_000,
  /** Con la tarjeta puesta se espera más: el banco puede tardar. */
  processingMs: 180_000,
  absentMs: 15_000,
  /** En la fila le dijimos que su lugar está guardado: puede sentarse sin perderlo. */
  queueAwayMs: 180_000,
  /** Con el recibo en pantalla: lo que toma sacar el teléfono y apuntarle al código. */
  receiptAwayMs: 90_000,
  /** Después de despedirse: quien aparece pasado este rato es otra persona, no la misma que se movió. */
  newcomerMs: 3_000,
  graceMs: 15_000,
  /** A un teléfono le entra una llamada, o su dueño busca la tarjeta en otra aplicación, y la página se queda sin conexión. */
  phoneGraceMs: 45_000,
  nudgeMs: 45_000,
  transcript: 40,
  /** Cuánto se espera un resultado tardío del banco. */
  lateMs: 24 * 60 * 60_000,
  unconfirmedMs: 30 * 24 * 60 * 60_000,
  /**
   * Lo recién decidido se repite al reconectar, por si la noticia se perdió en el corte. Es también
   * lo que se espera a que un lector confirme que se apagó: después, el cobro queda en duda.
   */
  recentMs: 2 * 60_000,
  /** Cuentas por hora que un tótem puede consultar solo: frena a quien prueba códigos al azar. */
  lookupsPerHour: 60,
  missesPerHour: 15,
};

const CHARGE_REFUSED: Partial<Record<ErrorCode, string>> = {
  cobro_en_curso: 'Ya hay un cobro encendido en ese tótem.',
  cobro_por_confirmar: 'El banco todavía no aclara un cobro anterior de esa factura. No la cobre otra vez: revísela en Pendientes.',
  no_encontrado: 'No encontré esa cuenta.',
  factura_no_pendiente: 'Una de esas facturas ya no está pendiente.',
  sin_pago_en_app: 'El pago desde la app todavía no está activo.',
};
/** Lo mismo, dicho a quien paga desde su teléfono. */
const APP_REFUSED: Partial<Record<ErrorCode, string>> = {
  cobro_en_curso: 'Ya hay un pago abierto. Termínelo o ciérrelo primero.',
  cobro_por_confirmar: 'El banco todavía no confirma un pago anterior de esta factura. No la pague otra vez: ya lo estamos revisando.',
  no_encontrado: 'Ahora no podemos ver su cuenta. Pruebe de nuevo en un momento.',
  nada_pendiente: 'No debe nada: esa factura ya está pagada.',
  factura_no_pendiente: 'No debe nada: esa factura ya está pagada.',
  sin_pago_en_app: 'El pago desde la app todavía no está activo. Puede pagar en cualquiera de nuestras oficinas.',
};

export const emptyState = (): HubState => ({ kiosks: {}, operators: {}, sessions: {}, payments: {} });

const live = (p: Payment): boolean => p.state === 'esperando_tarjeta' || p.state === 'procesando';

/**
 * Aquí se dio por apagado, pero su lector todavía no confirma que no cobró. Lo normal es que tarde
 * uno o dos segundos. No caduca solo: o se confirma, o a los `recentMs` queda en duda (`tick`).
 */
export const unconfirmed = (p: Payment): boolean =>
  !p.simulated && (p.state === 'cancelado' || p.state === 'vencido') && p.needsReview === undefined;
/** ¿Cobra alguna de estas facturas? */
export const sameBill = (p: Payment, invoiceIds: string[]): boolean => p.invoiceIds.some((i) => invoiceIds.includes(i));
/** Hasta cuándo se le espera. */
const confirmBy = (p: Payment): number => (p.decidedAt ?? 0) + LIMITS.recentMs;

/** "Ramón Antonio Mejía Rivera" → "Ramón M.": lo que puede leer cualquiera que pase detrás. */
export function shortNameOf(name: string): string {
  const parts = name.split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length > 2 ? 2 : 1]!.charAt(0)}.` : name;
}

export function toPublic(a: CustomerAccount): PublicAccount {
  const pending = a.invoices.filter((i) => i.status === 'pendiente');
  return {
    code: a.code,
    firstName: a.name.split(/\s+/)[0] ?? a.name,
    displayName: shortNameOf(a.name),
    plan: a.plan,
    status: a.status,
    pending,
    pendingCents: pending.reduce((n, i) => n + i.amountCents, 0),
  };
}

export class Hub {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: HubDeps, readonly state: HubState = emptyState()) {}

  /* ───────── conexiones ───────── */

  connectKiosk(k: KioskInfo, connId: string): Promise<void> {
    return this.run(async () => {
      const prev = this.state.kiosks[k.id];
      if (prev?.connId && prev.connId !== connId) {
        // Entra por otra conexión: la anterior se cortó sin que nadie lo notara.
        prev.connId = null;
        await this.doubtRecent(k.id);
      }
      this.state.kiosks[k.id] = { ...k, connId, present: prev?.present ?? false, ...(prev?.lookups ? { lookups: prev.lookups } : {}) };
      this.toKiosk(k.id, {
        t: 'bienvenida', kiosk: infoOf(k),
        company: { name: this.d.company.name, assistantName: this.d.company.assistantName, timeZone: this.d.company.schedule.timeZone },
        availability: this.availability(), simulated: this.d.simulated, now: this.d.now(),
      });
      const s = this.sessionOf(k.id);
      if (s) {
        s.kioskLostAt = null;
        if (s.mode === 'llamada') await this.startCall(s, true);
        else {
          // Si la llamada terminó durante el corte, la pantalla todavía no lo sabe.
          if (s.talkedToPerson) this.toKiosk(k.id, { t: 'llamada_fin', reason: 'se_corto' });
          if (s.assistant.last) this.toKiosk(k.id, { t: 'avatar', say: s.assistant.last, waiting: s.mode === 'espera' });
        }
      } else this.toKiosk(k.id, { t: 'sesion_fin' }); // Que no quede a la vista la cuenta de quien ya se fue.
      const p = this.livePayment(k.id) ?? (s && this.recentPayment(s));
      if (p) this.toKiosk(k.id, { t: 'cobro', payment: kioskView(p), description: describe(p) });
      this.askReader(k.id);
      this.broadcastFloor();
    });
  }

  connectOperator(o: OperatorInfo, connId: string, login?: string): Promise<void> {
    return this.run(async () => {
      const prev = this.state.operators[o.id];
      this.state.operators[o.id] = { ...o, connId, available: prev?.available ?? false, ...(login ? { login } : {}) };
      this.toOperator(o.id, {
        t: 'bienvenida', operator: { id: o.id, name: o.name, title: o.title }, availability: this.availability(),
        available: this.state.operators[o.id]!.available, simulated: this.d.simulated, now: this.d.now(),
      });
      const s = this.callOf(o.id);
      if (s) {
        s.operatorLostAt = null;
        await this.startCall(s, true);
      }
      this.broadcastFloor();
    });
  }

  /** Atiende una llamada con otra sesión, aunque ese equipo se haya caído hace un momento. */
  attendsElsewhere(operatorId: string, login: string): boolean {
    const at = this.state.operators[operatorId]?.login;
    return at !== undefined && at !== login && !!this.callOf(operatorId);
  }

  /** Una conexión vieja que se cierra tarde no tumba a la nueva: se compara el `connId`. */
  disconnect(peer: PeerId, connId: string): Promise<void> {
    return this.run(async () => {
      const [role, id] = split(peer);
      const now = this.d.now();
      if (role === 'totem') {
        const k = this.state.kiosks[id];
        if (!k || k.connId !== connId) return;
        k.connId = null;
        k.present = false;
        const s = this.sessionOf(id);
        if (s) s.kioskLostAt = now;
        await this.doubtRecent(id);
        this.dropPhone(id);
      } else {
        const o = this.state.operators[id];
        if (!o || o.connId !== connId) return;
        o.connId = null;
        const s = this.callOf(id);
        if (s) s.operatorLostAt = now;
        else o.available = false;
      }
      this.broadcastFloor();
    });
  }

  /** Quita un tótem dado de baja y cierra lo que tuviera abierto. */
  forgetKiosk(id: string): Promise<void> {
    return this.run(async () => {
      const s = this.sessionOf(id);
      const k = this.state.kiosks[id];
      // Ya no va a contestar: si tenía el lector encendido, no se sabe si cobró.
      if (k && this.livePayment(id)) k.connId = null;
      if (s) await this.endSession(s);
      delete this.state.kiosks[id];
      this.broadcastFloor();
    });
  }

  forgetOperator(id: string): Promise<void> {
    return this.run(async () => {
      const s = this.callOf(id);
      if (s) await this.backToQueue(s);
      delete this.state.operators[id];
      this.broadcastFloor();
    });
  }

  /* ───────── mensajes ───────── */

  async receive(peer: PeerId, connId: string, raw: unknown): Promise<void> {
    const [role, id] = split(peer);
    const known = role === 'totem' ? this.state.kiosks[id] : this.state.operators[id];
    if (!known || known.connId !== connId) return;

    if (role === 'totem') {
      const m = parseFromKiosk(raw);
      if (!m) return this.fail(peer, 'mensaje_invalido', 'No entendí ese mensaje.');
      if (m.t === 'rtc') return this.relay(peer, m.callId, m.signal);
      if (m.t === 'dice') return this.onSpeech(id, m.text);
      return this.run(() => this.fromKiosk(id, m));
    }
    const m = parseFromOperator(raw);
    if (!m) return this.fail(peer, 'mensaje_invalido', 'No entendí ese mensaje.');
    if (m.t === 'rtc') return this.relay(peer, m.callId, m.signal);
    return this.run(() => this.fromOperator(id, m));
  }

  /** La señalización no toca el estado: se reenvía sin hacer fila. */
  private relay(from: PeerId, callId: string, signal: Extract<FromKiosk, { t: 'rtc' }>['signal']): void {
    const [role, id] = split(from);
    const s = role === 'totem' ? this.sessionOf(id) : this.callOf(id);
    if (!s || s.mode !== 'llamada' || s.callId !== callId || !s.operatorId) return;
    if (role === 'totem') this.toOperator(s.operatorId, { t: 'rtc', callId, signal });
    else this.toKiosk(s.kioskId, { t: 'rtc', callId, signal });
  }

  private async onSpeech(kioskId: string, text: string): Promise<void> {
    const before = this.sessionOf(kioskId);
    if (!before || before.mode === 'llamada') return;
    const step = before.assistant.step;
    let heard = understand(text, step);
    if (heard.intent === 'pregunta' && this.d.interpret && step !== 'cobrando') {
      // Fuera de la fila: un modelo lento no puede atrasar un cobro ni una llamada.
      heard = (await this.d.interpret(text, step, before.transcript.slice(-8)).catch(() => null)) ?? heard;
    }
    await this.run(async () => {
      const s = this.state.sessions[before.id];
      if (!s || s.mode === 'llamada') return;
      this.note(s, 'cliente', text);
      // Si mientras tanto la conversación avanzó, un "sí" viejo ya no vale.
      if (s.assistant.step !== step && (heard.intent === 'si' || heard.intent === 'no')) return;
      await this.assistant(s, { type: 'dice', heard });
      // Entenderle es saber que sigue ahí, y el plazo corre cuando Lucía termina de contestar.
      // Un radio o quien platica atrás no guarda el lugar de nadie.
      if (heard.intent === 'nada' || (s.assistant.unclear ?? 0) > 1 || s.absentSince === null) return;
      s.absentSince = this.d.now() + (s.assistant.last?.speech.length ?? 0) * 62;
    });
  }

  private async fromKiosk(kioskId: string, m: Exclude<FromKiosk, { t: 'rtc' } | { t: 'dice' }>): Promise<void> {
    const k = this.state.kiosks[kioskId];
    if (!k) return;
    let s = this.sessionOf(kioskId);
    const now = this.d.now();

    switch (m.t) {
      case 'presencia':
        const was = k.present;
        k.present = m.present;
        const bye = s?.assistant.step === 'despedida';
        if (s && m.present && !was && s.absentSince !== null && now - s.absentSince >= (bye ? LIMITS.newcomerMs : LIMITS.absentMs) && s.mode === 'avatar' && !this.livePayment(kioskId)) {
          // El de antes ya se despidió: quien aparece ahora empieza de cero, no frente al recibo del otro.
          await this.endSession(s);
          await this.openSession(kioskId);
        } else if (s) s.absentSince = m.present ? null : bye && was ? now : (s.absentSince ?? now);
        else if (m.present) await this.openSession(kioskId);
        this.broadcastFloor();
        return;
      case 'hola':
        k.present = true;
        if (!s) await this.openSession(kioskId);
        else s.absentSince = null;
        this.broadcastFloor();
        return;
      case 'toca':
        if (!s) s = await this.openSession(kioskId, true);
        s.absentSince = null;
        if (s.mode !== 'llamada') await this.assistant(s, m.value === undefined ? { type: 'toca', id: m.id } : { type: 'toca', id: m.id, value: m.value });
        return;
      case 'silencio':
        if (s?.mode === 'avatar') await this.assistant(s, { type: 'silencio' });
        return;
      case 'cancelar_espera':
        if (s?.mode === 'espera') {
          s.mode = 'avatar';
          s.waitingSince = null;
          this.stay(s);
          this.broadcastFloor();
          await this.assistant(s, { type: 'vuelve_de_llamada', lost: false });
        }
        return;
      case 'colgar':
        if (s?.mode === 'llamada') await this.hangUp(s, 'colgo_cliente');
        return;
      case 'sin_senal':
        // Llegó este mensaje, así que el tótem tiene red: a quien se perdió es al asesor.
        if (s?.mode === 'llamada' && s.callId === m.callId) {
          this.log(`totem:${kioskId}`, 'llamada.sin_senal', s.operatorId ?? undefined);
          await this.backToQueue(s);
        }
        return;
      case 'equipo':
        if (m.trouble.join() === (k.trouble ?? []).join()) return;
        k.trouble = m.trouble;
        this.broadcastFloor();
        return;
      case 'pago_avance': {
        const p = this.ownPayment(kioskId, m.paymentId);
        if (!p) return;
        if (p.byHand && !p.carded) {
          // Contestaron que no se cobró, pero ese lector seguía encendido: acaba de entrar una tarjeta.
          delete p.byHand;
          delete p.needsReview;
        }
        p.carded = true;
        if (!live(p)) return this.doubt(p); // Metió la tarjeta cuando aquí ya se había apagado.
        if (p.state === 'esperando_tarjeta') {
          p.state = 'procesando';
          p.expiresAt = now + LIMITS.processingMs;
          await this.d.data.updatePayment(p);
          this.announcePayment(p);
        }
        return;
      }
      case 'pago_cancelar': {
        const p = this.ownPayment(kioskId, m.paymentId);
        if (!p) return;
        if (m.reason && !p.carded && p.state !== 'aprobado') {
          // El lector ni encendió: es seguro que no se cobró, aunque la noticia llegue tarde.
          if (p.uncertain) {
            await this.reject(p, READER_SILENT);
            return;
          }
          this.confirmOff(p);
        }
        if (p.state !== 'esperando_tarjeta') return;
        if (m.reason) p.declineReason = READER_SILENT;
        await this.stopPayment(p, 'cancelado', m.reason ?? 'cliente');
        return;
      }
      case 'pago_resultado':
        return this.onOutcome(kioskId, m.paymentId, m.outcome);
      case 'calificar':
        if (s) s.stars = m.stars;
        return;
      case 'pagar': {
        if (!k.app) return;
        s ??= await this.openSession(kioskId, true);
        s.absentSince = null;
        const a = await this.d.data.findCustomer(k.app.code).catch(() => null);
        const due = a?.invoices.filter((i) => i.status === 'pendiente').map((i) => i.id) ?? [];
        const r = !a ? 'no_encontrado' : !due.length ? 'nada_pendiente' : await this.createPayment(s, a.code, due, 'app').catch((): ErrorCode => 'fallo_interno');
        if (typeof r !== 'string') return;
        const text = r === 'cobro_en_otro_totem' ? `Hay un pago de esta factura abierto en otra pantalla. Espere ${inMinutes(this.minutesLeft(kioskId, due))} y pruebe de nuevo; así no se le cobra dos veces.` : APP_REFUSED[r];
        this.fail(`totem:${kioskId}`, r, text ?? 'No pudimos abrir el pago. No se le cobró nada.');
        return;
      }
      case 'salir':
        if (!k.app || !s) return;
        if (s.mode === 'llamada' && s.operatorId) this.toOperator(s.operatorId, { t: 'llamada_fin', reason: 'colgo_cliente' });
        s.mode = 'avatar'; // Ya se le dijo a quien atendía.
        await this.endSession(s);
        return;
    }
  }

  private async fromOperator(operatorId: string, m: Exclude<FromOperator, { t: 'rtc' }>): Promise<void> {
    const o = this.state.operators[operatorId];
    if (!o) return;
    const peer: PeerId = `asesor:${operatorId}`;
    const s = this.callOf(operatorId);

    switch (m.t) {
      case 'disponible':
        o.available = m.on;
        this.broadcastFloor();
        return;

      case 'atender': {
        const w = this.state.sessions[m.sessionId];
        if (s) return this.fail(peer, 'no_permitido', 'Ya está en una llamada.');
        if (!w || w.mode !== 'espera') return this.fail(peer, 'ya_atendido', 'Alguien más ya lo está atendiendo.');
        w.mode = 'llamada';
        w.operatorId = operatorId;
        w.lastOperatorId = operatorId;
        w.waitingSince = null;
        w.talkedToPerson = true;
        o.available = true;
        await this.startCall(w);
        this.broadcastFloor();
        this.log(operatorId, 'llamada.atender', w.kioskId, w.id);
        return;
      }

      case 'colgar':
        if (s) await this.hangUp(s, 'colgo_asesor');
        return;

      case 'buscar': {
        const hits = await this.d.data.searchCustomers(m.query);
        this.log(operatorId, 'cliente.buscar', undefined, m.query);
        this.toOperator(operatorId, { t: 'resultados', query: m.query, hits });
        return;
      }

      case 'abrir_cuenta': {
        const account = await this.d.data.findCustomer(m.code);
        this.log(operatorId, 'cliente.abrir', m.code);
        if (account && s) s.customerCode = account.code;
        this.toOperator(operatorId, { t: 'cuenta', account, code: m.code });
        return;
      }

      case 'cobrar': {
        if (!s) return this.fail(peer, 'no_permitido', 'Solo se puede cobrar durante una llamada.');
        if (s.customerCode !== m.code) return this.fail(peer, 'no_permitido', 'Abra primero la cuenta del cliente.');
        const r = await this.createPayment(s, m.code, m.invoiceIds, operatorId);
        if (typeof r === 'string') {
          this.fail(peer, r, r === 'cobro_en_otro_totem'
            ? `Hay un cobro de esa factura en otro tótem, y su lector todavía no confirma si cobró. Espere ${inMinutes(this.minutesLeft(s.kioskId, m.invoiceIds))} y pruebe de nuevo; así no se cobra dos veces.`
            : CHARGE_REFUSED[r] ?? 'No se pudo encender el lector.');
        }
        return;
      }

      case 'cancelar_cobro': {
        const p = this.state.payments[m.paymentId];
        if (!p || !s || p.sessionId !== s.id) return this.fail(peer, 'no_encontrado', 'Ese cobro ya no está activo.');
        if (p.state === 'procesando') return this.fail(peer, 'no_permitido', 'El cliente ya puso la tarjeta; espere el resultado.');
        await this.stopPayment(p, 'cancelado', operatorId);
        return;
      }
    }
  }

  /* ───────── tiempo ───────── */

  /** Lo llama la alarma. Es seguro llamarlo de más. */
  tick(): Promise<void> {
    return this.run(async () => {
      const now = this.d.now();
      for (const p of Object.values(this.state.payments)) {
        if (live(p) && now >= p.expiresAt) await this.stopPayment(p, 'vencido', 'reloj');
        else if (unconfirmed(p) && now >= confirmBy(p)) await this.doubt(p);
      }
      for (const s of Object.values(this.state.sessions)) {
        if (!this.state.sessions[s.id]) continue;
        if (s.kioskLostAt !== null && now >= s.kioskLostAt + this.graceMs(s) && !this.livePayment(s.kioskId)) {
          await this.endSession(s);
          continue;
        }
        if (s.mode === 'llamada' && s.operatorLostAt !== null && now >= s.operatorLostAt + LIMITS.graceMs) {
          const o = s.operatorId ? this.state.operators[s.operatorId] : undefined;
          if (o && !o.connId) o.available = false;
          await this.backToQueue(s);
          continue;
        }
        if (s.absentSince !== null && s.mode !== 'llamada' && now >= s.absentSince + this.awayMs(s) && !this.livePayment(s.kioskId)) {
          await this.endSession(s);
          continue;
        }
        if (s.mode === 'espera' && now >= (s.nudgedAt ?? s.waitingSince ?? now) + LIMITS.nudgeMs) {
          s.nudgedAt = now;
          if (s.assistant.step !== 'cobrando') await this.assistant(s, { type: 'espera_larga' });
        }
      }
    });
  }

  private nextWake(): number | null {
    const t: number[] = [];
    for (const p of Object.values(this.state.payments)) {
      if (live(p)) t.push(p.expiresAt);
      else if (unconfirmed(p)) t.push(confirmBy(p));
    }
    for (const s of Object.values(this.state.sessions)) {
      const paying = !!this.livePayment(s.kioskId);
      if (s.kioskLostAt !== null && !paying) t.push(s.kioskLostAt + this.graceMs(s));
      if (s.mode === 'llamada' && s.operatorLostAt !== null) t.push(s.operatorLostAt + LIMITS.graceMs);
      if (s.absentSince !== null && s.mode !== 'llamada' && !paying) t.push(s.absentSince + this.awayMs(s));
      if (s.mode === 'espera') t.push((s.nudgedAt ?? s.waitingSince ?? this.d.now()) + LIMITS.nudgeMs);
    }
    return t.length ? Math.min(...t) : null;
  }

  private graceMs(s: Session): number {
    // En llamada hay un asesor viendo una imagen congelada: ahí no se le espera más que a un tótem.
    return this.appOf(s) && s.mode !== 'llamada' ? LIMITS.phoneGraceMs : LIMITS.graceMs;
  }
  /** De quién es el teléfono, si no es un tótem. */
  private appOf(s: Session): KioskInfo['app'] {
    return this.state.kiosks[s.kioskId]?.app;
  }
  /** Un tótem apagado sigue en la lista de su oficina. El teléfono que se fue no tiene por qué quedarse. */
  private dropPhone(id: string): void {
    const k = this.state.kiosks[id];
    if (k?.app && !k.connId && !this.sessionOf(id)) delete this.state.kiosks[id];
  }

  /** Cuánto se espera a quien la cámara dejó de ver. */
  private awayMs(s: Session): number {
    if (s.mode === 'espera') return LIMITS.queueAwayMs;
    return s.assistant.step !== 'despedida' && this.recentPayment(s)?.state === 'aprobado' ? LIMITS.receiptAwayMs : LIMITS.absentMs;
  }
  /** Pasó algo que la persona tiene que ver: el plazo de ausencia vuelve a empezar. */
  private stay(s: Session): void {
    if (s.absentSince !== null) s.absentSince = this.d.now();
  }

  /* ───────── atención ───────── */

  private async openSession(kioskId: string, quiet = false): Promise<Session> {
    const s: Session = {
      id: this.d.id(), kioskId, startedAt: this.d.now(), mode: 'avatar', waitingSince: null, nudgedAt: null, operatorId: null, callId: null,
      assistant: newAssistant(), customerCode: null, transcript: [], absentSince: null, kioskLostAt: null, operatorLostAt: null,
      talkedToPerson: false, lastOperatorId: null, paidCents: 0, stars: null,
    };
    this.state.sessions[s.id] = s;
    const own = this.appOf(s);
    if (own) {
      // Ya comprobó de quién es el teléfono: Lucía y el asesor lo reciben con su cuenta abierta.
      s.customerCode = own.code;
      await this.refreshAccount(s);
    }
    if (!quiet) await this.assistant(s, { type: 'llega' });
    return s;
  }

  private async endSession(s: Session): Promise<void> {
    const p = this.livePayment(s.kioskId);
    if (p) await this.stopPayment(p, 'cancelado', 'fin de la atención');
    if (s.mode === 'llamada' && s.operatorId) this.toOperator(s.operatorId, { t: 'llamada_fin', reason: 'se_corto' });
    delete this.state.sessions[s.id];
    this.forgetPayments();
    this.toKiosk(s.kioskId, { t: 'sesion_fin' });
    await this.d.data.saveSession({
      id: s.id, kioskId: s.kioskId, startedAt: s.startedAt, endedAt: this.d.now(), goal: s.assistant.goal, customerCode: s.customerCode ?? s.servedCode ?? null,
      operatorId: s.lastOperatorId, talkedToPerson: s.talkedToPerson, paidCents: s.paidCents, stars: s.stars,
    });
    this.dropPhone(s.kioskId);
    this.broadcastFloor();
  }

  /**
   * Un cobro vencido o cancelado todavía puede llegar aprobado (el banco contestó
   * tarde), así que se recuerda un día completo aunque el cliente ya no esté; y un mes
   * si el lector nunca confirmó que no cobró.
   */
  private forgetPayments(): void {
    const now = this.d.now();
    for (const [id, p] of Object.entries(this.state.payments)) {
      const settled = p.state === 'aprobado' || p.state === 'rechazado';
      const keep = settled || p.simulated || (p.needsReview === false && !p.byHand) ? LIMITS.lateMs : LIMITS.unconfirmedMs;
      if (!live(p) && !p.uncertain && ((settled && !this.state.sessions[p.sessionId]) || now - (p.decidedAt ?? p.createdAt) > keep)) delete this.state.payments[id];
    }
  }

  private async assistant(s: Session, ev: AssistantEvent): Promise<void> {
    const now = this.d.now();
    const reader = this.livePayment(s.kioskId);
    const doubts = Object.values(this.state.payments).filter((x) => x.uncertain && x.sessionId === s.id);
    const doubt = doubts.findLast((x) => !this.paidAfter(x));
    const own = this.appOf(s);
    const ctx: Ctx = {
      ...(own ? { app: own.code } : {}),
      company: this.d.company,
      availability: this.availability(),
      hour: localTime(now, this.d.company.schedule.timeZone).hour,
      waiting: s.mode === 'espera',
      cardIn: reader?.state === 'procesando',
      ...(reader ? { charging: reader.amountCents } : {}),
      ...(doubt ? { doubt: { id: doubt.id, cents: doubt.amountCents } } : {}),
      ...(doubts.length ? { unsettled: doubts.map((x) => x.customerCode) } : {}),
    };
    const had = s.assistant.account;
    const r = advance(s.assistant, ev, ctx);
    s.assistant = r.state;
    if (had && !r.state.account && s.mode !== 'llamada') {
      // "No es mi cuenta", "ahora no" o se despidió: que el asesor o la llamada no salgan con la de antes.
      if (r.state.step !== 'pedir_codigo' || s.paidCents) s.servedCode = s.customerCode;
      s.customerCode = null;
    }
    if (s.mode === 'espera' && r.effects.some((e) => e.type === 'terminar')) {
      // Se despidió: que un asesor no conteste a nadie, ni quien llegue detrás herede su lugar.
      s.mode = 'avatar';
      s.waitingSince = null;
      this.broadcastFloor();
    }
    if (r.say) {
      this.note(s, 'avatar', r.say.text);
      this.toKiosk(s.kioskId, { t: 'avatar', say: r.say, waiting: s.mode === 'espera' });
    }
    for (const e of r.effects) await this.effect(s, e);
  }

  private async effect(s: Session, e: Effect): Promise<void> {
    switch (e.type) {
      case 'buscar': {
        const k = this.state.kiosks[s.kioskId];
        if (k?.app) {
          // Diga lo que diga, desde un teléfono solo se abre la cuenta con la que entró.
          s.customerCode = k.app.code;
          const mine = await this.d.data.findCustomer(k.app.code).catch(() => undefined);
          return this.assistant(s, mine === undefined ? { type: 'busqueda_fallo' } : { type: 'cuenta', account: mine && toPublic(mine) });
        }
        const recent = (k?.lookups ?? []).filter((l) => l.at > this.d.now() - 60 * 60_000);
        if (recent.length >= LIMITS.lookupsPerHour || recent.filter((l) => !l.found).length >= LIMITS.missesPerHour) {
          this.log('avatar', 'cliente.bloqueado', e.code, s.kioskId);
          return this.assistant(s, { type: 'busqueda_bloqueada' });
        }
        const a = await this.d.data.findCustomer(e.code).catch(() => undefined);
        if (a === undefined) return this.assistant(s, { type: 'busqueda_fallo' });
        if (k) k.lookups = [...recent, { at: this.d.now(), found: !!a }];
        this.log('avatar', 'cliente.abrir', e.code, s.kioskId);
        if (a) s.customerCode = a.code;
        return this.assistant(s, { type: 'cuenta', account: a ? toPublic(a) : null });
      }
      case 'cobrar': {
        const r = s.customerCode ? await this.createPayment(s, s.customerCode, e.invoiceIds, 'avatar').catch((): ErrorCode => 'fallo_interno') : 'no_encontrado';
        if (r === 'cobro_en_otro_totem') await this.assistant(s, { type: 'pago_en_otro_totem', minutes: this.minutesLeft(s.kioskId, e.invoiceIds) });
        else if (typeof r === 'string') await this.assistant(s, { type: 'pago_no_disponible', why: r === 'cobro_por_confirmar' ? 'por_confirmar' : 'lector' });
        return;
      }
      case 'detener_cobro': {
        const p = this.livePayment(s.kioskId);
        if (p) await this.stopPayment(p, 'cancelado', 'cliente');
        return;
      }
      case 'pedir_persona':
        s.mode = 'espera';
        s.waitingSince = this.d.now();
        s.nudgedAt = null;
        this.broadcastFloor();
        return;
      case 'reportar_falla':
        if (s.customerCode) await this.d.data.addOutage({ id: this.d.id(), at: this.d.now(), kioskId: s.kioskId, customerCode: s.customerCode });
        return;
      case 'pedir_llamada':
        if (s.callback?.code !== s.customerCode) s.callback = { id: this.d.id(), code: s.customerCode };
        await this.d.data.addCallback({ id: s.callback.id, at: this.d.now(), kioskId: s.kioskId, phone: e.phone, customerCode: s.customerCode, reason: s.assistant.goal ?? 'que_me_llamen' });
        return;
      case 'terminar':
        // La presencia decide el final: si se queda, la atención sigue abierta un momento.
        s.absentSince ??= this.d.now();
        return;
    }
  }

  /** `back`: es la misma llamada, después de un corte. */
  private async startCall(s: Session, back = false): Promise<void> {
    const o = s.operatorId ? this.state.operators[s.operatorId] : undefined;
    if (!o) return;
    // Cada intento lleva id nuevo: las señales de un intento anterior se descartan.
    s.callId = this.d.id();
    const callId = s.callId;
    const [ice, account] = await Promise.all([
      this.d.ice().catch((): IceServer[] => []),
      // Sin la ficha la llamada sale igual: el asesor la busca a mano.
      s.customerCode ? this.d.data.findCustomer(s.customerCode).catch(() => null) : null,
    ]);
    this.toOperator(o.id, { t: 'llamada', callId, brief: this.brief(s), ice, account });
    this.toKiosk(s.kioskId, { t: 'llamada', callId, operator: { id: o.id, name: o.name, title: o.title }, ice });
    // Al que contesta, lo que él cobró. Al que vuelve de un corte, lo último que se supo, lo haya encendido quien sea.
    const p = this.livePayment(s.kioskId) ?? this.recentPayment(s, back ? undefined : o.id);
    // Primero lo que siga en duda, lo haya encendido quien sea: así lo último que queda a la vista es lo más reciente.
    const doubts = Object.values(this.state.payments).filter((x) => x.uncertain && x.sessionId === s.id && x !== p);
    for (const x of p ? [...doubts, p] : doubts) this.toOperator(o.id, { t: 'cobro', payment: { ...x } });
  }

  private async hangUp(s: Session, reason: 'colgo_asesor' | 'colgo_cliente'): Promise<void> {
    const op = s.operatorId;
    const p = this.livePayment(s.kioskId);
    if (p?.state === 'esperando_tarjeta') await this.stopPayment(p, 'cancelado', reason);
    s.mode = 'avatar';
    s.operatorId = null;
    s.callId = null;
    s.operatorLostAt = null;
    this.stay(s);
    if (op) this.toOperator(op, { t: 'llamada_fin', reason });
    this.toKiosk(s.kioskId, { t: 'llamada_fin', reason });
    await this.refreshAccount(s);
    await this.assistant(s, { type: 'vuelve_de_llamada', lost: false });
    this.broadcastFloor();
  }

  /** Se cayó el asesor: el cliente conserva su lugar, al frente de la fila. */
  private async backToQueue(s: Session): Promise<void> {
    const op = s.operatorId;
    s.mode = 'espera';
    s.waitingSince = s.startedAt;
    s.nudgedAt = this.d.now();
    s.operatorId = null;
    s.callId = null;
    s.operatorLostAt = null;
    this.stay(s);
    if (op) this.toOperator(op, { t: 'llamada_fin', reason: 'se_corto' });
    this.toKiosk(s.kioskId, { t: 'llamada_fin', reason: 'se_corto' });
    await this.refreshAccount(s);
    await this.assistant(s, { type: 'vuelve_de_llamada', lost: true });
    this.broadcastFloor();
  }

  /** En la llamada el asesor pudo abrir otra cuenta o cobrar: Lucía sigue con la de ahora, no con la de antes. */
  private async refreshAccount(s: Session): Promise<void> {
    // En la app el cliente vuelve siempre a la suya, haya abierto la que haya abierto el asesor.
    s.customerCode = this.appOf(s)?.code ?? s.customerCode;
    if (!s.customerCode) return;
    const a = await this.d.data.findCustomer(s.customerCode).catch(() => undefined);
    if (a !== undefined) s.assistant = { ...s.assistant, account: a ? toPublic(a) : null };
  }

  /* ───────── cobros ───────── */

  private async createPayment(s: Session, code: string, invoiceIds: string[], by: string): Promise<Payment | ErrorCode> {
    if (this.livePayment(s.kioskId)) return 'cobro_en_curso';
    if (!this.d.simulated && this.appOf(s)) return 'sin_pago_en_app';
    const a = await this.d.data.findCustomer(code);
    if (!a) return 'no_encontrado';
    const chosen = a.invoices.filter((i) => i.status === 'pendiente' && invoiceIds.includes(i.id));
    if (chosen.length === 0 || chosen.length !== invoiceIds.length) return 'factura_no_pendiente';
    // Si el banco pudo haber cobrado ya una de estas facturas, o está por hacerlo, ningún tótem la cobra otra vez.
    if (Object.values(this.state.payments).some((x) => x.uncertain && sameBill(x, invoiceIds))) return 'cobro_por_confirmar';
    if (this.elsewhere(s.kioskId, invoiceIds).length) return 'cobro_en_otro_totem';
    const now = this.d.now();
    const p: Payment = {
      id: this.d.id(), sessionId: s.id, kioskId: s.kioskId, customerCode: code, invoiceIds: chosen.map((i) => i.id),
      // El monto sale de las facturas guardadas, nunca de lo que mande una pantalla.
      amountCents: chosen.reduce((n, i) => n + i.amountCents, 0),
      currency: 'HNL', state: 'esperando_tarjeta', requestedBy: by, createdAt: now, expiresAt: now + LIMITS.paymentMs, nonce: this.d.id(), simulated: this.d.simulated,
      customerName: toPublic(a).displayName,
    };
    await this.d.data.createPayment(p);
    this.state.payments[p.id] = p;
    this.log(by, 'cobro.crear', p.id, `${p.amountCents} ${code}`);
    this.announcePayment(p);
    return p;
  }

  /** Cobros de estas facturas en otro tótem que todavía no terminan. No están en Pendientes: solo hay que esperar. */
  private elsewhere(kioskId: string, invoiceIds: string[]): Payment[] {
    return Object.values(this.state.payments).filter((x) => x.kioskId !== kioskId && (live(x) || unconfirmed(x)) && sameBill(x, invoiceIds));
  }
  /** En cuántos minutos ya no hay que esperarlos: se sabe cómo terminaron, o quedaron en Pendientes. */
  private minutesLeft(kioskId: string, invoiceIds: string[]): number {
    const until = this.elsewhere(kioskId, invoiceIds).map((x) => (live(x) ? x.expiresAt : confirmBy(x)));
    return Math.max(1, Math.ceil((Math.max(...until) - this.d.now()) / 60_000));
  }

  private async stopPayment(p: Payment, to: 'cancelado' | 'vencido', by: string): Promise<void> {
    if (!live(p) || (to === 'cancelado' && p.state === 'procesando' && by !== 'fin de la atención')) return;
    // Con la tarjeta ya puesta, que se acabe el tiempo no significa que no se cobró. Sin
    // conexión con el tótem tampoco: el lector sigue encendido y nadie lo puede apagar.
    // Ni con el puente del lector caído: la terminal sigue cobrando sola.
    const k = this.state.kiosks[p.kioskId];
    const deaf = !k?.connId || (p.needsReview !== false && !!k.trouble?.includes('lector'));
    if (!p.simulated && (p.state === 'procesando' || p.carded || deaf)) {
      p.uncertain = true;
      p.needsReview = true;
    }
    p.state = to;
    p.decidedAt = this.d.now();
    await this.d.data.updatePayment(p);
    this.log(by, p.uncertain ? 'cobro.incierto' : `cobro.${to}`, p.id);
    await this.announceEnd(p);
  }

  /** Lo dimos por apagado, pero el tótem quizá no se enteró a tiempo: se bloquea hasta saber qué pasó. */
  private async doubt(p: Payment): Promise<void> {
    if (!unconfirmed(p)) return;
    p.uncertain = true;
    p.needsReview = true;
    p.decidedAt = this.d.now(); // La noticia es de ahora: si hay un corte, se repite.
    await this.d.data.updatePayment(p);
    this.log('reloj', 'cobro.incierto', p.id);
    this.askReader(p.kioskId);
    await this.announceLate(p);
  }

  /**
   * Le pide al puente de ese tótem que aclare lo que sigue en duda. Va la lista completa: si el
   * puente está apagado, la pantalla la guarda y se la pasa al volver.
   */
  private askReader(kioskId: string): void {
    const payments = Object.values(this.state.payments).filter((x) => x.kioskId === kioskId && x.uncertain).map(({ id, nonce, amountCents, createdAt }) => ({ id, nonce, amountCents, createdAt }));
    if (payments.length) this.toKiosk(kioskId, { t: 'aclarar', payments });
  }

  /** Un corte tarda en notarse: lo que se apagó justo antes pudo no llegarle al lector. */
  private async doubtRecent(kioskId: string): Promise<void> {
    for (const p of Object.values(this.state.payments)) if (p.kioskId === kioskId) await this.doubt(p);
  }

  /** Es seguro que no se cobró. */
  private async reject(p: Payment, why: string): Promise<void> {
    p.needsReview = false; // Se sabe: ya no hay nada que dudar.
    delete p.uncertain;
    p.decidedAt = this.d.now();
    // Apretó "cancelar" en el lector antes de poner la tarjeta: no es un rechazo del banco.
    if (p.state === 'esperando_tarjeta' && why === CANCELLED_AT_READER) p.state = 'cancelado';
    else {
      p.state = 'rechazado';
      p.declineReason = why;
    }
    await this.d.data.updatePayment(p);
    this.log(`totem:${p.kioskId}`, `cobro.${p.state}`, p.id, why);
    await this.announceLate(p);
  }

  private async onOutcome(kioskId: string, paymentId: string, o: PaymentOutcome): Promise<void> {
    const p = this.ownPayment(kioskId, paymentId);
    const peer: PeerId = `totem:${kioskId}`;
    if (!p) {
      // Dinero que nadie espera: que quede escrito para compararlo con el reporte del banco.
      if (o.approved) this.log(peer, 'cobro.desconocido', paymentId, o.authCode);
      return this.fail(peer, 'no_encontrado', 'Ese cobro no es de este tótem.');
    }
    if (p.state === 'aprobado' || p.state === 'rechazado') return; // resultado repetido
    if (o.approved && !p.simulated) {
      // Aunque la firma no se pueda comprobar, hubo tarjeta: ya no se puede decir que no se cobró.
      p.carded = true;
      if (!live(p)) await this.doubt(p);
    }
    if (!p.simulated && !(await this.d.verifyOutcome?.(p, o))) {
      this.log(peer, 'cobro.firma_invalida', p.id);
      return this.fail(peer, 'no_permitido', 'El resultado del pinpad no trae una firma válida.');
    }
    const late = !live(p);
    if (late && !o.approved && !p.uncertain) return this.confirmOff(p);
    if (o.last4) p.last4 = o.last4;
    if (o.brand) p.brand = o.brand;
    if (!o.approved) return this.reject(p, o.declineReason ?? 'El banco no aprobó la tarjeta');
    delete p.uncertain;
    p.decidedAt = this.d.now();

    // Aprobado manda siempre, aunque ya lo hubiéramos dado por vencido: el banco ya cobró.
    p.state = 'aprobado';
    if (o.authCode) p.authCode = o.authCode;
    p.receiptKey = this.d.id();
    const { account, clean } = await this.d.data.settlePayment(p);
    if (account) p.serviceActive = account.status === 'activo';
    if (!clean || late) {
      p.needsReview = true;
      await this.d.data.updatePayment(p);
    }
    this.log(peer, clean && !late ? 'cobro.aprobado' : 'cobro.por_revisar', p.id, p.authCode);
    this.announcePayment(p);
    this.credit(p, account);
    await this.tellAssistant(p);
  }

  /** Lo pagado cuenta en la atención, y el asesor ve la cuenta ya sin esas facturas. */
  private credit(p: Payment, account: CustomerAccount | null): void {
    const s = this.state.sessions[p.sessionId];
    if (s) s.paidCents += p.amountCents;
    if (s?.operatorId && account) this.toOperator(s.operatorId, { t: 'cuenta', account, code: account.code });
  }

  /** El lector confirma que no cobró. El cliente ya lo sabe; el asesor lo estaba esperando. */
  private confirmOff(p: Payment): void {
    if (p.needsReview !== undefined) return;
    p.needsReview = false;
    p.decidedAt = this.d.now(); // La noticia es de ahora: si a la consola le toca un corte, se repite.
    if (!live(p) && !this.doubtBehind(p)) this.tellOperator(p);
  }

  /** Una persona comparó el cobro con el reporte del banco: esas facturas se pueden volver a cobrar. */
  reviewed(paymentId: string, charged: boolean, by: string): Promise<void> {
    return this.run(async () => {
      const p = this.state.payments[paymentId];
      if (!p) return;
      p.needsReview = false;
      if (p.uncertain) {
        let account: CustomerAccount | null = null;
        p.decidedAt = this.d.now();
        if (charged) {
          p.state = 'aprobado';
          p.receiptKey = this.d.id();
          ({ account } = await this.d.data.settlePayment(p));
          if (account) p.serviceActive = account.status === 'activo';
          this.log(by, 'cobro.confirmado', p.id);
        } else p.byHand = true;
        delete p.uncertain;
        if (charged) this.credit(p, account);
        await this.announceLate(p); // Si el cliente sigue ahí, que lo sepa.
      }
      this.forgetPayments();
    });
  }

  /**
   * Con otro cobro ya encendido en ese tótem, la pantalla y Lucía son de ese; y si después ya pagó, de su
   * recibo. El asesor sí se entera. Cuando el otro termina sin cobrar, Lucía recuerda la duda.
   */
  private async announceLate(p: Payment): Promise<void> {
    if (this.livePayment(p.kioskId) || (p.state !== 'aprobado' && this.paidAfter(p))) return this.tellOperator(p);
    await this.announceEnd(p);
  }
  private paidAfter(p: Payment): boolean {
    // Están en el orden en que se pidieron.
    return Object.values(this.state.payments).findLast((x) => x === p || (x.sessionId === p.sessionId && x.state === 'aprobado')) !== p;
  }

  /** Si no cobró pero hay otro en duda por la misma factura, lo último que se ve y se oye es la duda. */
  private async announceEnd(p: Payment): Promise<void> {
    const doubt = this.doubtBehind(p);
    this.announcePayment(p);
    if (doubt) this.announcePayment(doubt);
    await this.tellAssistant(doubt ?? p);
  }

  /** Otro cobro de esa atención y de la misma factura que nadie sabe si se hizo. Con un aprobado manda el recibo. */
  private doubtBehind(p: Payment): Payment | undefined {
    if (p.uncertain || p.state === 'aprobado') return undefined;
    return Object.values(this.state.payments).findLast((x) => x.uncertain && x.sessionId === p.sessionId && sameBill(x, p.invoiceIds));
  }

  /** El avatar solo comenta el cobro si es él quien atiende. */
  private async tellAssistant(p: Payment): Promise<void> {
    const s = this.state.sessions[p.sessionId];
    if (s) this.stay(s);
    if (s && s.mode !== 'llamada') await this.assistant(s, { type: 'pago', payment: p });
  }

  private announcePayment(p: Payment): void {
    const s = this.state.sessions[p.sessionId];
    // Un resultado tardío no se le enseña a quien llegó después: es el recibo de otra persona.
    if (s) this.toKiosk(p.kioskId, { t: 'cobro', payment: kioskView(p), description: describe(p) });
    this.tellOperator(p);
  }
  /** Si ya colgaron, a quien atendió: su resumen quedó esperando al banco. */
  private tellOperator(p: Payment): void {
    const s = this.state.sessions[p.sessionId];
    const op = s?.operatorId ?? s?.lastOperatorId;
    if (op) this.toOperator(op, { t: 'cobro', payment: { ...p } });
  }

  /* ───────── consultas ───────── */

  availability(): Availability {
    const now = this.d.now();
    const online = Object.values(this.state.operators).filter((o) => o.connId && o.available);
    const open = isOpen(this.d.company.schedule, now);
    const next = open ? undefined : nextOpening(this.d.company.schedule, now);
    return {
      open,
      online: online.length,
      free: online.filter((o) => !this.callOf(o.id)).length,
      waiting: this.queue().length,
      ...(next ? { nextOpening: next } : {}),
    };
  }

  private queue(): Session[] {
    return Object.values(this.state.sessions).filter((s) => s.mode === 'espera').sort((a, b) => (a.waitingSince ?? 0) - (b.waitingSince ?? 0));
  }
  private sessionOf(kioskId: string): Session | undefined {
    return Object.values(this.state.sessions).find((s) => s.kioskId === kioskId);
  }
  private callOf(operatorId: string): Session | undefined {
    return Object.values(this.state.sessions).find((s) => s.mode === 'llamada' && s.operatorId === operatorId);
  }
  private livePayment(kioskId: string): Payment | undefined {
    return Object.values(this.state.payments).find((p) => p.kioskId === kioskId && live(p));
  }
  /** El último cobro de esta atención del que se supo algo hace poco. Si no cobró y su factura está en duda, la duda. */
  private recentPayment(s: Session, by?: string): Payment | undefined {
    const since = this.d.now() - LIMITS.recentMs;
    const p = Object.values(this.state.payments).filter((p) => p.sessionId === s.id && (p.decidedAt ?? 0) >= since && (!by || p.requestedBy === by) && !this.paidAfter(p)).sort((a, b) => b.createdAt - a.createdAt)[0];
    return (p && this.doubtBehind(p)) ?? p;
  }
  private ownPayment(kioskId: string, id: string): Payment | undefined {
    const p = this.state.payments[id];
    return p?.kioskId === kioskId ? p : undefined;
  }

  private brief(s: Session): SessionBrief {
    const k = this.state.kiosks[s.kioskId];
    return {
      sessionId: s.id, kiosk: k ? infoOf(k) : { id: s.kioskId, name: '', place: '' }, startedAt: s.startedAt, mode: s.mode,
      goal: s.assistant.goal, transcript: s.transcript.slice(-12),
      ...(s.waitingSince !== null ? { waitingSince: s.waitingSince } : {}),
      ...(s.customerCode ? { customerCode: s.customerCode } : {}),
    };
  }

  /* ───────── salida ───────── */

  private broadcastFloor(): void {
    const availability = this.availability();
    const queue = this.queue();
    // Los teléfonos no son tótems que cuidar: se ven en la fila cuando piden a alguien.
    const kiosks: KioskStatus[] = Object.values(this.state.kiosks).filter((k) => !k.app).map((k) => {
      const s = this.sessionOf(k.id);
      const op = s?.operatorId ? this.state.operators[s.operatorId]?.name : undefined;
      return { id: k.id, name: k.name, place: k.place, online: !!k.connId, present: k.present, session: s?.mode ?? null, ...(op ? { operatorName: op } : {}), ...(k.trouble?.length ? { trouble: k.trouble } : {}) };
    });
    const briefs = queue.map((s) => this.brief(s));
    for (const o of Object.values(this.state.operators)) {
      if (!o.connId) continue;
      this.toOperator(o.id, { t: 'disponibilidad', availability });
      this.toOperator(o.id, { t: 'totems', kiosks });
      this.toOperator(o.id, { t: 'fila', queue: briefs });
    }
    for (const k of Object.values(this.state.kiosks)) if (k.connId) this.toKiosk(k.id, { t: 'disponibilidad', availability });
    queue.forEach((s, i) => this.toKiosk(s.kioskId, { t: 'espera', position: i + 1 }));
  }

  private toKiosk(id: string, m: ToKiosk): void {
    if (this.state.kiosks[id]?.connId) this.d.send(`totem:${id}`, m);
  }
  private toOperator(id: string, m: ToOperator): void {
    if (this.state.operators[id]?.connId) this.d.send(`asesor:${id}`, m);
  }
  private fail(to: PeerId, code: ErrorCode, message: string): void {
    this.d.send(to, { t: 'error', code, message });
  }
  private note(s: Session, who: TranscriptLine['who'], text: string): void {
    s.transcript.push({ who, text, at: this.d.now() });
    if (s.transcript.length > LIMITS.transcript) s.transcript.splice(0, s.transcript.length - LIMITS.transcript);
  }
  private log(actor: string, action: string, subject?: string, detail?: string): void {
    const e: AuditEntry = { at: this.d.now(), actor, action };
    if (subject) e.subject = subject;
    if (detail) e.detail = detail;
    // La bitácora no puede tumbar una atención.
    void this.d.data.audit(e).catch(() => undefined);
  }

  /** Todo lo que cambia estado pasa en fila: dos "cobrar" a la vez no hacen dos cobros. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const job = this.tail.then(fn).finally(() => {
      this.d.persist(this.state);
      this.d.wakeAt(this.nextWake());
    });
    this.tail = job.catch(() => undefined);
    return job;
  }
}

function split(p: PeerId): ['totem' | 'asesor', string] {
  const i = p.indexOf(':');
  return [p.slice(0, i) as 'totem' | 'asesor', p.slice(i + 1)];
}

const infoOf = (k: KioskInfo): KioskInfo => ({ id: k.id, name: k.name, place: k.place, ...(k.app ? { app: k.app } : {}) });

function kioskView(p: Payment): KioskPayment {
  const { requestedBy: _r, sessionId: _s, ...rest } = p;
  return rest;
}

function describe(p: Payment): string {
  return p.invoiceIds.length === 1 ? 'Factura de internet' : `${p.invoiceIds.length} facturas de internet`;
}
