import type {
  Availability, CustomerAccount, CustomerHit, IceServer, KioskInfo, KioskPayment, KioskStatus, KioskTrouble,
  OperatorInfo, Payment, PaymentOutcome, SessionBrief, TranscriptLine,
} from './types.ts';
import type { Say } from './assistant.ts';

/** Mensajes JSON por WebSocket (o BroadcastChannel en la demo local). */

export type PeerRole = 'totem' | 'asesor';
export type PeerId = `${PeerRole}:${string}`;

export type RtcSignal =
  | { kind: 'description'; description: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string } }
  | { kind: 'candidate'; candidate: Record<string, unknown> | null }
  /** Estado de medios del otro lado: para mostrar "micrófono apagado" o "video en pausa". */
  | { kind: 'media'; audio: boolean; video: boolean };

/* ─────────────── tótem → hub ─────────────── */
export type FromKiosk =
  | { t: 'presencia'; present: boolean }
  /** Alguien tocó la pantalla o llegó: arranca la atención. */
  | { t: 'hola' }
  | { t: 'dice'; text: string }
  | { t: 'toca'; id: string; value?: string }
  | { t: 'silencio' }
  | { t: 'cancelar_espera' }
  | { t: 'colgar' }
  | { t: 'rtc'; callId: string; signal: RtcSignal }
  | { t: 'pago_avance'; paymentId: string }
  | { t: 'pago_resultado'; paymentId: string; outcome: PaymentOutcome }
  /** `lector` = no llegó a encender, lo haya cancelado alguien o no: es seguro que no se cobró. */
  | { t: 'pago_cancelar'; paymentId: string; reason?: 'lector' }
  | { t: 'calificar'; stars: number }
  /** La llamada lleva rato sin imagen ni sonido, aunque este tótem sí tiene conexión. */
  | { t: 'sin_senal'; callId: string }
  | { t: 'equipo'; trouble: KioskTrouble[] }
  /** Solo desde la app: pagar todo lo pendiente de su cuenta, sin pasar por Lucía. */
  | { t: 'pagar' }
  /** Solo desde la app: cerró la ventana. No hay que esperarlo. */
  | { t: 'salir' };

/* ─────────────── asesor → hub ─────────────── */
export type FromOperator =
  | { t: 'disponible'; on: boolean }
  | { t: 'atender'; sessionId: string }
  | { t: 'colgar' }
  | { t: 'buscar'; query: string }
  | { t: 'abrir_cuenta'; code: string }
  | { t: 'cobrar'; code: string; invoiceIds: string[] }
  | { t: 'cancelar_cobro'; paymentId: string }
  | { t: 'rtc'; callId: string; signal: RtcSignal };

/* ─────────────── hub → tótem ─────────────── */
export type ToKiosk =
  | { t: 'bienvenida'; kiosk: KioskInfo; company: { name: string; assistantName: string; timeZone: string }; availability: Availability; simulated: boolean; now: number }
  | { t: 'disponibilidad'; availability: Availability }
  | { t: 'avatar'; say: Say; waiting: boolean }
  | { t: 'espera'; position: number }
  | { t: 'llamada'; callId: string; operator: OperatorInfo; ice: IceServer[] }
  | { t: 'llamada_fin'; reason: 'colgo_asesor' | 'colgo_cliente' | 'se_corto' }
  | { t: 'rtc'; callId: string; signal: RtcSignal }
  | { t: 'cobro'; payment: KioskPayment; description: string }
  /** Cobros sin confirmar de este tótem: que el lector diga qué pasó con cada uno. No se muestra. */
  | { t: 'aclarar'; payments: Pick<KioskPayment, 'id' | 'nonce' | 'amountCents' | 'createdAt'>[] }
  | { t: 'sesion_fin' }
  | { t: 'error'; code: ErrorCode; message: string };

/* ─────────────── hub → asesor ─────────────── */
export type ToOperator =
  | { t: 'bienvenida'; operator: OperatorInfo; availability: Availability; available: boolean; simulated: boolean; now: number }
  | { t: 'disponibilidad'; availability: Availability }
  | { t: 'totems'; kiosks: KioskStatus[] }
  | { t: 'fila'; queue: SessionBrief[] }
  | { t: 'llamada'; callId: string; brief: SessionBrief; ice: IceServer[]; account: CustomerAccount | null }
  | { t: 'llamada_fin'; reason: 'colgo_asesor' | 'colgo_cliente' | 'se_corto' }
  | { t: 'rtc'; callId: string; signal: RtcSignal }
  | { t: 'resultados'; query: string; hits: CustomerHit[] }
  | { t: 'cuenta'; account: CustomerAccount | null; code: string }
  | { t: 'cobro'; payment: Payment }
  | { t: 'error'; code: ErrorCode; message: string };

export type ErrorCode = 'mensaje_invalido' | 'no_permitido' | 'ya_atendido' | 'cobro_en_curso' | 'cobro_en_otro_totem' | 'cobro_por_confirmar' | 'factura_no_pendiente' | 'nada_pendiente' | 'sin_pago_en_app' | 'no_encontrado' | 'fallo_interno' | 'reemplazado';

export type { TranscriptLine };

