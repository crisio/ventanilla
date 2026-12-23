/**
 * De texto en español a movimientos de boca. Funciones puras: no tocan ni el
 * audio ni el DOM, así que se prueban solas.
 *
 *   textToVisemes   ortografía -> visemas con tiempos a ritmo natural
 *   fitToDuration   estira la línea de tiempo a una duración dada
 *   fitToEnvelope   la ajusta a la voz real usando sus silencios
 *   sampleVisemes   pesos de cada visema en un instante, con coarticulación
 */

export const VISEMES = [
  'sil', 'PP', 'FF', 'TH', 'DD', 'KK', 'CH', 'SS', 'nn', 'RR', 'aa', 'E', 'I', 'O', 'U',
] as const;
export type Viseme = (typeof VISEMES)[number];

export interface VisemeEvent {
  viseme: Viseme;
  /** Segundos. */
  start: number;
  end: number;
  /** Fuerza de la articulación, 0–1. */
  weight: number;
  /** Vocal de la sílaba tónica de una palabra con contenido. */
  stressed: boolean;
}

export interface TimelinePause {
  start: number;
  end: number;
  /** Signo que la causó; '' si no hay (final del texto). */
  mark: string;
}

export interface VisemeTimeline {
  events: VisemeEvent[];
  pauses: TimelinePause[];
  duration: number;
}

/** Ritmo de una persona que atiende con calma, contando letras y espacios. */
export const CHARS_PER_SECOND = 14.6;

const PAUSES: Record<string, number> = {
  ',': 0.2, ';': 0.28, ':': 0.28, '.': 0.42, '?': 0.42, '!': 0.38, '…': 0.5, '—': 0.24, '–': 0.24, '(': 0.14, ')': 0.14, '\n': 0.42,
};

// ---------------------------------------------------------------- números

const UNITS = [
  'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós',
  'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
];

export function numberToWords(n: number): string {
  if (n < 30) return UNITS[n] ?? '';
  if (n < 100) {
    const u = n % 10;
    return `${TENS[Math.floor(n / 10)]}${u ? ` y ${UNITS[u]}` : ''}`;
  }
  if (n === 100) return 'cien';
  if (n < 1000) {
    const r = n % 100;
    return `${HUNDREDS[Math.floor(n / 100)]}${r ? ` ${numberToWords(r)}` : ''}`;
  }
  if (n < 1_000_000) {
    const k = Math.floor(n / 1000);
    const r = n % 1000;
    return `${k === 1 ? '' : `${numberToWords(k)} `}mil${r ? ` ${numberToWords(r)}` : ''}`;
  }
  const m = Math.floor(n / 1_000_000);
  const r = n % 1_000_000;
  return `${m === 1 ? 'un millón' : `${numberToWords(m)} millones`}${r ? ` ${numberToWords(r)}` : ''}`;
}

