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
  /** Hay alguien en videollamada: los hilos de la pared se encienden. */
  call: boolean;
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
  id: 'prende', where: 'totem', title: 'Encienda el tótem', hint: 'Se pedirá permiso de cámara y micrófono.',
  check: (k) => (k?.t === 'bienvenida' ? true : null),
};
/** Lo que sigue hecho aunque el cliente se vaya. */
const READY = new Set(['prende', 'disponible']);

export const SCRIPT: Record<Mode, Step[]> = {
  dia: [
    ON,
    {
      id: 'disponible', where: 'asesor', title: 'Entre y póngase disponible', hint: 'Escriba un nombre y revise su cámara.',
      check: (k, o) => (o?.t === 'disponibilidad' || k?.t === 'disponibilidad' ? ((o ?? k) as { availability: { online: number } }).availability.online > 0 : o?.t === 'bienvenida' ? o.available : null),
    },
    {
      id: 'llega', where: 'totem', title: 'Párese frente al tótem, o tóquelo', hint: 'Lucía nota que llegó alguien y saluda.',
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
      id: 'busca', where: 'asesor', title: 'Busque el 1002 y abra la cuenta', hint: `Ramón está suspendido y debe ${owed('1002')}.`, skips: true,
      check: (_k, o) => ((o?.t === 'cuenta' || o?.t === 'llamada') && o.account ? true : null),
    },
    {
      id: 'enciende', where: 'asesor', title: 'Encienda el lector de tarjetas', hint: 'El monto sale de la factura; nadie lo escribe.', skips: true,
      check: (k) => chargeOn(k),
    },
    {
      id: 'paga', where: 'totem', title: 'Toque la tarjeta amarilla', hint: 'Es simulada. Al aprobarse, vuelve el internet.', skips: true,
      check: (k) => charged(k, 'aprobado'),
    },
    {
      id: 'cuelga', where: 'asesor', title: 'Despídase y cuelgue', hint: 'El tótem queda libre para quien sigue.', skips: true,
      check: (k) => (k?.t === 'llamada_fin' && k.reason !== 'se_corto' ? true : null),
    },
  ],
  noche: [
    ON,
    {
      id: 'llega', where: 'totem', title: 'Párese frente al tótem, o tóquelo', hint: 'Deje la consola así: hoy atiende Lucía sola.',
      check: (k) => (k?.t === 'avatar' ? true : null),
    },
    {
      id: 'pide', where: 'totem', title: 'Diga «no tengo internet»', hint: 'También puede tocar ese botón en la pantalla.', skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.view.kind === 'teclado' && k.say.view.what === 'codigo' ? true : null),
    },
    {
      id: 'codigo', where: 'totem', title: 'Diga o marque el código 2045', hint: `Marta debe dos meses: ${owed('2045')}.`, skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.view.kind === 'cuenta' ? true : null),
    },
    {
      id: 'enciende', where: 'totem', title: 'Toque el botón de pagar', hint: 'Lucía enciende el lector por el monto exacto.', skips: true,
      check: (k) => chargeOn(k),
    },
    {
      id: 'paga', where: 'totem', title: 'Toque la tarjeta amarilla', hint: 'Es simulada. Al aprobarse, vuelve el internet.', skips: true,
      check: (k) => charged(k, 'aprobado'),
    },
    {
      id: 'despide', where: 'totem', title: 'Muestre el recibo y despídase', hint: 'Enseñe el código QR y toque «Eso es todo».', skips: true,
      check: (k) => (k?.t === 'avatar' && k.say.gesture === 'wave' && k.say.choices.length === 0 ? true : null),
    },
  ],
};

export const start = (mode: Mode): Track => ({ mode, done: new Set(), notice: null, reader: null, call: false });

/** De día el lector lo enciende el asesor; de noche, el propio cliente en el tótem. */
const NOTICE: Record<Mode, Partial<Record<PaymentState, string>>> = {
  dia: {
    rechazado: 'La tarjeta fue rechazada. Vuelva a encender el lector.',
    vencido: 'El lector se apagó a los dos minutos. Enciéndalo otra vez.',
    cancelado: 'El cobro se canceló. Vuelva a encender el lector.',
  },
  noche: {
    rechazado: 'La tarjeta fue rechazada. Toque «Intentar de nuevo».',
    vencido: 'El lector se apagó a los dos minutos. Pague otra vez.',
    cancelado: 'El cobro se canceló. Vuelva a tocar el botón de pagar.',
  },
};

export function follow(t: Track, f: Frame): Track {
  if (f.f !== 'baja') return t;
  const k = f.to.startsWith('totem:') ? (f.msg as ToKiosk) : null;
  const o = k ? null : (f.msg as ToOperator);
  const steps = SCRIPT[t.mode];

  // El cliente se fue a media visita: el guion espera al siguiente.
  if (k?.t === 'sesion_fin') {
    if (current(t) === null) return { ...t, reader: null, notice: null, call: false };
    return { ...t, done: new Set([...t.done].filter((id) => READY.has(id))), reader: null, call: false, notice: [...t.done].some((id) => !READY.has(id)) ? 'La visita terminó antes de tiempo. Puede empezar otra.' : null };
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
  let { notice, reader, call } = t;
  if (k?.t === 'llamada') call = true;
  if (k?.t === 'llamada_fin') call = false;
  if (k?.t === 'cobro') {
    reader = { state: k.payment.state, amountCents: k.payment.amountCents };
    notice = NOTICE[t.mode][k.payment.state] ?? null;
  } else if (k?.t === 'llamada_fin' && k.reason === 'se_corto') {
    notice = 'Se cortó la llamada. El cliente sigue primero en la fila.';
    done.delete('contesta');
  } else if (k?.t === 'llamada') {
    notice = null;
  }
  return { ...t, done, notice, reader, call };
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
  '1002': 'Para la visita de día.',
  '2045': 'Para la visita de noche.',
  '3310': 'Sirve para reportar una falla.',
  '4127': 'Debe un mes, pero tiene internet.',
};
export const SAMPLES = DEMO_CUSTOMERS.map((c) => {
  const p = toPublic(c);
  return { code: c.code, name: p.displayName, plan: p.plan, active: p.status === 'activo', owed: p.pendingCents, note: NOTE[c.code] ?? '' };
});
