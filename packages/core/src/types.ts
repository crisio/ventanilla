/** Dominio de Ventanilla. El dinero siempre va en centavos enteros. */

export type ServiceStatus = 'activo' | 'suspendido';

export interface Invoice {
  id: string;
  /** "2026-12" */
  period: string;
  amountCents: number;
  /** "2026-12-05" */
  dueDate: string;
  status: 'pendiente' | 'pagada';
}

export interface CustomerAccount {
  code: string;
  name: string;
  /** Ya viene enmascarado del almacén: "•••• 4821". */
  phoneMasked: string;
  town: string;
  plan: string;
  status: ServiceStatus;
  invoices: Invoice[];
}

/** Lo que ve cualquiera parado frente al tótem: sin apellidos completos ni teléfono. */
export interface PublicAccount {
  code: string;
  firstName: string;
  displayName: string;
  plan: string;
  status: ServiceStatus;
  pendingCents: number;
  pending: Invoice[];
}

export interface CustomerHit {
  code: string;
  name: string;
  town: string;
  status: ServiceStatus;
  pendingCents: number;
}

export type PaymentState =
  /** El pinpad está encendido esperando la tarjeta. */
  | 'esperando_tarjeta'
  /** Ya hay tarjeta: desde aquí no se puede cancelar. */
  | 'procesando'
  | 'aprobado'
  | 'rechazado'
  | 'cancelado'
  | 'vencido';

export interface Payment {
  id: string;
  sessionId: string;
  kioskId: string;
  customerCode: string;
  invoiceIds: string[];
  amountCents: number;
  currency: 'HNL';
  state: PaymentState;
  /** Quién lo pidió: id del asesor, "avatar", o "app" si fue el cliente desde su teléfono. */
  requestedBy: string;
  createdAt: number;
  expiresAt: number;
  /** Va firmado por el puente del pinpad; impide reusar un resultado viejo. */
  nonce: string;
  /** true mientras no haya un pinpad real conectado. */
  simulated: boolean;
  authCode?: string;
  last4?: string;
  brand?: string;
  declineReason?: string;
  decidedAt?: number;
  /** El lector avisó que había una tarjeta. */
  carded?: boolean;
  /**
   * Terminó con la tarjeta puesta, con el tótem sin conexión o sin que el lector confirmara que
   * se apagó: nadie sabe si el banco cobró. Mientras siga así, esas facturas no se pueden volver a cobrar.
   */
  uncertain?: boolean;
  /**
   * Algo no cuadra (aprobado tarde, factura ya pagada, resultado incierto): lo revisa una
   * persona. `false` = ya se sabe qué pasó y no se vuelve a dudar.
   */
  needsReview?: boolean;
  /** Una persona dijo que no se cobró; el lector todavía puede decir otra cosa. */
  byHand?: true;
  /** Tras aprobarse: si el servicio quedó activo. Sin dato si la base no alcanzó a contestar. */
  serviceActive?: boolean;
  /** Nombre corto para el recibo: "Ramón M.". */
  customerName?: string;
  receiptKey?: string;
}

/** Lo que el tótem puede saber de un cobro. */
export type KioskPayment = Omit<Payment, 'requestedBy' | 'sessionId'>;

/** Motivo de un "no" firmado por el puente cuando la terminal asegura que no llegó a cobrar. */
export const CANCELLED_AT_READER = 'Se canceló en el lector';
/** Motivo cuando el lector ni encendió, según el tótem. Tampoco es un rechazo del banco. */
export const READER_SILENT = 'El lector de tarjetas no respondió';

/** Lo que le falta a un tótem para atender completo. Lo ve el asesor antes de contestar. */
export type KioskTrouble = 'camara' | 'microfono' | 'lector';

export interface PaymentOutcome {
  approved: boolean;
  authCode?: string;
  last4?: string;
  brand?: string;
  declineReason?: string;
  /** HMAC del puente local del pinpad. Obligatoria con pinpad real. */
  signature?: string;
}

export interface KioskInfo {
  id: string;
  name: string;
  place: string;
  /**
   * No es un tótem de oficina: es el teléfono de un cliente con la app. Ya comprobó de quién es,
   * así que Lucía le habla de esa cuenta y de ninguna otra. `name` es el nombre corto: "Ramón M.".
   */
  app?: { code: string; name: string };
}

export interface OperatorInfo {
  id: string;
  name: string;
  /** "Asesor", "Supervisora"… lo que ve el cliente bajo el nombre. */
  title: string;
}

export interface Availability {
  /** Dentro del horario de atención. */
  open: boolean;
  /** Asesores conectados y libres en este momento. */
  free: number;
  /** Asesores conectados, libres u ocupados. */
  online: number;
  waiting: number;
  /** "mañana a las 8 de la mañana". Solo si está cerrado. */
  nextOpening?: string;
}

export interface CompanyConfig {
  name: string;
  assistantName: string;
  schedule: Schedule;
  /** Datos que el asistente puede contar: requisitos, planes, coberturas. */
  knowledge: string;
}

export interface Schedule {
  timeZone: string;
  /** Índice 0 = domingo. `null` = cerrado. Minutos desde medianoche. */
  days: ({ open: number; close: number } | null)[];
}

export type SessionMode = 'avatar' | 'espera' | 'llamada';

export interface TranscriptLine {
  who: 'cliente' | 'avatar';
  text: string;
  at: number;
}

/** Lo que el asesor recibe para que el cliente no tenga que repetir su historia. */
export interface SessionBrief {
  sessionId: string;
  kiosk: KioskInfo;
  startedAt: number;
  waitingSince?: number;
  mode: SessionMode;
  goal: string | null;
  customerCode?: string;
  transcript: TranscriptLine[];
}

export interface KioskStatus extends KioskInfo {
  online: boolean;
  /** Hay alguien frente al tótem. */
  present: boolean;
  session: SessionMode | null;
  operatorName?: string;
  trouble?: KioskTrouble[];
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}