/** Los códigos y teléfonos se leen dígito a dígito; las cantidades, enteras. */
function expandNumbers(text: string): string {
  return text
    .replace(/%/g, ' por ciento')
    .replace(/(^|[\s(¡¿])(?:L\.?|Lps\.?)\s?(\d[\d,]*(?:\.\d+)?)/g, '$1$2 lempiras')
    .replace(/\d[\d,]*(?:\.\d+)?/g, (raw) => {
      const [whole = '', cents] = raw.replace(/,/g, '').split('.');
      const read =
        whole.length > 6 || (whole.length > 1 && whole.startsWith('0'))
          ? [...whole].map((d) => UNITS[Number(d)]).join(' ')
          : numberToWords(Number(whole));
      return cents && Number(cents) ? `${read} con ${numberToWords(Number(cents))}` : read;
    });
}

// ---------------------------------------------------------------- ortografía -> fonemas

interface Phone {
  viseme: Viseme;
  /** Duración relativa en segundos a ritmo natural. */
  dur: number;
  weight: number;
  vowel: boolean;
  stressed: boolean;
}

const VOWEL: Record<string, Viseme> = {
  a: 'aa', á: 'aa', e: 'E', é: 'E', i: 'I', í: 'I', o: 'O', ó: 'O', u: 'U', ú: 'U', ü: 'U',
};
const isVowel = (c: string | undefined): boolean => c !== undefined && c in VOWEL;
const isFront = (c: string | undefined): boolean => c !== undefined && 'eéií'.includes(c);
const isWeak = (c: string): boolean => 'iuü'.includes(c);

/** Palabras sin acento propio en la frase: no llevan énfasis. */
const CLITICS = new Set(
  'a al ante con de del el en la las le les lo los me mi mis nos o para pero por que se si sin su sus te tu tus un una unos unas u y e ni como cuando donde es ya'.split(' '),
);

/** Núcleos silábicos de la palabra: índices de letra de cada vocal principal. */
function nuclei(word: string): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < word.length) {
    const c = word[i] as string;
    if (!isVowel(c) || isSilentU(word, i)) {
      // La y final o sola suena como i.
      if (c === 'y' && !isVowel(word[i + 1]) && !isVowel(word[i - 1])) out.push(i);
      i++;
      continue;
    }
    // Un grupo de vocales forma una sola sílaba mientras haya una débil sin tilde de por medio.
    let main = i;
    let j = i + 1;
    while (j < word.length && isVowel(word[j])) {
      const p = word[j - 1] as string;
      const v = word[j] as string;
      if (!isWeak(p) && !isWeak(v)) break;
      if (isWeak(word[main] as string)) main = j;
      j++;
    }
    out.push(main);
    i = j;
  }
  return out;
}

function isSilentU(word: string, i: number): boolean {
  if (word[i] !== 'u') return false;
  const p = word[i - 1];
  return (p === 'q' || p === 'g') && isFront(word[i + 1]);
}

function stressedIndex(word: string): number {
  const accent = word.search(/[áéíóú]/);
  if (accent >= 0) return accent;
  const n = nuclei(word);
  if (n.length === 0) return -1;
  const last = word[word.length - 1] as string;
  const llana = isVowel(last) || last === 'n' || last === 's';
  return n[llana && n.length > 1 ? n.length - 2 : n.length - 1] ?? -1;
}

/** Convierte una palabra (minúsculas, solo letras). `next` es la primera letra de la que sigue sin pausa. */
function wordPhones(word: string, next: string | undefined): Phone[] {
  const out: Phone[] = [];
  const main = new Set(nuclei(word));
  const strong = CLITICS.has(word) ? -1 : stressedIndex(word);
  const push = (viseme: Viseme, dur: number, weight = 1) =>
    out.push({ viseme, dur, weight, vowel: false, stressed: false });
  for (let i = 0; i < word.length; i++) {
    const c = word[i] as string;
    const n = word[i + 1];
    const p = word[i - 1];
    if (isVowel(c)) {
      if (isSilentU(word, i)) continue;
      const stressed = i === strong;
      const nucleus = main.has(i);
      out.push({
        viseme: VOWEL[c] as Viseme,
        dur: nucleus ? (stressed ? 0.118 : 0.082) : 0.05,
        weight: nucleus ? (stressed ? 1 : 0.8) : 0.65,
        vowel: true,
        stressed,
      });
      continue;
    }
    const between = isVowel(p) && isVowel(n);
    switch (c) {
      case 'p': push('PP', 0.075); break;
      case 'm': push('PP', 0.078); break;
      case 'b':
      case 'v': push('PP', between ? 0.055 : 0.07); break;
      case 'f': push('FF', 0.085); break;
      case 'c':
        if (n === 'h') { push('CH', 0.095); i++; }
        else if (isFront(n)) push('SS', 0.085);
        else push('KK', 0.062);
        break;
      case 'z':
      case 's': push('SS', n === undefined ? 0.095 : 0.082); break;
      case 'q':
      case 'k': push('KK', 0.062); break;
      case 'g':
      case 'j': push('KK', c === 'j' || isFront(n) ? 0.08 : 0.055); break;
      case 'd': between ? push('TH', 0.048, 0.7) : push('DD', 0.055); break;
      case 't': push('DD', 0.062); break;
      case 'l':
        // «ll» e «y» son la misma palatal en Honduras.
        if (n === 'l') { push('I', 0.062, 0.8); i++; }
        else push('nn', 0.052);
        break;
      case 'y':
        if (isVowel(n)) push('I', 0.062, 0.8);
        else out.push({ viseme: 'I', dur: isVowel(p) ? 0.055 : 0.075, weight: 0.75, vowel: true, stressed: false });
        break;
      case 'n': {
        // Ante bilabial la n se pronuncia m: «enviar», «un pago».
        const after = n ?? next;
        if (after !== undefined && 'bvpm'.includes(after)) push('PP', 0.05);
        else push('nn', 0.055);
        break;
      }
      case 'ñ': push('nn', 0.06); push('I', 0.035, 0.6); break;
      case 'r':
        if (n === 'r') { push('RR', 0.095); i++; }
        else if (i === 0 || p === 'n' || p === 'l' || p === 's') push('RR', 0.09);
        else push('RR', 0.036, 0.7);
        break;
      case 'x':
        if (/^(méxi|mexi|oaxa|texa)/.test(word)) push('KK', 0.08);
        else if (i === 0) push('SS', 0.08);
        else { push('KK', 0.04, 0.8); push('SS', 0.07); }
        break;
      case 'w': push('U', 0.05, 0.8); break;
      default: break; // h muda y todo lo que no sea letra
    }
  }
  return out;
}

