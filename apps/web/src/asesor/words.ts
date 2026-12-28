import { CANCELLED_AT_READER, READER_SILENT, formatMoney, greetingFor, localTime, unconfirmed, type CustomerAccount, type KioskInfo, type KioskTrouble, type Payment, type SessionBrief } from '@ventanilla/core';
import type { CallState, CallStats } from '../lib/rtc.ts';

/** Todo lo que la consola dice en palabras. Funciones puras, para poder probarlas. */

/** Los tótems están en Honduras aunque el asesor atienda desde otro lado. */
export const ZONE = 'America/Tegucigalpa';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "L 899.00" sin que la L se quede sola al final de un renglón. */
export const money = (cents: number): string => formatMoney(cents).replace(' ', '\u00a0');

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** "Ramón Mejía" a partir de "Ramón Antonio Mejía Rivera". */
export function shortName(name: string): string {
  const p = name.trim().split(/\s+/);
  return p.length < 3 ? p.join(' ') : `${p[0]} ${p[2]}`;
}

/** "en la oficina de Gracias", pero "en Gracias": el lugar lo escribe el supervisor de las dos formas. */
export function thePlace(place: string): string {
  const article = /^(oficina|agencia|sucursal|tienda|sede|farmacia|pulpería)\b/i.test(place) ? 'la ' : /^(local|centro|mercado|quiosco|parque|banco)\b/i.test(place) ? 'el ' : '';
  return article ? article + place.charAt(0).toLowerCase() + place.slice(1) : place;
}
/** Quién espera. En la app ya se sabe quién es; en un tótem, solo dónde está. */
export const callerLine = (k: KioskInfo): string => (k.app ? `${k.app.name} llama desde la app` : `Alguien espera en ${thePlace(k.place)}`);
/** Lo mismo en la pestaña del navegador, donde cabe poco. */
export const whereOf = (k: KioskInfo): string => k.app?.name ?? k.place;
/** Ese cobro lo paga en su teléfono: no hay lector que encender ni apagar. */
export const onPhone = (p: Payment): boolean => p.kioskId.startsWith('app-');
export const ofPlace = (place: string): string => `de ${thePlace(place)}`.replace(/^de el /, 'del ');

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** 83_000 → "1:23"; más de una hora → "1 h 02 min". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 83_000 → "1 minuto y 23 segundos". */
export function spokenTime(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m === 0) return plural(r, 'segundo', 'segundos');
  if (m >= 10 || r === 0) return plural(m, 'minuto', 'minutos');
  return `${plural(m, 'minuto', 'minutos')} y ${plural(r, 'segundo', 'segundos')}`;
}

