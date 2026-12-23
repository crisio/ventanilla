import type { Availability, CompanyConfig, Payment, PublicAccount } from './types.ts';
import { formatMoney, speakMoney, spellDigits, toWords } from './numbers.ts';
import { greetingFor } from './schedule.ts';
import type { Understanding } from './understand.ts';

/** Avatar de guardia: una máquina de estados pura. Entra un evento, sale qué decir y qué hacer. */

export type AssistantStep =
  | 'inicio' | 'pedir_codigo' | 'buscando' | 'ofrecer_pago' | 'cobrando' | 'confirmar_falla'
  | 'pedir_telefono' | 'ofrecer_llamada' | 'algo_mas' | 'despedida';

export type Goal = 'pagar' | 'sin_servicio' | 'saldo' | 'que_me_llamen';

export interface AssistantState {
  step: AssistantStep;
  goal: Goal | null;
  account: PublicAccount | null;
  lookups: number;
  misses: number;
  last: Say | null;
}

export type Mood = 'neutral' | 'warm' | 'attentive' | 'thinking' | 'concerned' | 'joy';
export type Gesture = 'wave' | 'nod' | 'present' | 'thanks';

export interface Choice {
  id: string;
  label: string;
  kind: 'primary' | 'secondary' | 'person';
}

/** Lo que acompaña a la voz en la pantalla. */
export type View =
  | { kind: 'ninguna' }
  | { kind: 'teclado'; what: 'codigo' | 'telefono'; length: number }
  | { kind: 'cuenta'; account: PublicAccount }
  | { kind: 'recibo'; paymentId: string };

export interface Say {
  /** Subtítulo en pantalla. */
  text: string;
  /** Cómo se pronuncia (montos y códigos en palabras). */
  speech: string;
  mood: Mood;
  gesture?: Gesture;
  choices: Choice[];
  view: View;
  /** Nombra al cliente o repite un número suyo: el audio no se guarda en ninguna caché. */
  personal?: boolean;
}

export type Effect =
  | { type: 'buscar'; code: string }
  | { type: 'cobrar'; invoiceIds: string[] }
  | { type: 'detener_cobro' }
  | { type: 'pedir_persona' }
  | { type: 'reportar_falla' }
  | { type: 'pedir_llamada'; phone: string }
  | { type: 'terminar' };

export type AssistantEvent =
  | { type: 'llega' }
  | { type: 'dice'; heard: Understanding }
  | { type: 'toca'; id: string; value?: string }
  | { type: 'cuenta'; account: PublicAccount | null }
  | { type: 'pago'; payment: Payment }
  /** `lector`: no encendió. `por_confirmar`: hay un cobro anterior que el banco no ha aclarado. */
  | { type: 'pago_no_disponible'; why: 'lector' | 'por_confirmar' }
  /** Demasiadas cuentas consultadas en este tótem en la última hora. */
  | { type: 'busqueda_bloqueada' }
  | { type: 'vuelve_de_llamada'; lost: boolean }
  | { type: 'espera_larga' }
  | { type: 'silencio' }
  /** La base no contestó al buscar la cuenta. */
  | { type: 'busqueda_fallo' };

export interface Ctx {
  company: CompanyConfig;
  availability: Availability;
  /** Hora local decimal. */
  hour: number;
  /** Ya está en la fila esperando a una persona. */
  waiting: boolean;
}

export interface Step {
  state: AssistantState;
  say: Say | null;
  effects: Effect[];
}

export const MAX_LOOKUPS = 6;
export const CODE_LENGTH = 4;
export const PHONE_LENGTH = 8;

export function newAssistant(): AssistantState {
  return { step: 'inicio', goal: null, account: null, lookups: 0, misses: 0, last: null };
}

const PAY: Choice = { id: 'pagar', label: 'Pagar mi internet', kind: 'primary' };
const OUTAGE: Choice = { id: 'sin_servicio', label: 'No tengo internet', kind: 'secondary' };
const PERSON: Choice = { id: 'persona', label: 'Hablar con una persona', kind: 'person' };
const CALLBACK: Choice = { id: 'que_me_llamen', label: 'Que me llamen', kind: 'secondary' };
const DONE: Choice = { id: 'adios', label: 'Eso es todo', kind: 'secondary' };
const YES = (label: string): Choice => ({ id: 'si', label, kind: 'primary' });
const NO = (label: string): Choice => ({ id: 'no', label, kind: 'secondary' });
const NONE: View = { kind: 'ninguna' };