export function textToVisemes(text: string): VisemeTimeline {
  const clean = expandNumbers(text.normalize('NFC')).toLowerCase().replace(/\.{2,}/g, '…');
  const tokens = clean.match(/[a-záéíóúüñ]+|[,;:.?!…—–()\n]/g) ?? [];
  const events: VisemeEvent[] = [];
  const pauses: TimelinePause[] = [];

  // Primero a duraciones sueltas; luego se calibra el conjunto al ritmo objetivo.
  type Item = { phones: Phone[] } | { pause: number; mark: string };
  const items: Item[] = [];
  let chars = 0;
  let raw = 0;
  tokens.forEach((tok, k) => {
    const gap = PAUSES[tok];
    if (gap !== undefined) {
      const last = items[items.length - 1];
      if (!last) return;
      if ('pause' in last) {
        if (gap > last.pause) Object.assign(last, { pause: gap, mark: tok });
      } else items.push({ pause: gap, mark: tok });
      return;
    }
    const follow = tokens[k + 1];
    const phones = wordPhones(tok, follow !== undefined && PAUSES[follow] === undefined ? follow[0] : undefined);
    if (phones.length === 0) return;
    items.push({ phones });
    chars += tok.length + 1;
    raw += phones.reduce((s, ph) => s + ph.dur, 0);
  });
  // La pausa final no se dice: solo cierra la boca.
  const tail = items[items.length - 1];
  if (tail && 'pause' in tail) items.pop();

  const scale = raw > 0 ? chars / CHARS_PER_SECOND / raw : 1;
  let t = 0;
  items.forEach((it, k) => {
    if ('pause' in it) {
      pauses.push({ start: t, end: t + it.pause, mark: it.mark });
      t += it.pause;
      return;
    }
    // Antes de una pausa la última sílaba se alarga.
    const following = items[k + 1];
    const closing = !following || 'pause' in following;
    it.phones.forEach((ph, j) => {
      const stretch = closing && j >= it.phones.length - 2 ? 1.22 : 1;
      const d = ph.dur * scale * stretch;
      events.push({ viseme: ph.viseme, start: t, end: t + d, weight: ph.weight, stressed: ph.stressed });
      t += d;
    });
  });
  return { events, pauses, duration: t };
}

// ---------------------------------------------------------------- ajuste a la voz real

function remap(tl: VisemeTimeline, map: (t: number) => number, duration: number): VisemeTimeline {
  return {
    events: tl.events.map((e) => ({ ...e, start: map(e.start), end: map(e.end) })),
    pauses: tl.pauses.map((p) => ({ ...p, start: map(p.start), end: map(p.end) })),
    duration,
  };
}

export function fitToDuration(tl: VisemeTimeline, duration: number): VisemeTimeline {
  if (tl.duration <= 0) return { events: [], pauses: [], duration };
  const k = duration / tl.duration;
  return remap(tl, (t) => t * k, duration);
}