/* ─────────────── validación ───────────────
 * Nada de lo que llega por la red se usa sin pasar por aquí. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number, min = 1): v is string => typeof v === 'string' && v.length >= min && v.length <= max;
const optStr = (v: unknown, max: number): v is string | undefined => v === undefined || str(v, max, 0);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const TROUBLES: KioskTrouble[] = ['camara', 'microfono', 'lector'];
const ID = /^[\w-]{1,64}$/;
const id = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

function signal(v: unknown): RtcSignal | null {
  if (!isObj(v)) return null;
  if (v.kind === 'description' && isObj(v.description)) {
    const { type, sdp } = v.description;
    if ((type === 'offer' || type === 'answer' || type === 'pranswer' || type === 'rollback') && optStr(sdp, 65_536)) {
      return { kind: 'description', description: sdp === undefined ? { type } : { type, sdp } };
    }
  }
  if (v.kind === 'candidate') {
    if (v.candidate === null) return { kind: 'candidate', candidate: null };
    if (isObj(v.candidate) && optStr(v.candidate.candidate, 2048)) {
      const c = v.candidate;
      return {
        kind: 'candidate',
        candidate: {
          candidate: c.candidate ?? '',
          sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
          sdpMLineIndex: typeof c.sdpMLineIndex === 'number' ? c.sdpMLineIndex : null,
          usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 256) : null,
        },
      };
    }
  }
  if (v.kind === 'media' && bool(v.audio) && bool(v.video)) return { kind: 'media', audio: v.audio, video: v.video };
  return null;
}

function rtc(m: Obj): { t: 'rtc'; callId: string; signal: RtcSignal } | null {
  const s = signal(m.signal);
  return s && id(m.callId) ? { t: 'rtc', callId: m.callId, signal: s } : null;
}

export function parseFromKiosk(m: unknown): FromKiosk | null {
  if (!isObj(m)) return null;
  switch (m.t) {
    case 'presencia': return bool(m.present) ? { t: 'presencia', present: m.present } : null;
    case 'hola': case 'silencio': case 'cancelar_espera': case 'colgar': case 'pagar': case 'salir': return { t: m.t };
    case 'dice': return str(m.text, 500) ? { t: 'dice', text: m.text } : null;
    case 'toca':
      if (!id(m.id) || !(m.value === undefined || (typeof m.value === 'string' && /^\d{1,12}$/.test(m.value)))) return null;
      return m.value === undefined ? { t: 'toca', id: m.id } : { t: 'toca', id: m.id, value: m.value };
    case 'rtc': return rtc(m);
    case 'sin_senal': return id(m.callId) ? { t: 'sin_senal', callId: m.callId } : null;
    case 'equipo': return Array.isArray(m.trouble) && m.trouble.length <= TROUBLES.length ? { t: 'equipo', trouble: TROUBLES.filter((x) => (m.trouble as unknown[]).includes(x)) } : null;
    case 'pago_avance': return id(m.paymentId) ? { t: 'pago_avance', paymentId: m.paymentId } : null;
    case 'pago_cancelar':
      if (!id(m.paymentId)) return null;
      return m.reason === 'lector' ? { t: 'pago_cancelar', paymentId: m.paymentId, reason: 'lector' } : { t: 'pago_cancelar', paymentId: m.paymentId };
    case 'pago_resultado': {
      const o = m.outcome;
      if (!id(m.paymentId) || !isObj(o) || !bool(o.approved)) return null;
      if (!optStr(o.authCode, 24) || !optStr(o.brand, 24) || !optStr(o.declineReason, 120) || !optStr(o.signature, 128)) return null;
      // Solo los últimos 4: si alguien manda el número completo, el mensaje se rechaza.
      if (!(o.last4 === undefined || (typeof o.last4 === 'string' && /^\d{4}$/.test(o.last4)))) return null;
      const outcome: PaymentOutcome = { approved: o.approved };
      if (o.authCode) outcome.authCode = o.authCode;
      if (o.last4) outcome.last4 = o.last4;
      if (o.brand) outcome.brand = o.brand;
      if (o.declineReason) outcome.declineReason = o.declineReason;
      if (o.signature) outcome.signature = o.signature;
      return { t: 'pago_resultado', paymentId: m.paymentId, outcome };
    }
    case 'calificar': return Number.isInteger(m.stars) && (m.stars as number) >= 1 && (m.stars as number) <= 5 ? { t: 'calificar', stars: m.stars as number } : null;
    default: return null;
  }
}

export function parseFromOperator(m: unknown): FromOperator | null {
  if (!isObj(m)) return null;
  switch (m.t) {
    case 'disponible': return bool(m.on) ? { t: 'disponible', on: m.on } : null;
    case 'atender': return id(m.sessionId) ? { t: 'atender', sessionId: m.sessionId } : null;
    case 'colgar': return { t: 'colgar' };
    case 'buscar': return str(m.query, 80, 2) ? { t: 'buscar', query: m.query } : null;
    case 'abrir_cuenta': return id(m.code) ? { t: 'abrir_cuenta', code: m.code } : null;
    case 'cobrar':
      return id(m.code) && Array.isArray(m.invoiceIds) && m.invoiceIds.length > 0 && m.invoiceIds.length <= 24 && m.invoiceIds.every(id)
        ? { t: 'cobrar', code: m.code, invoiceIds: [...new Set(m.invoiceIds as string[])] }
        : null;
    case 'cancelar_cobro': return id(m.paymentId) ? { t: 'cancelar_cobro', paymentId: m.paymentId } : null;
    case 'rtc': return rtc(m);
    default: return null;
  }
}
