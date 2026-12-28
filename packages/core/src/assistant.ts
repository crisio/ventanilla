import { CANCELLED_AT_READER, READER_SILENT } from './types.ts';
import type { Availability, CompanyConfig, Payment, PublicAccount } from './types.ts';
import { aloud, formatMoney, speakMoney, spellDigits, toWords } from './numbers.ts';
import { greetingFor, speakSchedule } from './schedule.ts';
import type { Understanding } from './understand.ts';

/** Avatar de guardia: una máquina de estados pura. Entra un evento, sale qué decir y qué hacer. */

export type AssistantStep =
  | 'inicio' | 'pedir_codigo' | 'buscando' | 'ofrecer_pago' | 'cobrando' | 'confirmar_falla'
  | 'pedir_telefono' | 'ofrecer_llamada' | 'algo_mas' | 'despedida';

export type Goal = 'pagar' | 'sin_servicio' | 'saldo' | 'que_me_llamen';

/** Qué se acepta con un "sí" dicho en voz alta: lo último que se preguntó, y nada más. */
export type Asked = 'pagar' | 'falla' | 'ayuda';

export interface AssistantState {
  step: AssistantStep;
  goal: Goal | null;
  account: PublicAccount | null;
  lookups: number;
  /** Códigos que no existen, seguidos. */
  misses: number;
  /** Frases que no se entendieron, seguidas. */
  unclear?: number;
  asked?: Asked | null;
  /** Dijo que ya pagó: si la cuenta sale con deuda, no se le ofrece cobrar. */
  claims?: boolean;
  /** Primera mitad de un teléfono dictado con pausa. */
  half?: string;
  /** Cuenta con la falla ya reportada en esta visita. */
  reported?: string;
  /** El cobro en duda que ya se le pidió no volver a pagar. */
  told?: string;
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
  /** Otro tótem tiene un cobro de esa factura y su lector no ha confirmado cómo terminó. */
  | { type: 'pago_en_otro_totem'; minutes: number }
  /** Demasiadas cuentas consultadas en este tótem en la última hora. */
  | { type: 'busqueda_bloqueada' }
  /** La base no contestó: no se sabe si el código existe. */
  | { type: 'busqueda_fallo' }
  | { type: 'vuelve_de_llamada'; lost: boolean }
  | { type: 'espera_larga' }
  | { type: 'silencio' };

export interface Ctx {
  company: CompanyConfig;
  availability: Availability;
  /** Hora local decimal. */
  hour: number;
  /** Ya está en la fila esperando a una persona. */
  waiting: boolean;
  /** El lector ya tiene la tarjeta y el banco está contestando. */
  cardIn?: boolean;
  /** Hay un lector encendido en este tótem, lo haya encendido Lucía o el asesor: por cuánto. */
  charging?: number;
  /** El último cobro de esta atención que nadie sabe si se hizo: se le recuerda una vez. */
  doubt?: { id: string; cents: number };
  /** Las cuentas de todos los que siguen así: no se ofrece pagarlas. */
  unsettled?: string[];
  /** Habla desde la app en su teléfono, con esta cuenta ya comprobada. No hay lector, ni otra cuenta que abrir. */
  app?: string;
}

export interface Step {
  state: AssistantState;
  say: Say | null;
  effects: Effect[];
}

export const MAX_LOOKUPS = 6;
export const CODE_LENGTH = 4;
export const PHONE_LENGTH = 8;
/** Letras que caben sobre el teclado, la cuenta o el recibo sin empujar los botones fuera de la pantalla. */
const FITS = 140;

export function newAssistant(): AssistantState {
  return { step: 'inicio', goal: null, account: null, lookups: 0, misses: 0, last: null };
}

const PAY: Choice = { id: 'pagar', label: 'Pagar mi internet', kind: 'primary' };
const OUTAGE: Choice = { id: 'sin_servicio', label: 'No tengo internet', kind: 'secondary' };
const PERSON: Choice = { id: 'persona', label: 'Hablar con una persona', kind: 'person' };
const CALLBACK: Choice = { id: 'que_me_llamen', label: 'Que me llamen', kind: 'secondary' };
const DONE: Choice = { id: 'adios', label: 'Eso es todo', kind: 'secondary' };
const OTHER: Choice = { id: 'otra_cuenta', label: 'Pagar otra cuenta', kind: 'secondary' };
const YES = (label: string): Choice => ({ id: 'si', label, kind: 'primary' });
const NO = (label: string): Choice => ({ id: 'no', label, kind: 'secondary' });
const NONE: View = { kind: 'ninguna' };

export const inMinutes = (n: number): string => (n === 1 ? 'un minuto' : `${toWords(n)} minutos`);

const doubted = (cents: number): string => `El banco todavía no confirma el cobro anterior, de ${formatMoney(cents)}: ese no lo vuelva a pagar.`;
/** Va antes de la pregunta: lo último que oye es qué contestar. Pero no parte una frase en dos. */
const remind = (text: string, cents: number): string => {
  const at = text.includes('¿') ? text.lastIndexOf('¿') : text.length;
  const before = text.slice(0, at).trimEnd();
  return /[.!?…]$/.test(before) ? `${before} ${doubted(cents)} ${text.slice(at)}`.trimEnd() : `${doubted(cents)} ${text}`;
};

/** Lo que cambia entre estar frente a un tótem, con su lector al lado, y tener la app en la mano. */
interface Words {
  charge(m: string): string;
  readerOn(m: string): string;
  cardIn: string;
  confirm(m: string): string;
  silent: string;
  expired: string;
  cancelled: string;
  noCard(offer: string): string;
  withCard: string;
  receipt: string;
  bye: string;
}
const AT_KIOSK: Words = {
  charge: (m) => `Listo, ya encendí el lector por ${m}. Acerque, inserte o deslice su tarjeta.`,
  readerOn: (m) => `El lector sigue encendido${m && ` por ${m}`}. Ponga su tarjeta o, si no quiere pagar, dígame «no» y lo apago.`,
  cardIn: 'Ya tengo su tarjeta y el banco está contestando. No la retire; es un momento.',
  confirm: (m) => `¿Enciendo el lector para pagar ${m}? Dígame «sí», o «ahora no».`,
  silent: 'No pude encender el lector de tarjetas. No se le cobró nada.',
  expired: 'Apagué el lector porque pasó mucho tiempo.',
  cancelled: 'Está bien, ya apagué el lector.',
  noCard: (offer) => `Aquí solo puedo cobrar con tarjeta de débito o crédito. Si no tiene, le explicamos otras formas de pagar. ${offer}`,
  withCard: 'Pagar con tarjeta',
  receipt: 'Su recibo está aquí en la pantalla: apunte la cámara de su teléfono al cuadrito y se lo lleva.',
  bye: 'Gracias por venir. ¡Que le vaya muy bien!',
};
const AT_PHONE: Words = {
  charge: (m) => `Listo. Toque aquí abajo cómo quiere pagar ${m}.`,
  readerOn: (m) => `Aquí abajo sigue listo su pago${m && ` de ${m}`}. Toque cómo quiere pagar o, si ya no quiere, dígame «no».`,
  cardIn: 'El banco está contestando. No cierre la pantalla; es un momento.',
  confirm: (m) => `¿Pagamos ${m} de una vez? Dígame «sí», o «ahora no».`,
  silent: 'No pude abrir el pago. No se le cobró nada.',
  expired: 'Cerré el pago porque pasó mucho tiempo.',
  cancelled: 'Está bien, lo dejamos para después.',
  noCard: (offer) => `Desde la app se paga con Apple Pay, Google Pay o tarjeta. Si no tiene, le explicamos otras formas de pagar. ${offer}`,
  withCard: 'Pagar desde aquí',
  receipt: 'Su recibo está aquí en la pantalla: tóquelo para abrirlo.',
  bye: 'Con mucho gusto. ¡Que le vaya muy bien!',
};

type SayInput = Omit<Partial<Say>, 'text'> & { text: string; asks?: Asked | null | undefined };
const TAPS = ['persona', 'pagar', 'sin_servicio', 'que_me_llamen', 'si', 'no', 'adios', 'detener', 'otra_cuenta'] as const;

/** "Mil seiscientos" también es el monto cuando la factura dice L 1,599.98. */
const owes = (digits: string, a: PublicAccount | null): boolean => !!a && [Math.trunc, Math.ceil].some((f) => digits === String(f(a.pendingCents / 100)));

export function advance(prev: AssistantState, ev: AssistantEvent, ctx: Ctx): Step {
  const s: AssistantState = { ...prev };
  const effects: Effect[] = [];
  const human = ctx.availability.free > 0 || ctx.availability.online > 0;
  const w = ctx.app ? AT_PHONE : AT_KIOSK;
  /** Quien llegue detrás en un tótem no debe encontrarse la cuenta de otro. En su teléfono, la cuenta es la suya. */
  const letGo = (): void => {
    if (!ctx.app) s.account = null;
  };
  /** Si hay asesores conectados, la opción de persona está en todas las pantallas; si no, la de que le llamen. */
  const help = !human ? [CALLBACK] : ctx.waiting ? [] : [PERSON];
  /** Para cerrar una respuesta que Lucía no puede resolver sola. */
  const offer = !human ? '¿Le pido a un asesor que le llame?' : ctx.waiting ? 'Un asesor ya viene a atenderle.' : '¿Lo comunico con un asesor?';
  const offered: Asked | null = human && ctx.waiting ? null : 'ayuda';

  const done = (i: SayInput | null): Step => {
    if (!i) return { state: s, say: null, effects };
    const view = i.view ?? NONE;
    // La duda se dice una vez, con lo primero que no vaya junto a un teclado o una cuenta ni a medio cobro.
    const owed = view.kind === 'ninguna' && s.step !== 'cobrando' && s.step !== 'buscando' && ctx.doubt?.id !== s.told ? ctx.doubt : undefined;
    if (owed) s.told = owed.id;
    const full = (t: string): string => (owed ? remind(t, owed.cents) : t);
    const say: Say = { text: full(i.text), speech: aloud(full(i.speech ?? i.text)), mood: i.mood ?? 'neutral', choices: ctx.app ? (i.choices ?? []).filter((c) => c.id !== OTHER.id) : (i.choices ?? []), view };
    if (i.gesture) say.gesture = i.gesture;
    if (i.personal || (s.account && i.text.includes(s.account.firstName))) say.personal = true;
    s.last = say;
    s.asked = i.asks ?? null;
    return { state: s, say, effects };
  };

  /** Repite lo último tal como estaba, con su pregunta. */
  const again = (): Step => (s.last ? done({ ...s.last, asks: s.asked }) : done(null));
  /** Contesta algo de paso sin quitar lo que hay en pantalla. */
  const aside = (i: SayInput): Step => {
    const view = s.last?.view ?? NONE;
    // En la fila, el teclado va sin botones: de ahí se sale con "Ya no esperar".
    const keep = s.last && (s.last.choices.length > 0 || view.kind === 'teclado');
    return done({ view, choices: keep ? s.last!.choices : [payOrOther(), OUTAGE, ...help], ...i });
  };
  /**
   * Una respuesta larga va sola, con los botones para volver a lo que estaba haciendo.
   * El recibo no se quita: ahí se guardan los botones.
   */
  const alone = (letters: number): Partial<SayInput> => {
    const view = s.last?.view.kind;
    if (view === 'teclado') return { view: NONE, choices: [payOrOther(), OUTAGE, ...help] };
    if (view === 'cuenta') return { view: NONE };
    return view === 'recibo' ? { choices: letters > 180 ? [] : [DONE] } : {};
  };
  /** Con la cuenta al día ya no hay nada que pagar en ella, pero sí quizá en la de la mamá. */
  const payOrOther = (): Choice => (s.account && s.account.pendingCents === 0 ? OTHER : PAY);

  /** En la app no se dictan códigos: se abre la cuenta con la que entró, y de otra no se cuenta nada. */
  const ownOnly = (): Step => {
    if (!s.account) return lookup(ctx.app!);
    return menu('Desde su teléfono solo puedo ver su cuenta. Para pagar otra, toque «Volver», después «Cambiar cuenta», y entre con ese código. ¿Le ayudo con algo más?');
  };

  /** A quien ya dio un código no se le explica otra vez dónde viene. */
  const askCode = (lead = '', ask = `Dígame su código de cliente, o márquelo aquí. Son ${toWords(CODE_LENGTH)} números y viene arriba en su recibo.`): Step => {
    if (ctx.app) return ownOnly();
    s.step = 'pedir_codigo';
    return done({
      text: `${lead}${ask}`,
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
      return done({ text: `No logro encontrar su cuenta. ${offer}`, mood: 'concerned', choices: [...help, DONE], asks: offered });
    }
    s.lookups++;
    s.step = 'buscando';
    effects.push({ type: 'buscar', code });
    return done({ text: 'Un momento, busco su cuenta.', speech: `${spellDigits(code)}. Un momento, busco su cuenta.`, mood: 'thinking', personal: true });
  };

  const charge = (): Step => {
    const a = s.account;
    if (!a || a.pending.length === 0) return a && ctx.app ? presentAccount(a) : askCode();
    s.step = 'cobrando';
    effects.push({ type: 'cobrar', invoiceIds: a.pending.map((i) => i.id) });
    return done({ text: w.charge(formatMoney(a.pendingCents)), speech: w.charge(speakMoney(a.pendingCents)), mood: 'warm', gesture: 'present' });
  };

  /** Con el lector encendido siempre se contesta algo, y siempre se dice cómo salir. */
  const readerOn = (lead = ''): Step => {
    if (ctx.cardIn) return done({ text: `${lead}${w.cardIn}`, mood: 'attentive' });
    const cents = ctx.charging ?? s.account?.pendingCents;
    const line = (m: string) => `${lead}${w.readerOn(m)}`;
    return done({ text: line(cents ? formatMoney(cents) : ''), speech: line(cents ? speakMoney(cents) : ''), mood: 'attentive' });
  };

  const payChoices = (a: PublicAccount): Choice[] => [YES(`Pagar ${formatMoney(a.pendingCents)}`), NO('Ahora no'), ...help];

  /** Una de sus facturas ya se pudo haber cobrado: mientras no se sepa, no se le ofrece pagar. */
  const inDoubt = (a: PublicAccount): boolean => a.pendingCents > 0 && !!ctx.unsettled?.includes(a.code);

  const presentAccount = (a: PublicAccount): Step => {
    if (inDoubt(a)) return unsure();
    const cut = a.status === 'suspendido';
    if (a.pendingCents > 0) {
      s.step = 'ofrecer_pago';
      const n = a.pending.length;
      const what = n === 1 ? 'una factura pendiente' : `${toWords(n)} facturas pendientes`;
      const line = (m: string) =>
        cut
          ? `${a.firstName}, ya encontré su cuenta. Su internet está suspendido porque tiene ${what} por ${m}. Si paga ahora, se lo reactivo de inmediato. ¿Lo pagamos?`
          : `${a.firstName}, ya encontré su cuenta. Tiene ${what} por ${m} y su internet sigue activo. ¿Quiere pagar de una vez?`;
      return done({
        text: line(formatMoney(a.pendingCents)),
        speech: line(speakMoney(a.pendingCents)),
        mood: cut ? 'concerned' : 'warm',
        view: { kind: 'cuenta', account: a },
        choices: payChoices(a),
        asks: 'pagar',
      });
    }
    if (cut) {
      s.step = 'algo_mas';
      return done({ text: `${a.firstName}, no debe nada, pero su internet aparece suspendido. Eso lo tiene que ver un asesor. ${offer}`, mood: 'concerned', view: { kind: 'cuenta', account: a }, choices: [...help, DONE], asks: offered });
    }
    if (s.goal === 'sin_servicio' && s.reported === a.code) return menu('Su falla ya está reportada; un técnico la va a revisar. ¿Le ayudo con algo más?');
    if (s.goal === 'sin_servicio') {
      s.step = 'confirmar_falla';
      return done({
        text: `${a.firstName}, su cuenta está al día, así que esto es una falla de nosotros. ¿Le reporto la avería para que un técnico la revise?`,
        mood: 'concerned',
        view: { kind: 'cuenta', account: a },
        choices: [YES('Sí, reportar la falla'), NO('No'), ...help],
        asks: 'falla',
      });
    }
    s.step = 'algo_mas';
    return done({
      text: `${a.firstName}, está al día. No debe nada y su internet está activo. ¿Le ayudo con algo más?`,
      mood: 'joy',
      view: { kind: 'cuenta', account: a },
      choices: [OUTAGE, OTHER, ...help, DONE],
    });
  };

  /** Habló de pagar, pero no dijo que sí: se pregunta con todas sus letras. */
  const confirmPay = (a: PublicAccount): Step => {
    s.step = 'ofrecer_pago';
    return done({ text: w.confirm(formatMoney(a.pendingCents)), speech: w.confirm(speakMoney(a.pendingCents)), mood: 'attentive', view: { kind: 'cuenta', account: a }, choices: payChoices(a), asks: 'pagar' });
  };

  /** Dice que ya pagó o que no lo debe: aquí no se cobra, lo revisa una persona. */
  const dispute = (a: PublicAccount): Step => {
    s.claims = false;
    if (a.pendingCents === 0 || inDoubt(a)) return presentAccount(a);
    s.step = 'algo_mas';
    return done({
      text: `${a.firstName}, aquí todavía me aparece pendiente. Si ya pagó, no pague otra vez: un asesor lo puede revisar. ${offer}`,
      mood: 'concerned',
      view: { kind: 'cuenta', account: a },
      choices: [...help, { ...PAY, label: 'Pagar de todos modos', kind: 'secondary' }, DONE],
      asks: offered,
    });
  };

  const person = (): Step => {
    if (human && ctx.waiting) return done({ view: s.last?.view ?? NONE, choices: s.last?.choices ?? [], text: 'Ya avisé a mis compañeros; en un momento lo atienden.', mood: 'warm' });
    if (human) {
      effects.push({ type: 'pedir_persona' });
      const n = ctx.availability.waiting;
      const place = n === 0 ? 'usted es el siguiente' : n === 1 ? 'hay una persona antes que usted' : `hay ${toWords(n)} personas antes que usted`;
      return done({
        text: ctx.availability.free > n ? 'Con gusto. Ya lo comunico con un asesor.' : `Con gusto. ${ctx.availability.free > 0 ? 'Ya avisé' : 'Todos están atendiendo'}; ${place}. Quédese conmigo mientras tanto.`,
        mood: 'warm',
        gesture: 'nod',
        // Mientras espera puede terminar lo que tenía empezado.
        ...(s.step === 'inicio' ? {} : { view: s.last?.view ?? NONE, choices: (s.last?.choices ?? []).filter((c) => c.kind !== 'person') }),
      });
    }
    const gone = nobody();
    // Con el lector encendido no se cambia de tema: primero se paga o se apaga.
    if (s.step === 'cobrando') return done({ text: `${gone} Si prefiere no pagar ahora, dígame «no» y le pido a uno que le llame.`, mood: 'concerned' });
    s.step = 'ofrecer_llamada';
    return done({
      text: `${gone} Puedo atenderle yo${ctx.availability.open ? '' : ' ahora'}, o pedir que le llamen. ¿Qué prefiere?`,
      mood: 'concerned',
      choices: [payOrOther(), OUTAGE, CALLBACK],
      asks: 'ayuda',
    });
  };

  const nobody = (): string => {
    const when = ctx.availability.nextOpening;
    return ctx.availability.open || !when ? 'En este momento no tengo a ningún asesor conectado.' : `A esta hora ya no hay asesores; vuelven ${when}.`;
  };

  const startGoal = (g: Goal, digits?: string): Step => {
    s.goal = g;
    if (g === 'que_me_llamen') return askPhone('Claro. ');
    const a = s.account;
    // Un código dictado manda sobre la cuenta abierta, salvo que sea el mismo o el monto que debe, con centavos o redondeado.
    if (digits?.length === CODE_LENGTH && digits !== a?.code && !owes(digits, a)) return ctx.app ? ownOnly() : lookup(digits);
    if (a && g === 'pagar' && a.pendingCents === 0 && !ctx.app) return askCode('Esa cuenta ya no debe nada. ¿Pagamos otra? ', 'Dígame el código, o márquelo aquí.');
    if (a) return g === 'pagar' && s.step === 'ofrecer_pago' ? confirmPay(a) : presentAccount(a);
    return askCode(g === 'sin_servicio' ? 'Lamento la molestia. ' : 'Con mucho gusto. ');
  };

  const bye = (): Step => {
    s.step = 'despedida';
    letGo();
    s.claims = false;
    effects.push({ type: 'terminar' });
    return done({ text: w.bye, mood: 'joy', gesture: 'wave' });
  };

  /** Con dinero en duda no se ofrece pagar otra vez: se ofrece una persona. */
  const unsure = (): Step => {
    s.step = 'algo_mas';
    if (ctx.doubt) s.told = ctx.doubt.id;
    return done({
      text: `El banco todavía no confirma ese cobro. Por favor no vuelva a pagar: lo vamos a revisar para que no se le cobre dos veces. ${offer}`,
      mood: 'concerned',
      choices: [...help, DONE],
      asks: offered,
    });
  };

  const menu = (text: string, more: Omit<SayInput, 'text'> = {}): Step => {
    s.step = 'algo_mas';
    return done({ text, mood: 'warm', choices: [payOrOther(), OUTAGE, ...help, DONE], ...more });
  };

  switch (ev.type) {
    case 'llega':
      return done({
        text: `${greetingFor(ctx.hour)}${ctx.app && s.account ? `, ${s.account.firstName}` : ''}. Soy ${ctx.company.assistantName}, la asistente virtual de ${ctx.company.name}. ¿En qué le puedo ayudar?`,
        mood: 'warm',
        gesture: 'wave',
        choices: [PAY, OUTAGE, ...help],
      });

    case 'cuenta': {
      if (!ev.account && ctx.app) return menu('Ahora no puedo ver su cuenta. ¿Le ayudo con otra cosa?', { mood: 'concerned' });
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
      s.lookups = 0; // Quien paga por sus vecinos no está adivinando códigos.
      return s.claims ? dispute(ev.account) : presentAccount(ev.account);
    }

    case 'busqueda_fallo':
      s.lookups = Math.max(0, s.lookups - 1);
      if (ctx.app) return menu('Disculpe, falló nuestro sistema y no pude abrir su cuenta. Intente otra vez en un momento.', { mood: 'concerned' });
      return askCode('Disculpe, falló nuestro sistema, no su código. ', 'Dígamelo otra vez, o márquelo aquí.');

    case 'pago': {
      const p = ev.payment;
      const knew = s.told === p.id;
      if (!knew) delete s.told; // Terminó otro cobro: con cómo salió, se le recuerda el que sigue en duda.
      const retry = [YES('Intentar de nuevo'), NO('Ahora no'), ...help];
      if (p.state === 'aprobado') {
        // Puede ser un cobro tardío de otra cuenta: solo se toca la que se pagó, y solo lo que se pagó.
        const paid = s.account?.code === p.customerCode ? s.account : null;
        const back = paid?.status === 'suspendido' && p.serviceActive === true;
        const pending = paid?.pending.filter((i) => !p.invoiceIds.includes(i.id)) ?? [];
        const pendingCents = pending.reduce((n, i) => n + i.amountCents, 0);
        if (paid) s.account = { ...paid, status: p.serviceActive === true ? 'activo' : paid.status, pending, pendingCents };
        if (paid || !s.account || s.step !== 'cobrando') s.step = 'algo_mas';
        const line = (m: (c: number) => string) =>
          `¡Listo! Su pago de ${m(p.amountCents)} fue aprobado${back ? ' y su internet ya está reactivado' : ''}. ` +
          (pendingCents > 0 ? `Todavía le ${pending.length === 1 ? 'queda una factura' : `quedan ${toWords(pending.length)} facturas`} por ${m(pendingCents)}. ` : '') +
          '¿Le ayudo con algo más?';
        return done({
          text: line(formatMoney),
          speech: line(speakMoney),
          mood: 'joy',
          gesture: 'thanks',
          view: { kind: 'recibo', paymentId: p.id },
          choices: s.account && s.account.pendingCents > 0 ? [{ ...PAY, label: 'Pagar lo que falta' }, ...help, DONE] : [DONE, OTHER, ...help],
        });
      }
      // Sin un cobro en curso, esto es de uno de antes. La cuenta en duda no se le deja a la vista para pagarla otra vez.
      const view = s.last?.view.kind ?? 'ninguna';
      if (s.step !== 'cobrando' && (view === 'teclado' || !(p.uncertain && s.account?.code === p.customerCode))) {
        // Está marcando un número o viendo una cuenta: no se le quita de la pantalla.
        if (view !== 'ninguna') {
          if (p.uncertain || !knew) return done(null);
          return aside({ text: 'Ya se aclaró el cobro anterior: no se le cobró nada.', mood: 'warm', asks: s.asked });
        }
        // Ya iba por otra cuenta: se le dice cuál es la duda, y sigue con lo que estaba.
        if (p.uncertain && s.account) {
          s.told = p.id;
          return aside({ text: doubted(p.amountCents), mood: 'concerned', asks: s.asked });
        }
      }
      // Nadie puso una tarjeta: no fue el banco.
      if (p.declineReason === READER_SILENT) return menu(`${w.silent} ¿Le ayudo con algo más?`, { mood: 'concerned' });
      if (p.state === 'rechazado') {
        s.step = 'ofrecer_pago';
        const what = p.declineReason === CANCELLED_AT_READER ? 'Se canceló en el lector' : 'El banco no aprobó la tarjeta';
        return done({ text: `${what}. No se le cobró nada. ¿Probamos otra vez, o con otra tarjeta?`, mood: 'concerned', choices: retry, asks: 'pagar' });
      }
      if (p.uncertain) return unsure();
      if (p.byHand) {
        const known = 'Ya lo revisamos con el banco: no se le cobró nada.';
        if (s.account?.code !== p.customerCode) return menu(`${known} ¿Le ayudo con algo más?`);
        s.step = 'ofrecer_pago';
        return done({ text: `${known} ¿Lo intentamos otra vez?`, mood: 'warm', choices: retry, asks: 'pagar' });
      }
      if (p.state === 'vencido') {
        s.step = 'ofrecer_pago';
        return done({ text: `${w.expired} No se le cobró nada. ¿Lo intentamos otra vez?`, mood: 'warm', choices: retry, asks: 'pagar' });
      }
      if (p.state === 'cancelado') return menu(`${w.cancelled} No se le cobró nada. ¿Le ayudo con algo más?`);
      return done(null);
    }

    case 'busqueda_bloqueada':
      s.step = 'algo_mas';
      return done({
        text: `Por seguridad, en esta pantalla ya no puedo buscar más cuentas por ahora. ${offer}`,
        mood: 'concerned',
        choices: [...help, DONE],
        asks: offered,
      });

    case 'pago_no_disponible':
      if (ev.why === 'por_confirmar') return unsure();
      return menu(`${w.silent} ¿Le ayudo con algo más?`, { mood: 'concerned' });

    case 'pago_en_otro_totem':
      s.step = 'ofrecer_pago';
      return done({
        text: `Hay un cobro de esa factura en otra de nuestras pantallas, y su lector todavía no me confirma si cobró. Espere ${inMinutes(ev.minutes)} y lo intentamos otra vez; así no se le cobra dos veces.`,
        mood: 'concerned',
        choices: [YES('Intentar de nuevo'), NO('Ahora no'), ...help],
        asks: 'pagar',
      });

    case 'vuelve_de_llamada':
      if (ctx.charging !== undefined) {
        s.step = 'cobrando';
        return readerOn(ev.lost ? 'Se nos cortó la llamada, disculpe. ' : '');
      }
      if (ev.lost) {
        s.step = 'algo_mas';
        if (human) return done({ text: 'Se nos cortó la llamada, disculpe. Ya lo vuelvo a comunicar; no se vaya.', mood: 'concerned' });
        return done({ text: 'Se nos cortó la llamada, disculpe. Ahora no hay otro asesor conectado; le guardo su lugar. Si prefiere, pido que le llamen.', mood: 'concerned', choices: [payOrOther(), OUTAGE, CALLBACK], asks: 'ayuda' });
      }
      return menu('Aquí sigo por si necesita algo más.');

    case 'espera_larga': {
      // Ya está dejando su teléfono: no se le interrumpe para ofrecerle justo eso.
      if (!human && s.step === 'pedir_telefono') return done(null);
      if (!human) {
        const when = ctx.availability.nextOpening;
        const none = ctx.availability.open || !when ? 'Disculpe, ya no hay asesores conectados.' : `Disculpe, los asesores ya se fueron; vuelven ${when}.`;
        // A quien está marcando su código o viendo su cuenta no se le quita de la pantalla.
        if (['pedir_codigo', 'ofrecer_pago', 'confirmar_falla'].includes(s.step)) {
          const kept = s.last?.choices ?? [];
          if (!kept.length) return aside({ text: `${none} Sigamos aquí. Para pedir que le llamen, toque «Ya no esperar».`, mood: 'concerned', asks: s.asked });
          return aside({ text: `${none} Sigamos aquí, o pido que le llamen.`, mood: 'concerned', asks: s.asked, choices: [...kept.filter((c) => c.id !== CALLBACK.id), CALLBACK] });
        }
        return done({
          text: `${none} Yo le puedo ayudar, o pido que le llamen.`,
          mood: 'concerned',
          choices: [payOrOther(), OUTAGE, CALLBACK],
          asks: 'ayuda',
        });
      }
      const text = `${ctx.availability.free > 0 ? 'Ya le avisé a un asesor; en un momento le contesta.' : 'Siguen ocupados, gracias por la paciencia.'} Su lugar en la fila está guardado.`;
      // A quien está marcando su código o viendo su cuenta no se le quita de la pantalla.
      if (['pedir_codigo', 'pedir_telefono', 'ofrecer_pago', 'confirmar_falla'].includes(s.step)) return aside({ text, mood: 'warm' });
      return done({ text: `${text} Si quiere, mientras tanto yo le puedo ayudar.`, mood: 'warm', choices: [payOrOther(), OUTAGE, CALLBACK] });
    }

    case 'silencio': {
      if (!s.last || s.step === 'despedida') return done(null);
      const calm = `Tómese su tiempo. ${s.last.text.replace(/^Tómese su tiempo\. /, '')}`;
      return done({ ...s.last, asks: s.asked, text: calm.length > FITS && s.last.view.kind !== 'ninguna' ? s.last.text : calm, speech: 'Tómese su tiempo, aquí estoy.' });
    }

    case 'toca': {
      if (s.step === 'pedir_codigo' && ev.id === 'codigo' && ev.value) return lookup(ev.value);
      if (s.step === 'pedir_telefono' && ev.id === 'telefono' && ev.value) return onIntent({ intent: 'dato', digits: ev.value });
      const id = TAPS.find((x) => x === ev.id);
      // Un segundo toque en "Pagar" no necesita respuesta: el lector ya se está encendiendo.
      if (!id || (s.step === 'cobrando' && id !== 'persona' && id !== 'no' && id !== 'detener')) return done(null);
      // El botón dice lo que hace, sin importar qué se haya preguntado después.
      if (id === 'si') s.asked = s.step === 'ofrecer_pago' ? 'pagar' : s.step === 'confirmar_falla' ? 'falla' : (s.asked ?? null);
      return onIntent({ intent: id });
    }

    case 'dice':
      return onIntent(ev.heard);
  }

  function onIntent(h: Understanding): Step {
    if (h.intent === 'nada') return done(null);
    // Con el lector encendido solo cuentan detenerse o pedir ayuda: nada más mueve dinero.
    if (s.step === 'cobrando') {
      if (h.intent === 'persona' && (human || !ctx.cardIn)) return person();
      if (ctx.cardIn || !['detener', 'no', 'otra_cuenta'].includes(h.intent)) return readerOn();
      if (h.intent === 'otra_cuenta') letGo();
      effects.push({ type: 'detener_cobro' });
      return done(null);
    }
    if (s.step === 'buscando' && h.intent !== 'persona') return done(null);
    if (s.step === 'despedida') {
      if (h.intent === 'no' || h.intent === 'repetir') return done(null);
      // Es alguien más, o la misma persona con otra cosa: se empieza de cero.
      if (h.intent !== 'gracias' && h.intent !== 'adios') Object.assign(s, { step: 'inicio', goal: null, last: null });
    }
    if (h.intent !== 'pregunta') s.unclear = 0;
    /** Lo último fue anotarle el teléfono: lo que corrija es eso. */
    const noted = /^(Tómese su tiempo\. )?Anotado/.test(s.last?.text ?? '');
    /** Un "sí" después de hablar de otra cosa no enciende el lector: se vuelve a preguntar. */
    const still = s.asked === 'pagar' ? null : s.asked;

    switch (h.intent) {
      case 'persona':
        return person();
      case 'pagar':
        s.claims = false;
        return startGoal('pagar', h.digits);
      case 'saldo':
        return startGoal('saldo', h.digits);
      case 'sin_servicio':
        return startGoal('sin_servicio', h.digits);
      case 'que_me_llamen':
        return startGoal('que_me_llamen');
      case 'otra_cuenta':
        // Recién anotado el teléfono, lo equivocado es el teléfono.
        if (s.step === 'pedir_telefono' || noted) return askPhone('No hay problema. ');
        letGo();
        if (s.goal !== 'sin_servicio') s.goal = 'pagar';
        return s.step === 'algo_mas' ? askCode('Con mucho gusto. ') : askCode('No hay problema, busquemos otra vez. ', 'Dígame el código, o márquelo aquí.');
      case 'reclamo':
        if (s.account) return dispute(s.account);
        s.claims = true;
        s.goal ??= 'saldo';
        return askCode('Vamos a revisarlo. ');
      case 'sin_tarjeta':
        return menu(w.noCard(offer), {
          choices: [...help, { ...PAY, label: w.withCard, kind: 'secondary' }, DONE],
          asks: offered,
        });
      case 'ayuda':
        if (s.step === 'pedir_codigo') return aside({ text: `No se preocupe. El código viene arriba en su recibo. Si no lo tiene a mano, se lo buscamos por su nombre. ${offer}`, mood: 'warm', asks: offered });
        return aside({ text: `No se preocupe, con calma. ${offer}`, mood: 'warm', asks: offered });
      case 'abono':
        if (!s.account) return startGoal('pagar');
        return aside({ text: `Yo solo puedo cobrar todo junto: ${formatMoney(s.account.pendingCents)}. Para pagar una parte, lo ve con un asesor. ${offer}`, speech: `Yo solo puedo cobrar todo junto: ${speakMoney(s.account.pendingCents)}. Para pagar una parte, lo ve con un asesor. ${offer}`, mood: 'warm', asks: offered });
      case 'recibo':
        if (s.last?.view.kind !== 'recibo') return startGoal('pagar');
        return aside({ text: `${w.receipt} ¿Le ayudo con algo más?`, mood: 'warm' });
      case 'sin_celular':
        if (s.last?.view.kind !== 'recibo') return aside({ text: `No se preocupe, no hace falta. ${offer}`, mood: 'warm', asks: offered });
        return aside({ text: 'No se preocupe: su pago ya quedó registrado a su nombre. Si quiere, anote el número de autorización que ve en la pantalla. ¿Le ayudo con algo más?', mood: 'warm' });
      case 'meses': {
        const m = (s.account?.pending ?? []).map((i) => new Intl.DateTimeFormat('es-HN', { month: 'long', timeZone: 'UTC' }).format(new Date(`${i.period}-15T12:00:00Z`)));
        if (!s.account || m.length === 0) return startGoal('saldo');
        return aside({ text: m.length === 1 ? `Es la de ${m[0]}.` : `Son ${toWords(m.length)}: ${new Intl.ListFormat('es').format(m)}.`, mood: 'attentive', asks: still });
      }
      case 'quien_es':
        return aside({ text: `Soy una asistente virtual, no una persona. ${offer}`, mood: 'warm', asks: offered });
      case 'espere':
        return aside({ text: 'Con calma, aquí le espero.', mood: 'warm', asks: still });
      case 'horario': {
        return menu(`Los asesores atienden ${speakSchedule(ctx.company.schedule)}. Yo estoy aquí siempre. ¿Le ayudo con algo?`);
      }
      case 'dato': {
        let d = h.digits ?? '';
        if (s.step === 'pedir_telefono' || (noted && d.length === PHONE_LENGTH)) {
          if (s.half && d.length === PHONE_LENGTH - s.half.length) d = s.half + d;
          delete s.half;
          if (d.length === 4) {
            s.half = d;
            return aside({ text: `Llevo ${d}. ¿Y los otros cuatro?`, speech: `Llevo ${spellDigits(d)}. ¿Y los otros cuatro?`, mood: 'attentive', personal: true });
          }
          if (d.length !== PHONE_LENGTH) return askPhone(`Necesito los ${toWords(PHONE_LENGTH)} números del teléfono. `);
          effects.push({ type: 'pedir_llamada', phone: d });
          return menu(`Anotado. Le van a llamar al ${d.slice(0, 4)}-${d.slice(4)}. ¿Le ayudo con algo más?`, { personal: true });
        }
        if (d.length === CODE_LENGTH) return startGoal(s.goal === null || s.goal === 'que_me_llamen' ? 'pagar' : s.goal, d);
        return s.step === 'ofrecer_pago' && s.account ? confirmPay(s.account) : askCode(`Escuché ${toWords(d.length)} números y son ${toWords(CODE_LENGTH)}. `, 'Dígamelo otra vez, o márquelo aquí.');
      }
      case 'si':
        if (s.asked === 'pagar') return charge();
        if (s.asked === 'falla') {
          effects.push({ type: 'reportar_falla' });
          if (s.account) s.reported = s.account.code;
          return menu('Ya quedó reportada la falla. Un técnico la va a revisar y le avisamos por teléfono. ¿Le ayudo con algo más?');
        }
        if (s.asked === 'ayuda') return human ? person() : askPhone('Claro. ');
        // Entre la pregunta y el "sí" se habló de otra cosa: se vuelve a preguntar.
        if ((s.step === 'ofrecer_pago' || s.step === 'confirmar_falla') && s.account) return s.step === 'ofrecer_pago' ? confirmPay(s.account) : presentAccount(s.account);
        if (s.step === 'algo_mas') return menu('Dígame, ¿con qué le ayudo?');
        return s.step === 'inicio' ? aside({ text: 'Dígame, ¿en qué le ayudo?', mood: 'warm' }) : again();
      case 'no':
      case 'detener':
        s.claims = false;
        // Dijo que no a la persona o a la llamada, no a lo demás.
        if (s.asked === 'ayuda' && s.step === 'pedir_codigo') return askCode('Está bien. ');
        if (s.asked === 'ayuda' && s.step === 'algo_mas') return menu('Está bien. ¿Le ayudo con algo más?');
        if (s.step === 'algo_mas') return bye();
        // Quizá no era su cuenta: la próxima vez se vuelve a pedir el código.
        if (s.step === 'ofrecer_pago') letGo();
        if (s.step === 'pedir_telefono' || s.step === 'ofrecer_pago' || s.step === 'confirmar_falla' || s.step === 'pedir_codigo') return menu('Está bien, no hay problema. ¿Le ayudo con algo más?');
        return menu('Está bien. Dígame con qué le puedo ayudar.');
      case 'adios':
        return bye();
      case 'gracias':
        return s.step === 'algo_mas' ? bye() : aside({ text: 'Con mucho gusto.', mood: 'joy', asks: still });
      case 'repetir':
        return again();
      case 'saludo':
        return s.step === 'inicio' || !s.last ? done({ text: '¡Hola! Dígame, ¿en qué le ayudo?', mood: 'warm', choices: [PAY, OUTAGE, ...help] }) : again();
      case 'pregunta':
        if (h.answer) {
          // Un dato deja en pie la pregunta de antes; un ofrecimiento no: el "sí" sería a eso y no al cobro.
          const offers = /\?|\bsi (prefiere|quiere|gusta|desea)\b/i.test(h.answer);
          return aside({ text: h.answer, mood: 'warm', asks: !offers ? still : /asesor|persona|alguien/i.test(h.answer) ? offered : null, ...(h.answer.length > FITS ? alone(h.answer.length) : {}) });
        }
        s.unclear = (s.unclear ?? 0) + 1;
        if (s.unclear < 2) return aside({ text: 'Disculpe, no le entendí bien. ¿Me lo dice de otra forma?', mood: 'concerned', asks: still });
        return aside({ text: `Disculpe, no le estoy entendiendo. Puede tocar una opción. ${offer}`, mood: 'concerned', asks: offered });
    }
  }
}