export interface Envelope {
  /** Energía por ventana, normalizada 0–1. */
  values: Float32Array;
  /** Segundos por ventana. */
  hop: number;
}

/** Tramos con voz: [inicio, fin] en segundos. Une huecos cortos (oclusivas) y descarta chasquidos. */
export function voicedSegments(env: Envelope, threshold = 0.07, minGap = 0.13, minLength = 0.05): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  const n = env.values.length;
  for (let i = 0; i <= n; i++) {
    const on = i < n && (env.values[i] ?? 0) > threshold;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      const seg: [number, number] = [start * env.hop, i * env.hop];
      const prev = out[out.length - 1];
      if (prev && seg[0] - prev[1] < minGap) prev[1] = seg[1];
      else out.push(seg);
      start = -1;
    }
  }
  return out.filter(([a, b]) => b - a >= minLength);
}

/**
 * Coloca los visemas sobre la voz. Los silencios del audio se emparejan, en
 * orden, con los signos de puntuación más cercanos; entre ancla y ancla el
 * texto se reparte proporcionalmente por el tiempo con voz.
 */
export function fitToEnvelope(tl: VisemeTimeline, env: Envelope, duration: number): VisemeTimeline {
  const segs = voicedSegments(env);
  if (segs.length === 0 || tl.events.length === 0) return fitToDuration(tl, duration);

  // Tiempo «hablado» acumulado en el texto (sin pausas) y en el audio (sin silencios).
  const spokenAt = (t: number) => {
    let s = t;
    for (const p of tl.pauses) s -= Math.min(Math.max(t - p.start, 0), p.end - p.start);
    return s;
  };
  const totalText = spokenAt(tl.duration);
  const totalAudio = segs.reduce((s, [a, b]) => s + b - a, 0);
  const textCuts = tl.pauses.map((p) => spokenAt(p.start) / totalText);
  const audioCuts: number[] = [];
  let acc = 0;
  for (let i = 0; i < segs.length - 1; i++) {
    const [a, b] = segs[i] as [number, number];
    acc += b - a;
    audioCuts.push(acc / totalAudio);
  }

  // Emparejamiento monótono de costo mínimo (programación dinámica).
  const n = textCuts.length;
  const m = audioCuts.length;
  const SKIP = 0.07;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue;
      let best = Infinity;
      if (i > 0) best = Math.min(best, (cost[i - 1]?.[j] ?? 0) + SKIP);
      if (j > 0) best = Math.min(best, (cost[i]?.[j - 1] ?? 0) + SKIP * 0.6);
      if (i > 0 && j > 0) {
        best = Math.min(best, (cost[i - 1]?.[j - 1] ?? 0) + Math.abs((textCuts[i - 1] ?? 0) - (audioCuts[j - 1] ?? 0)));
      }
      (cost[i] as Float64Array)[j] = best;
    }
  }
  const anchors: [number, number][] = [[1, 1]];
  for (let i = n, j = m; i > 0 && j > 0; ) {
    const here = cost[i]?.[j] ?? 0;
    const d = Math.abs((textCuts[i - 1] ?? 0) - (audioCuts[j - 1] ?? 0));
    if (Math.abs(here - ((cost[i - 1]?.[j - 1] ?? 0) + d)) < 1e-9) {
      anchors.push([textCuts[i - 1] ?? 0, audioCuts[j - 1] ?? 0]);
      i--;
      j--;
    } else if (Math.abs(here - ((cost[i - 1]?.[j] ?? 0) + SKIP)) < 1e-9) i--;
    else j--;
  }
  anchors.push([0, 0]);
  anchors.reverse();

  const warp = (f: number) => {
    for (let k = 1; k < anchors.length; k++) {
      const [t0, a0] = anchors[k - 1] as [number, number];
      const [t1, a1] = anchors[k] as [number, number];
      if (f <= t1 + 1e-9) return t1 - t0 < 1e-9 ? a1 : a0 + ((f - t0) / (t1 - t0)) * (a1 - a0);
    }
    return 1;
  };
  /** `late`: si cae justo en un corte, toma el inicio del tramo siguiente en vez del final del anterior. */
  const place = (t: number, late: boolean) => {
    let left = warp(spokenAt(t) / totalText) * totalAudio;
    for (let i = 0; i < segs.length; i++) {
      const [a, b] = segs[i] as [number, number];
      const len = b - a;
      const last = i === segs.length - 1;
      if (last || (late ? left < len - 1e-6 : left <= len + 1e-6)) return a + Math.min(left, len);
      left -= len;
    }
    return duration;
  };
  return {
    events: tl.events
      .map((e) => {
        const start = place(e.start, true);
        const end = Math.max(start + 0.012, place(e.end, false));
        // Un sonido partido por un silencio se queda en el tramo donde empieza.
        const seg = segs.find(([a, b]) => start >= a - 1e-6 && start <= b + 1e-6);
        return { ...e, start, end: seg ? Math.max(start + 0.012, Math.min(end, seg[1])) : end };
      }),
    pauses: segs.slice(1).map(([a], i) => ({ start: (segs[i] as [number, number])[1], end: a, mark: '' })),
    duration,
  };
}