type SayInput = Omit<Partial<Say>, 'text'> & { text: string };

export function advance(prev: AssistantState, ev: AssistantEvent, ctx: Ctx): Step {
  const s: AssistantState = { ...prev };
  const effects: Effect[] = [];
  const human = ctx.availability.free > 0 || ctx.availability.online > 0;
  /** Si hay asesores conectados, la opción de persona está en todas las pantallas. */
  const help = ctx.waiting ? [] : human ? [PERSON] : [CALLBACK];

  const done = (i: SayInput | null): Step => {
    if (!i) return { state: s, say: null, effects };
    const say: Say = { text: i.text, speech: i.speech ?? i.text, mood: i.mood ?? 'neutral', choices: i.choices ?? [], view: i.view ?? NONE };
    if (i.gesture) say.gesture = i.gesture;
    if (i.personal || (s.account && i.text.includes(s.account.firstName))) say.personal = true;
    s.last = say;
    return { state: s, say, effects };
  };

  const askCode = (lead = ''): Step => {
    s.step = 'pedir_codigo';
    return done({
      text: `${lead}Dígame su código de cliente, o márquelo aquí. Son ${toWords(CODE_LENGTH)} números y viene arriba en su recibo.`,
      mood: 'attentive',
      view: { kind: 'teclado', what: 'codigo', length: CODE_LENGTH },
      choices: help,
    });
  };

  const askPhone = (lead = ''): Step => {
    s.step = 'pedir_telefono';
    return done({
      text: `${lead}¿A qué número le llamamos?`,
      mood: 'attentive',
      view: { kind: 'teclado', what: 'telefono', length: PHONE_LENGTH },
      choices: [NO('Mejor no')],
    });
  };

  const lookup = (code: string): Step => {
    if (s.lookups >= MAX_LOOKUPS) {
      s.step = 'algo_mas';
      return done({
        text: human ? 'No logro encontrar su cuenta. Mejor lo comunico con un asesor.' : 'No logro encontrar su cuenta. Si quiere, le pido a un asesor que le llame.',
        mood: 'concerned',
        choices: human ? [PERSON, DONE] : [CALLBACK, DONE],
      });
    }
    s.lookups++;
    s.step = 'buscando';
    effects.push({ type: 'buscar', code });
    return done({ text: 'Un momento, busco su cuenta.', speech: `${spellDigits(code)}. Un momento, busco su cuenta.`, mood: 'thinking', personal: true });
  };

  const charge = (): Step => {
    const a = s.account;
    if (!a || a.pending.length === 0) return askCode();
    s.step = 'cobrando';
    effects.push({ type: 'cobrar', invoiceIds: a.pending.map((i) => i.id) });
    return done({
      text: `Listo, ya encendí el lector por ${formatMoney(a.pendingCents)}. Acerque, inserte o deslice su tarjeta.`,
      speech: `Listo, ya encendí el lector por ${speakMoney(a.pendingCents)}. Acerque, inserte o deslice su tarjeta.`,
      mood: 'warm',
      gesture: 'present',
      view: { kind: 'cuenta', account: a },
    });
  };

  const presentAccount = (a: PublicAccount): Step => {
    const cut = a.status === 'suspendido';
    if (a.pendingCents > 0) {
      s.step = 'ofrecer_pago';
      const n = a.pending.length;
      const what = n === 1 ? 'una factura pendiente' : `${toWords(n)} facturas pendientes`;
      const line = (m: string) =>
        cut
          ? `${a.firstName}, ya lo encontré. Su internet está suspendido porque tiene ${what} por ${m}. Si paga ahora, se lo reactivo de inmediato. ¿Lo pagamos?`
          : `${a.firstName}, ya lo encontré. Tiene ${what} por ${m} y su internet sigue activo. ¿Quiere pagar de una vez?`;
      return done({
        text: line(formatMoney(a.pendingCents)),
        speech: line(speakMoney(a.pendingCents)),
        mood: cut ? 'concerned' : 'warm',
        view: { kind: 'cuenta', account: a },
        choices: [YES(`Pagar ${formatMoney(a.pendingCents)}`), NO('Ahora no'), ...help],
      });
    }
    if (s.goal === 'sin_servicio') {
      s.step = 'confirmar_falla';
      return done({
        text: `${a.firstName}, su cuenta está al día, así que esto es una falla de nosotros. ¿Le reporto la avería para que un técnico la revise?`,
        mood: 'concerned',
        view: { kind: 'cuenta', account: a },
        choices: [YES('Sí, reportar la falla'), NO('No'), ...help],
      });
    }
    s.step = 'algo_mas';
    return done({
      text: `${a.firstName}, está al día. No debe nada y su internet está activo. ¿Le ayudo con algo más?`,
      mood: 'joy',
      view: { kind: 'cuenta', account: a },
      choices: [OUTAGE, ...help, DONE],
    });
  };

  const person = (): Step => {
    if (human) {
      effects.push({ type: 'pedir_persona' });
      return done({
        text: ctx.availability.free > 0 ? 'Con gusto. Ya lo comunico con un asesor.' : 'Con gusto. Todos están atendiendo; usted es el siguiente. Quédese conmigo mientras tanto.',
        mood: 'warm',
        gesture: 'nod',
        ...(s.step === 'inicio' ? {} : { view: s.last?.view ?? NONE }),
      });
    }
    s.step = 'ofrecer_llamada';
    const when = ctx.availability.nextOpening;
    return done({
      text: ctx.availability.open || !when
        ? 'En este momento no tengo a ningún asesor conectado. Puedo atenderle yo, o pedir que le llamen. ¿Qué prefiere?'
        : `A esta hora ya no hay asesores; vuelven ${when}. Puedo atenderle yo ahora, o pedir que le llamen. ¿Qué prefiere?`,
      mood: 'concerned',
      choices: [PAY, OUTAGE, CALLBACK],
    });
  };

  const startGoal = (g: Goal, digits?: string): Step => {
    s.goal = g;
    if (g === 'que_me_llamen') return askPhone('Claro. ');
    if (s.account) return g === 'pagar' && s.account.pendingCents > 0 && s.step === 'ofrecer_pago' ? charge() : presentAccount(s.account);
    if (digits && digits.length === CODE_LENGTH) return lookup(digits);
    return askCode(g === 'sin_servicio' ? 'Lamento que esté sin internet; lo revisamos ahora mismo. ' : 'Con mucho gusto. ');
  };

  const bye = (): Step => {
    s.step = 'despedida';
    effects.push({ type: 'terminar' });
    return done({ text: 'Gracias por venir. ¡Que le vaya muy bien!', mood: 'joy', gesture: 'wave' });
  };

  /** Con dinero en duda no se ofrece pagar otra vez: se ofrece una persona. */
  const unsure = (): Step => {
    s.step = 'algo_mas';
    return done({
      text: `El banco todavía no confirma ese cobro. Por favor no vuelva a pagar: lo vamos a revisar para que no se le cobre dos veces. ${human ? '¿Lo comunico con un asesor?' : '¿Le pido a un asesor que le llame?'}`,
      mood: 'concerned',
      choices: [...help, DONE],
    });
  };

  const menu = (lead: string, mood: Mood = 'warm', personal = false): Step => {
    s.step = 'algo_mas';
    return done({ text: lead, mood, personal, choices: [...(s.account && s.account.pendingCents === 0 ? [] : [PAY]), OUTAGE, ...help, DONE] });
  };

  switch (ev.type) {
    case 'llega':
      return done({
        text: `${greetingFor(ctx.hour)}. Soy ${ctx.company.assistantName}, la asistente virtual de ${ctx.company.name}. ¿En qué le puedo ayudar?`,
        mood: 'warm',
        gesture: 'wave',
        choices: [PAY, OUTAGE, ...help],
      });

    case 'cuenta': {
      if (!ev.account) {
        s.misses++;
        s.step = 'pedir_codigo';
        return done({
          text: s.misses === 1 ? 'No encontré ese código. ¿Me lo repite, número por número?' : 'Tampoco lo encontré. Puede marcarlo en la pantalla, con calma.',
          mood: 'concerned',
          view: { kind: 'teclado', what: 'codigo', length: CODE_LENGTH },
          choices: help,
        });
      }
      s.account = ev.account;
      s.misses = 0;
      return presentAccount(ev.account);
    }

    case 'pago': {
      const p = ev.payment;
      const again = [YES('Intentar de nuevo'), NO('Ahora no'), ...help];
      if (p.state === 'aprobado') {
        s.step = 'algo_mas';
        const cut = s.account?.status === 'suspendido' && p.serviceActive === true;
        if (s.account) s.account = { ...s.account, status: 'activo', pending: [], pendingCents: 0 };
        return done({
          text: `¡Listo! Su pago de ${formatMoney(p.amountCents)} fue aprobado${cut ? ' y su internet ya está reactivado' : ''}. ¿Le ayudo con algo más?`,
          speech: `¡Listo! Su pago de ${speakMoney(p.amountCents)} fue aprobado${cut ? ' y su internet ya está reactivado' : ''}. ¿Le ayudo con algo más?`,
          mood: 'joy',
          gesture: 'thanks',
          view: { kind: 'recibo', paymentId: p.id },
          choices: [DONE, ...help],
        });
      }
      if (p.state === 'rechazado') {
        s.step = 'ofrecer_pago';
        return done({ text: 'El banco no aprobó la tarjeta. No se le cobró nada. ¿Probamos otra vez, o con otra tarjeta?', mood: 'concerned', choices: again });
      }
      if (p.uncertain) return unsure();
      if (p.state === 'vencido') {
        s.step = 'ofrecer_pago';
        return done({ text: 'Apagué el lector porque pasó mucho tiempo. No se le cobró nada. ¿Lo intentamos otra vez?', mood: 'warm', choices: again });
      }
      if (p.state === 'cancelado' && p.declineReason) return menu('No pude encender el lector de tarjetas. No se le cobró nada. ¿Le ayudo con algo más?', 'concerned');
      if (p.state === 'cancelado') return menu('Está bien, no se le cobró nada. ¿Le ayudo con algo más?');
      return done(null);
    }

    case 'busqueda_fallo':
      return askCode('Disculpe, no pude consultar su cuenta; no fue por su código. ');

    case 'busqueda_bloqueada':
      s.step = 'algo_mas';
      return done({
        text: `Por seguridad, en esta pantalla ya no puedo buscar más cuentas por ahora. ${human ? 'Un asesor sí le puede ayudar.' : 'Si quiere, le pido a un asesor que le llame.'}`,
        mood: 'concerned',
        choices: [...help, DONE],
      });

    case 'pago_no_disponible':
      if (ev.why === 'por_confirmar') return unsure();
      return menu('No pude encender el lector de tarjetas. No se le cobró nada. ¿Le ayudo con algo más?', 'concerned');

    case 'vuelve_de_llamada':
      if (ev.lost) {
        s.step = 'algo_mas';
        return done({ text: 'Se nos cortó la llamada, disculpe. Ya lo vuelvo a comunicar; no se vaya.', mood: 'concerned' });
      }
      return menu('Aquí sigo por si necesita algo más.');

    case 'espera_larga':
      return done({
        text: 'Siguen ocupados, gracias por la paciencia. Su lugar en la fila está guardado. Si quiere, mientras tanto yo le puedo ayudar.',
        mood: 'warm',
        choices: s.account ? [PAY, OUTAGE] : [PAY, OUTAGE, CALLBACK],
      });

    case 'silencio':
      return s.last && s.step !== 'despedida' ? done({ ...s.last, text: `Tómese su tiempo. ${s.last.text.replace(/^Tómese su tiempo\. /, '')}`, speech: 'Tómese su tiempo, aquí estoy.' }) : done(null);

    case 'toca':
      if (s.step === 'pedir_codigo' && ev.id === 'codigo' && ev.value) return lookup(ev.value);
      if (s.step === 'pedir_telefono' && ev.id === 'telefono' && ev.value) return onIntent({ intent: 'dato', digits: ev.value });
      if (['persona', 'pagar', 'sin_servicio', 'que_me_llamen', 'si', 'no', 'adios', 'detener'].includes(ev.id)) return onIntent({ intent: ev.id as Understanding['intent'] });
      return done(null);

    case 'dice':
      return onIntent(ev.heard);
  }

  function onIntent(h: Understanding): Step {
    // Con el lector encendido solo cuentan detenerse o pedir ayuda: nada más mueve dinero.
    if (s.step === 'cobrando') {
      if (h.intent === 'detener') {
        effects.push({ type: 'detener_cobro' });
        return done(null);
      }
      if (h.intent === 'persona') return person();
      if (h.intent === 'repetir' && s.last) return done(s.last);
      return done(null);
    }
    if (s.step === 'buscando' && h.intent !== 'persona') return done(null);

    switch (h.intent) {
      case 'persona':
        return ctx.waiting ? done({ text: 'Ya avisé a mis compañeros; en un momento lo atienden.', mood: 'warm' }) : person();
      case 'pagar':
        return startGoal('pagar', h.digits);
      case 'saldo':
        return startGoal('saldo', h.digits);
      case 'sin_servicio':
        return startGoal('sin_servicio', h.digits);
      case 'que_me_llamen':
        return startGoal('que_me_llamen');
      case 'horario': {
        const o = ctx.availability;
        return menu(o.open || !o.nextOpening ? 'Ahora mismo estamos atendiendo. ¿Le ayudo con algo?' : `Los asesores vuelven ${o.nextOpening}. Yo estoy aquí siempre. ¿Le ayudo con algo?`);
      }
      case 'dato': {
        const d = h.digits ?? '';
        if (s.step === 'pedir_telefono') {
          if (d.length !== PHONE_LENGTH) return askPhone(`Necesito los ${toWords(PHONE_LENGTH)} números del teléfono. `);
          effects.push({ type: 'pedir_llamada', phone: d });
          return menu(`Anotado. Le van a llamar al ${d.slice(0, 4)}-${d.slice(4)}. ¿Le ayudo con algo más?`, 'warm', true);
        }
        if (d.length === CODE_LENGTH) {
          s.goal ??= 'pagar';
          return lookup(d);
        }
        return askCode(`Escuché ${toWords(d.length)} números y son ${toWords(CODE_LENGTH)}. `);
      }
      case 'si':
        if (s.step === 'ofrecer_pago') return charge();
        if (s.step === 'confirmar_falla') {
          effects.push({ type: 'reportar_falla' });
          return menu('Ya quedó reportada la falla. Un técnico la va a revisar y le avisamos por teléfono. ¿Le ayudo con algo más?');
        }
        if (s.step === 'ofrecer_llamada') return askPhone();
        if (s.step === 'algo_mas' && /un asesor/.test(s.last?.text ?? '')) return human ? person() : askPhone('Claro. ');
        if (s.step === 'algo_mas') return menu('Dígame, ¿con qué le ayudo?');
        return s.last ? done(s.last) : done(null);
      case 'no':
      case 'detener':
        if (s.step === 'algo_mas') return bye();
        if (s.step === 'pedir_telefono' || s.step === 'ofrecer_pago' || s.step === 'confirmar_falla' || s.step === 'pedir_codigo') return menu('Está bien, no hay problema. ¿Le ayudo con algo más?');
        return menu('Está bien. Dígame con qué le puedo ayudar.');
      case 'adios':
        return bye();
      case 'gracias':
        return s.step === 'algo_mas' ? bye() : done({ ...(s.last ?? {}), text: 'Con mucho gusto.', speech: 'Con mucho gusto.', mood: 'joy' });
      case 'repetir':
        return s.last ? done(s.last) : done(null);
      case 'saludo':
        return s.step === 'inicio' ? done({ text: '¡Hola! Dígame, ¿en qué le ayudo?', mood: 'warm', choices: [PAY, OUTAGE, ...help] }) : s.last ? done(s.last) : done(null);
      case 'pregunta':
        if (h.answer) return done({ text: h.answer, mood: 'warm', view: s.last?.view ?? NONE, choices: s.last?.choices?.length ? s.last.choices : [PAY, OUTAGE, ...help] });
        s.misses++;
        return done({
          text: s.misses < 2 ? 'Disculpe, no le entendí bien. ¿Me lo dice de otra forma?' : human ? 'Disculpe, no le estoy entendiendo. ¿Quiere que lo comunique con una persona?' : 'Disculpe, no le entendí. Puede tocar una de estas opciones.',
          mood: 'concerned',
          view: s.last?.view ?? NONE,
          choices: s.last?.choices?.length ? s.last.choices : [PAY, OUTAGE, ...help],
        });
      case 'nada':
        return done(null);
    }
  }
}
