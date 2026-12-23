import { DEMO_CUSTOMERS, formatMoney, isOpen, DEMO_COMPANY, toPublic, type PaymentState, type ToKiosk, type ToOperator } from '@ventanilla/core';
import type { DemoClock, Frame } from '../lib/local-hub.ts';

/**
 * Guion para quien presenta: escucha lo que se dicen el hub y las pantallas y va
 * señalando el siguiente paso. Solo mira; nunca manda nada.
 */
export type Mode = 'dia' | 'noche';

export interface Step {
  id: string;
  /** En qué pantalla se hace. */
  where: 'totem' | 'asesor';
  title: string;
  hint: string;
  /** `true` lo da por hecho, `false` lo deshace, `null` no opina. */
  check(k: ToKiosk | null, o: ToOperator | null): boolean | null;
  /** Hecho este, los anteriores ya no hacen falta. */
  skips?: true;
}

export interface Reader {
  state: PaymentState;
  amountCents: number;
}

export interface Track {
  mode: Mode;
  done: ReadonlySet<string>;
  /** Algo se salió del guion y conviene saberlo. */
  notice: string | null;
  /** Lo que muestra el lector dibujado en el mueble. */
  reader: Reader | null;
}

const owed = (code: string): string => {
  const c = DEMO_CUSTOMERS.find((x) => x.code === code);
  return c ? formatMoney(toPublic(c).pendingCents) : '';
};

const charged = (k: ToKiosk | null, s: PaymentState): boolean | null => (k?.t === 'cobro' ? k.payment.state === s : null);
const chargeOn = (k: ToKiosk | null): boolean | null => {
  if (k?.t !== 'cobro') return null;
  return k.payment.state === 'esperando_tarjeta' || k.payment.state === 'procesando' || k.payment.state === 'aprobado';
};

const ON: Step = {
  id: 'prende', where: 'totem', title: 'Encienda el tótem', hint: 'El navegador le pedirá permiso para la cámara y el micrófono.',
  check: (k) => (k?.t === 'bienvenida' ? true : null),
};
/** Lo que sigue hecho aunque el cliente se vaya. */
const READY = new Set(['prende', 'disponible']);

export const SCRIPT: Record<Mode, Step[]> = {
  dia: [
    ON,
    {
      id: 'disponible', where: 'asesor', title: 'Entre a la consola y póngase disponible', hint: 'Escriba un nombre y revise su cámara. Así el tótem ofrece hablar con una persona.',
      check: (k, o) => (o?.t === 'disponibilidad' || k?.t === 'disponibilidad' ? ((o ?? k) as { availability: { online: number } }).availability.online > 0 : o?.t === 'bienvenida' ? o.available : null),
    },
    {
      id: 'llega', where: 'totem', title: 'Párese frente a la cámara, o toque el tótem', hint: 'Lucía nota que llegó alguien y saluda.',
      check: (k) => (k?.t === 'avatar' ? true : null),
    },
    {
      id: 'pide', where: 'totem', title: 'Pida hablar con una persona', hint: 'Dígalo en voz alta o toque el botón.', skips: true,
      check: (k, o) => ((k?.t === 'avatar' && k.waiting) || (o?.t === 'fila' && o.queue.length > 0) ? true : null),
    },
    {
      id: 'contesta', where: 'asesor', title: 'Conteste la llamada', hint: 'Usted aparece de tamaño natural en el tótem.', skips: true,
      check: (k) => (k?.t === 'llamada' ? true : null),
    },
    {
      id: 'busca', where: 'asesor', title: 'Busque el código 1002 y abra la cuenta', hint: `Ramón está suspendido y debe ${owed('1002')}.`, skips: true,
      check: (_k, o) => ((o?.t === 'cuenta' || o?.t === 'llamada') && o.account ? true : null),
    },
    {
      id: 'enciende', where: 'asesor', title: 'Encienda el lector de tarjetas', hint: 'El monto sale de la factura; nadie lo escribe.', skips: true,
      check: (k) => chargeOn(k),
    },
    {
      id: 'paga', where: 'totem', title: 'Toque la tarjeta de prueba', hint: 'Al aprobarse, el servicio se reactiva solo.', skips: true,
      check: (k) => charged(k, 'aprobado'),
    },
    {
      id: 'cuelga', where: 'asesor', title: 'Despídase y cuelgue', hint: 'El tótem queda libre para la siguiente persona.', skips: true,
      check: (k) => (k?.t === 'llamada_fin' && k.reason !== 'se_corto' ? true : null),
    },
  ],
  noche: [
    ON,
    {
      id: 'llega', where: 'totem', title: 'Párese frente a la cámara, o toque el tótem', hint: 'Deje la consola sin usar: hoy atiende Lucía sola.',
      check: (k) => (k?.t === 'avatar' ? true : null),
    },
    {
      id: 'pide', where: 'totem', title: 'Diga «no tengo internet»', hint: 'También puede tocar el botón.', skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.view.kind === 'teclado' && k.say.view.what === 'codigo' ? true : null),
    },
    {
      id: 'codigo', where: 'totem', title: 'Diga o marque el código 2045', hint: `Marta debe dos meses: ${owed('2045')}.`, skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.view.kind === 'cuenta' ? true : null),
    },
    {
      id: 'enciende', where: 'totem', title: 'Toque el botón de pagar', hint: `Lucía enciende el lector por el monto exacto; con Marta, ${owed('2045')}.`, skips: true,
      check: (k) => chargeOn(k),
    },
    {
      id: 'paga', where: 'totem', title: 'Toque la tarjeta de prueba', hint: 'El servicio se reactiva solo.', skips: true,
      check: (k) => charged(k, 'aprobado'),
    },
    {
      id: 'despide', where: 'totem', title: 'Muestre el recibo y toque «Eso es todo»', hint: 'El código QR abre el recibo en un teléfono.', skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.gesture === 'wave' && k.say.choices.length === 0 ? true : null),
    },
  ],
};