// ---------------------------------------------------------------- coarticulación

/** Cuánto se adelanta la boca al sonido y cuánto tarda en soltarlo, en segundos. */
const ANTICIPATION: Record<'vowel' | 'closure' | 'consonant', [number, number]> = {
  vowel: [0.08, 0.09],
  closure: [0.06, 0.045],
  consonant: [0.065, 0.06],
};
/** Dominio: qué tanto se impone cada visema a sus vecinos. */
const DOMINANCE: Partial<Record<Viseme, number>> = {
  aa: 1, E: 0.9, I: 0.85, O: 1.1, U: 1.15, FF: 1.5, CH: 1.15, SS: 0.8, TH: 0.75, DD: 0.65, KK: 0.5, nn: 0.6, RR: 0.6,
};
const VOWELS = new Set<Viseme>(['aa', 'E', 'I', 'O', 'U']);

const bump = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * Pesos de los 15 visemas en el instante `t` (mismo orden que `VISEMES`).
 * Los vecinos se solapan; una bilabial manda sobre todos y cierra del todo.
 */
export function sampleVisemes(tl: VisemeTimeline, t: number, out: Float32Array): Float32Array {
  out.fill(0);
  let sum = 0;
  let closure = 0;
  // Las líneas de tiempo son cortas (una frase); se busca el primer evento que aún influye.
  const ev = tl.events;
  let lo = 0;
  let hi = ev.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ev[mid] as VisemeEvent).end + 0.1 < t) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < ev.length; i++) {
    const e = ev[i] as VisemeEvent;
    if (e.start - 0.1 > t) break;
    const kind = e.viseme === 'PP' ? 'closure' : VOWELS.has(e.viseme) ? 'vowel' : 'consonant';
    const [ahead, after] = ANTICIPATION[kind];
    // El cierre ya está completo cuando empieza el sonido; la vocal llega a su tope un poco después.
    const full = kind === 'closure' ? e.start : e.start + Math.min(0.035, (e.end - e.start) * 0.35);
    const rise = bump((t - (e.start - ahead)) / (full - e.start + ahead));
    const hold = Math.max(full, e.end - (kind === 'vowel' ? 0.02 : 0));
    const fall = 1 - bump((t - hold) / (after + e.end - hold));
    const w = Math.min(rise, fall);
    if (w <= 0) continue;
    if (kind === 'closure') {
      closure = Math.max(closure, w);
      continue;
    }
    const v = w * e.weight * (DOMINANCE[e.viseme] ?? 1);
    const k = VISEMES.indexOf(e.viseme);
    out[k] = Math.max(out[k] ?? 0, v);
  }
  for (const v of out) sum += v;
  // Suma acotada: dos vocales vecinas se reparten la boca en vez de sumarse.
  const norm = (1 - closure) / Math.max(1, sum);
  for (let k = 0; k < out.length; k++) out[k] = (out[k] ?? 0) * norm;
  out[1] = closure;
  out[0] = Math.max(0, 1 - closure - Math.min(1, sum) * (1 - closure));
  return out;
}

/** Tamaño de arreglo que espera `sampleVisemes`. */
export const VISEME_COUNT = VISEMES.length;