/** "2026-12" → "diciembre de 2026" */
export function periodWords(period: string): string {
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1] ?? period} de ${y}`;
}

/** Día calendario en Honduras, como número de días: comparar fechas sin horas. */
function dayNumber(now: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000;
}

/** "2026-12-05" → "venció hace 17 días" */
export function dueWords(dueDate: string, now: number): { text: string; late: boolean } {
  const [y, m, d] = dueDate.split('-').map(Number);
  const days = Date.UTC(y!, m! - 1, d!) / 86_400_000 - dayNumber(now);
  if (days === 0) return { text: 'vence hoy', late: false };
  if (days === 1) return { text: 'vence mañana', late: false };
  if (days > 1) return { text: days <= 14 ? `vence en ${days} días` : `vence el ${d} de ${MONTHS[m! - 1]}`, late: false };
  if (days === -1) return { text: 'venció ayer', late: true };
  if (days >= -45) return { text: `venció hace ${-days} días`, late: true };
  return { text: `venció el ${d} de ${MONTHS[m! - 1]}`, late: true };
}

/** Lo que la persona quiere, dicho como se lo contaría un compañero. */
export function goalWords(goal: string | null): string {
  switch (goal) {
    case 'pagar': return 'Quiere pagar su internet';
    case 'sin_servicio': return 'Dice que no tiene internet';
    case 'saldo': return 'Quiere saber cuánto debe';
    case 'que_me_llamen': return 'Quería que le llamaran por teléfono';
    default: return 'Quiere hablar con una persona';
  }
}

export function hourNow(now: number): number {
  return localTime(now, ZONE).hour;
}

/** La primera frase de la llamada. Corta: se dice mirando a la cámara, no leyendo. */
export function openingLine(o: { now: number; operator: string; company: string; customer?: string | undefined; goal: string | null; resumed: boolean }): string {
  const who = o.customer ? `, ${firstName(o.customer)}` : '';
  if (o.resumed) return `Ya volví${who}, disculpe. Se nos cortó un momento. ¿Me escucha bien?`;
  const ask =
    o.goal === 'pagar' ? '¿Pagamos su internet de una vez?'
    : o.goal === 'sin_servicio' ? 'Ya supe que se quedó sin internet; lo revisamos juntos.'
    : o.goal === 'saldo' ? 'Ya le digo cuánto debe.'
    : '¿En qué le puedo ayudar?';
  return `${greetingFor(hourNow(o.now))}${who}. Soy ${o.operator}, de ${o.company}. ${ask}`;
}

/** Cuando el asesor abre una cuenta distinta de la que traía el cliente. */
export function accountLine(a: CustomerAccount): string {
  const due = a.invoices.filter((i) => i.status === 'pendiente');
  if (!due.length) return `${firstName(a.name)}, su cuenta está al día; no debe nada.`;
  const total = money(due.reduce((n, i) => n + i.amountCents, 0));
  return due.length === 1
    ? `${firstName(a.name)}, tiene una factura pendiente por ${total}. ¿La pagamos de una vez?`
    : `${firstName(a.name)}, tiene ${due.length} facturas pendientes que suman ${total}. ¿Las pagamos de una vez?`;
}

/** Qué decir en cada paso del cobro. */
export function paymentLine(p: Payment, customer: string | undefined, reactivated: boolean): string {
  const name = customer ? `${firstName(customer)}, ` : '';
  if (p.state !== 'aprobado' && p.uncertain) return 'El banco no nos ha confirmado su pago. Por favor no pague otra vez; lo vamos a revisar y le avisamos.';
  if (onPhone(p)) {
    if (p.state === 'esperando_tarjeta') return `${cap(`${name}ya le mandé el cobro a su teléfono`)}, por ${money(p.amountCents)}. Escoja ahí con qué quiere pagar.`;
    if (p.state === 'procesando') return 'Muy bien. Deme un momento, el banco está contestando.';
    if (p.state === 'vencido') return 'Pasó mucho tiempo y el cobro se cerró. No se le cobró nada. ¿Se lo mando otra vez?';
    if (p.state === 'cancelado') return 'El cobro se canceló y no se le cobró nada.';
  }
  if (unconfirmed(p)) return 'Deme un momento, estoy apagando el lector.';
  if (p.byHand && p.state !== 'aprobado') return 'Ya lo revisamos con el banco y no se le cobró nada. ¿Lo intentamos otra vez?';
  if (p.declineReason === READER_SILENT && p.state !== 'aprobado') return 'El lector no encendió. No se le cobró nada; deme un momento y lo intento otra vez.';
  switch (p.state) {
    case 'esperando_tarjeta': return `${cap(`${name}ya le encendí el lector`)} por ${money(p.amountCents)}. Acerque, inserte o deslice su tarjeta.`;
    case 'procesando': return 'Muy bien. Deje la tarjeta ahí un momento, el banco está contestando.';
    case 'aprobado': return `Listo, ya quedó pagado${reactivated ? ' y su internet ya está activo' : ''}. ¿Le ayudo con algo más?`;
    case 'rechazado': return p.declineReason === CANCELLED_AT_READER ? 'Se canceló en el lector y no se le cobró nada. ¿Lo intentamos otra vez?' : 'El banco no aprobó la tarjeta y no se le cobró nada. ¿Probamos otra vez, o con otra tarjeta?';
    case 'vencido': return 'El lector se apagó porque pasó mucho tiempo. No se le cobró nada. ¿Lo intentamos otra vez?';
    case 'cancelado': return 'Apagué el lector. No se le cobró nada.';
  }
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Con otro cobro en pantalla, la duda del anterior se avisa aparte. */
export const doubtNotice = (p: Payment): string => `El cobro de la cuenta ${p.customerCode}, de ${money(p.amountCents)}, quedó sin confirmar. No lo cobre otra vez: está en Pendientes.`;

/** Un cobro sin confirmar, en Pendientes. Haya habido tarjeta o no, ese lector puede seguir encendido. */
export const UNCONFIRMED = 'El lector no confirmó cómo terminó este cobro. Compruebe primero que esté apagado y después búsquelo en el reporte del banco: mientras tanto esa factura no se puede cobrar.';
export const NOT_CHARGED = '¿Ya comprobó que el lector de ese tótem está apagado y que el banco no lo cobró? La factura se podrá cobrar otra vez.';

/** "Sin cámara ni lector": lo que ese tótem no puede hacer ahora mismo. */
export function troubleWords(t: readonly KioskTrouble[]): string {
  const names = t.map((x) => ({ camara: 'cámara', microfono: 'micrófono', lector: 'lector de tarjetas' })[x]);
  return names.length ? `Sin ${names.length > 1 ? `${names.slice(0, -1).join(', ')} ni ` : ''}${names.at(-1)}` : '';
}

export type Quality = { tone: 'bien' | 'regular' | 'mal' | 'esperando'; text: string; hint?: string };

/** La señal en palabras y con un consejo, no en milisegundos. */
export function qualityWords(state: CallState, s: CallStats | null, videoOn: boolean): Quality {
  if (state === 'conectando') return { tone: 'esperando', text: 'Conectando con el cliente' };
  if (state === 'perdida') return { tone: 'mal', text: 'Se perdió la señal', hint: 'Estamos intentando volver. No cuelgue todavía.' };
  if (state === 'inestable') return { tone: 'mal', text: 'La señal va y viene', hint: 'Hable despacio y confirme lo importante.' };
  if (!s) return { tone: 'esperando', text: 'Midiendo la señal' };
  const rtt = s.rttMs ?? 0;
  if (s.lossPct >= 10 || rtt >= 700) return { tone: 'mal', text: 'Señal débil', hint: 'Hable despacio y confirme lo importante.' };
  if (s.lossPct >= 4 || rtt >= 350) return { tone: 'regular', text: 'Señal regular', hint: 'Haga pausas cortas: el sonido llega con retraso.' };
  if (videoOn && s.fps > 0 && s.fps < 12) return { tone: 'regular', text: 'Señal regular', hint: 'La imagen va a saltos, pero la voz llega bien.' };
  return { tone: 'bien', text: 'Buena señal' };
}

/**
 * Si la conexión se cortó a medio cobro y al volver el hub ya no lo reporta activo,
 * la cuenta dice cómo terminó.
 */
export function settleFromAccount(p: Payment, a: CustomerAccount | null): Payment | null {
  if (!a || a.code !== p.customerCode) return null;
  const mine = a.invoices.filter((i) => p.invoiceIds.includes(i.id));
  if (mine.length !== p.invoiceIds.length) return null;
  if (mine.every((i) => i.status === 'pagada')) return { ...p, state: 'aprobado' };
  if (p.simulated) return { ...p, state: 'cancelado' };
  // Con un lector de verdad, una factura pendiente no prueba que no se cobró.
  return p.state === 'procesando' ? { ...p, state: 'vencido', uncertain: true } : null;
}

export interface Outcome {
  who: string | null;
  code: string | null;
  place: string;
  kiosk: string;
  ms: number;
  payments: Payment[];
  reactivated: boolean;
  /** Llamó desde la app, no desde un tótem. */
  app: boolean;
  /** La llamada terminó sin saber si el banco cobró: hay que revisar la cuenta. */
  inFlight: Payment | null;
}

export function summaryText(o: Outcome, operator: string, now: number): string {
  const when = new Intl.DateTimeFormat('es-HN', { timeZone: ZONE, dateStyle: 'long', timeStyle: 'short' }).format(now);
  const lines = [
    `Atención por videollamada, ${when}`,
    o.app ? 'Llamó desde la app' : `Tótem: ${o.place} (${o.kiosk})`,
    `Cliente: ${o.who ? `${o.who}, código ${o.code}` : 'sin identificar'}`,
    `Atendió: ${operator}`,
    `Duración: ${spokenTime(o.ms)}`,
  ];
  for (const p of o.payments) {
    lines.push(`Pago ${p.simulated ? 'simulado ' : ''}aprobado: ${formatMoney(p.amountCents)}${p.authCode ? `, autorización ${p.authCode}` : ''}${p.brand ? `, ${p.brand}` : ''}${p.last4 ? ` terminada en ${p.last4}` : ''}`);
  }
  if (o.inFlight) lines.push(`Cobro ${o.inFlight.simulated ? 'simulado ' : ''}sin confirmar: ${formatMoney(o.inFlight.amountCents)}, cuenta ${o.inFlight.customerCode}`);
  else if (o.payments.length === 0) lines.push('Sin cobros');
  if (o.reactivated) lines.push('Servicio reactivado');
  return lines.join('\n');
}

/** Lo que la persona ya le dijo a Lucía, sin lo que Lucía contestó. */
export function customerQuotes(b: SessionBrief, max: number): string[] {
  return b.transcript.filter((l) => l.who === 'cliente').map((l) => l.text.trim()).filter(Boolean).slice(-max);
}

export const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');

/** «10:42 a. m.» no se parte entre dos renglones. */
export const unbroken = (hour: string): string => hour.replace(/\s([ap])\.\s?m\./, '\u00a0$1.\u00a0m.');