export const start = (mode: Mode): Track => ({ mode, done: new Set(), notice: null, reader: null });

const NOTICE: Partial<Record<PaymentState, string>> = {
  rechazado: 'La tarjeta fue rechazada y no se cobró nada. Vuelva a encender el lector.',
  vencido: 'El lector se apagó solo después de dos minutos. Vuelva a encenderlo.',
  cancelado: 'El cobro se canceló y no se cobró nada. Vuelva a encender el lector.',
};

export function follow(t: Track, f: Frame): Track {
  if (f.f !== 'baja') return t;
  const k = f.to.startsWith('totem:') ? (f.msg as ToKiosk) : null;
  const o = k ? null : (f.msg as ToOperator);
  const steps = SCRIPT[t.mode];

  // El cliente se fue a media visita: el guion espera al siguiente.
  if (k?.t === 'sesion_fin') {
    if (current(t) === null) return { ...t, reader: null, notice: null };
    return { ...t, done: new Set([...t.done].filter((id) => READY.has(id))), reader: null, notice: [...t.done].some((id) => !READY.has(id)) ? 'La visita terminó antes de tiempo. Puede empezar otra.' : null };
  }

  const done = new Set(t.done);
  steps.forEach((s, i) => {
    const r = s.check(k, o);
    if (r === false) done.delete(s.id);
    if (r === true) {
      if (s.skips) for (const p of steps.slice(0, i)) done.add(p.id);
      done.add(s.id);
    }
  });
  let { notice, reader } = t;
  if (k?.t === 'cobro') {
    reader = { state: k.payment.state, amountCents: k.payment.amountCents };
    notice = NOTICE[k.payment.state] ?? null;
  } else if (k?.t === 'llamada_fin' && k.reason === 'se_corto') {
    notice = 'La llamada se cortó; el cliente conserva su lugar en la fila.';
    done.delete('contesta');
  } else if (k?.t === 'llamada') {
    notice = null;
  }
  return { ...t, done, notice, reader };
}

/** El siguiente paso, o `null` si el guion ya terminó. */
export function current(t: Track): number | null {
  const i = SCRIPT[t.mode].findIndex((s) => !t.done.has(s.id));
  return i < 0 ? null : i;
}

/** Quien presenta puede saltarse o repetir pasos a mano. */
export function jump(t: Track, index: number): Track {
  return { ...t, notice: null, done: new Set(SCRIPT[t.mode].slice(0, index).map((s) => s.id)) };
}

export const modeOf = (clock: DemoClock): Mode => (clock === 'real' ? (isOpen(DEMO_COMPANY.schedule, Date.now()) ? 'dia' : 'noche') : clock);

const NOTE: Record<string, string> = {
  '1002': 'suspendido, un mes pendiente',
  '2045': 'suspendida, dos meses pendientes',
  '3310': 'al día, sirve para reportar una falla',
  '4127': 'activa, una factura pendiente',
};
export const SAMPLES = DEMO_CUSTOMERS.map((c) => {
  const p = toPublic(c);
  return { code: c.code, name: p.displayName, owed: p.pendingCents, note: NOTE[c.code] ?? '' };
});
