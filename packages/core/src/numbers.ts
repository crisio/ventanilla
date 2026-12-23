/** Números en español: para que el avatar los diga bien y entienda cuando se los dicen. */

const UNITS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const TENS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

/** `apocope`: "veintiún mil", "un lempira". */
export function toWords(n: number, apocope = false): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) return String(n);
  if (n < 30) {
    if (apocope && n === 1) return 'un';
    if (apocope && n === 21) return 'veintiún';
    return UNITS[n]!;
  }
  if (n < 100) {
    const u = n % 10;
    const t = TENS[Math.floor(n / 10)]!;
    return u === 0 ? t : `${t} y ${apocope && u === 1 ? 'un' : UNITS[u]}`;
  }
  if (n === 100) return 'cien';
  if (n < 1000) {
    const r = n % 100;
    return HUNDREDS[Math.floor(n / 100)]! + (r ? ` ${toWords(r, apocope)}` : '');
  }
  const k = Math.floor(n / 1000);
  const r = n % 1000;
  return (k === 1 ? 'mil' : `${toWords(k, true)} mil`) + (r ? ` ${toWords(r, apocope)}` : '');
}

/** "1002" → "uno, cero, cero, dos" */
export function spellDigits(code: string): string {
  return [...code].map((c) => (/\d/.test(c) ? UNITS[Number(c)]! : c)).join(', ');
}

export function formatMoney(cents: number): string {
  const whole = Math.trunc(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `L ${whole}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
}

/** 89950 → "ochocientos noventa y nueve lempiras con cincuenta centavos" */
export function speakMoney(cents: number): string {
  const l = Math.trunc(cents / 100);
  const c = cents % 100;
  const head = `${toWords(l, true)} ${l === 1 ? 'lempira' : 'lempiras'}`;
  return c ? `${head} con ${toWords(c, true)} ${c === 1 ? 'centavo' : 'centavos'}` : head;
}

/**
 * Cómo se dice en voz alta lo que en la pantalla va abreviado. "ASI" se lee como palabra: «así».
 * Los teléfonos van número por número, con un respiro a la mitad para poder apuntarlos.
 */
export function aloud(text: string): string {
  return text
    .replace(/[«»]/g, '')
    .replace(/\b(\d{4})-(\d{4})\b/g, (_, a: string, b: string) => `${spellDigits(a)}. ${spellDigits(b)}`)
    .replace(/(?<=\p{L})\+/gu, ' plus')
    .replace(/\bIP\b/g, 'i pe')
    .replace(/\basi\.hn\b/gi, 'así punto hache ene')
    .replace(/\bASI\b/g, 'Así')
    .replace(/\bL\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?!\d)/g, (_, whole: string, cents?: string) => speakMoney(Number(whole.replace(/,/g, '')) * 100 + Number(cents ?? 0)))
    .replace(/\bMbps\b/g, 'megas');
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ñ/g, '\u0001')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0001/g, 'ñ')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const W = new Map<string, number>();
UNITS.forEach((w, i) => W.set(normalize(w), i));
W.set('un', 1).set('una', 1).set('veintiun', 21);
const T = new Map(TENS.map((w, i) => [w, i * 10] as const).filter(([w]) => w));
const H = new Map(HUNDREDS.map((w, i) => [w, i * 100] as const).filter(([w]) => w));
H.set('cien', 100);

const SAID = [...W.keys(), ...T.keys(), ...H.keys(), 'mil'].join('|');
const NUMBER = `(?:\\d+(?: 000)?|(?:${SAID})(?: (?:y|${SAID}))*)`;
/** "Quinientos megas", "un giga", "1,000 Mbps". */
const MEGAS = new RegExp(`\\b(${NUMBER}) ?(?:de )?(?:mega(?:s|bits?|bytes?)?|mbps|mb|(gigas?))\\b`, 'g');
/** "El plan de quinientos", "¿y el de mil?": sin decir megas, solo vale un número redondo. */
const PLAN_OF = new RegExp(`\\b(?:(?:el|al|del|uno|otro) de|plan(?:es)?(?: de| del)?) (${NUMBER})\\b(?! (?:\\d|y |(?:${SAID})\\b))`, 'g');

/** "Lempira" con "de" es el departamento: "es el mil dos, de Lempira". */
const COIN = '(?:lempir(?:it)?as?|lemps?|lps?|l|pes(?:o|ito)s?|centavos?)';
const FIGURES = '(?:[1-9]\\d{0,2}(?:[.,]\\d{3})+|\\d+)(?:[.,]\\d{1,2})?';
/** "L 1,500.00", "Lps. 500". */
const CASH_BEFORE = new RegExp(`(?<![\\p{L}\\p{N}])l(?:ps?)?\\.?\\s*${FIGURES}(?:\\s+mil)?(?![\\p{L}\\p{N}])`, 'giu');
/** "1,500.00 lempiras", "500L". */
const CASH_AFTER = new RegExp(`(?<![\\p{L}\\p{N}])${FIGURES}\\s*${COIN}(?![\\p{L}\\p{N}])`, 'giu');
/** "Mil quinientos lempiras", "2 mil pesos", "mil y pico de lempiras": todos los números que van pegados a la moneda. */
const CASH = new RegExp(`\\b((?:(?:\\d+|y|doble|triple|${SAID}) )+)(?:y pico (?:de )?)?${COIN}\\b`, 'g');
const TO_99 = `(?:(?:veinte|${[...T.keys()].join('|')})(?: y [a-z]+)?|${[...W.keys()].join('|')})`;
const TO_999 = `(?:(?:${[...H.keys()].join('|')})(?: ${TO_99})?|${TO_99})`;
/** Una sola cantidad: "mil quinientos" lo es; "mil dos quinientos", no. */
const AMOUNT = new RegExp(`^(?:\\d+|(?:(?:\\d{1,3}|${TO_999}) )?mil(?:(?: y)? ${TO_999})?|${TO_999})$`);

/** Lo que queda al quitar el dinero. Dicho de un tirón, "uno cero cero dos mil lempiras" es el 1002 y mil lempiras. */
function beforeCash(run: string): string {
  const w = run.trim().split(' ');
  /** Lo que iría antes, de la cantidad más larga a la más corta. No se parte "cuarenta y | cinco". */
  const rests = w.flatMap((_, i) => (AMOUNT.test(w.slice(i).join(' ')) && !/\b(veinte|\w+enta) y$/.test(w.slice(0, i).join(' ')) ? [w.slice(0, i).join(' ')] : []));
  return rests[0] === '' ? '' : (rests.findLast((r) => joined(r).length === 4) ?? rests[0] ?? run);
}

/** Aparta la velocidad de un plan y el dinero de lo demás que se dijo: ni 500 megas ni mil lempiras son un código. */
function apart(text: string): { megas: number | null; cash: boolean; rest: string } {
  let megas: number | null = null;
  let cash = false;
  const paid = (rest = ''): string => {
    cash = true;
    return `${rest} | `;
  };
  // Una coma separa: "es el mil dos, quinientos megas".
  const rest = text.replace(CASH_BEFORE, () => paid()).replace(CASH_AFTER, () => paid())
    .split(/[^\p{L}\p{N}]+(?=\s|$)/u).map(normalize).join(' | ')
    .replace(CASH, (_, run: string) => paid(beforeCash(run)))
    .replace(MEGAS, (_, n: string, giga?: string) => {
      megas = (Number(joined(n)) || 1) * (giga ? 1000 : 1); // "un" suelto no suma: es el 1 de "un giga"
      return '|';
    })
    .replace(PLAN_OF, (all: string, n: string) => {
      const v = Number(joined(n));
      if (v < 50 || v > 1000 || v % 50 !== 0) return all;
      megas ??= v;
      return '|';
    });
  return { megas, cash, rest: rest.replace(/\|/g, ' ') };
}

/** Los megas del plan del que habla, si los dijo: "¿cuánto cuesta el de quinientos?" → 500. */
export const megasFromSpeech = (text: string): number | null => apart(text).megas;

/**
 * Saca los dígitos de algo dicho en voz alta. La gente dicta un código de mil
 * maneras: "uno cero cero dos", "diez cero dos", "mil dos", "10 02", "doble cero".
 * La velocidad de un plan y el dinero no cuentan.
 */
export const digitsFromSpeech = (text: string): string => joined(apart(text).rest);

/** ¿Dijo una cantidad de dinero? "Solo ando mil lempiras", "L 500". */
export const saysMoney = (text: string): boolean => apart(text).cash;

function joined(text: string): string {
  const tk = normalize(text).split(' ').filter(Boolean);
  let i = 0;
  let out = '';

  const below100 = (): number | null => {
    const w = tk[i];
    if (w === undefined) return null;
    const ten = T.get(w);
    if (ten !== undefined) {
      i++;
      const u = tk[i] === 'y' ? W.get(tk[i + 1] ?? '') : undefined;
      if (u !== undefined && u > 0 && u < 10) {
        i += 2;
        return ten + u;
      }
      return ten;
    }
    // "veinte y cinco": así lo escriben a veces los reconocedores de voz
    if (w === 'veinte' && tk[i + 1] === 'y') {
      const u = W.get(tk[i + 2] ?? '');
      if (u !== undefined && u > 0 && u < 10) {
        i += 3;
        return 20 + u;
      }
    }
    const u = W.get(w);
    if (u === undefined) return null;
    i++;
    return u;
  };

  const below1000 = (): number | null => {
    const h = H.get(tk[i] ?? '');
    if (h === undefined) return below100();
    i++;
    if (tk[i] === 'cero') return h;
    return h + (below100() ?? 0);
  };

  while (i < tk.length) {
    const w = tk[i]!;
    if (/^\d+$/.test(w)) {
      out += w;
      i++;
      continue;
    }
    if (w === 'doble' || w === 'triple') {
      const d = /^\d$/.test(tk[i + 1] ?? '') ? Number(tk[i + 1]) : W.get(tk[i + 1] ?? '');
      if (d !== undefined && d < 10) {
        out += String(d).repeat(w === 'doble' ? 2 : 3);
        i += 2;
        continue;
      }
    }
    let n: number | null = null;
    if (w === 'mil') n = 1;
    else {
      // "un"/"una" suelto casi siempre es artículo ("tengo una factura")
      if ((w === 'un' || w === 'una') && tk[i + 1] !== 'mil') {
        i++;
        continue;
      }
      n = below1000();
    }
    if (n === null) {
      i++;
      continue;
    }
    if (tk[i] === 'mil' && n > 0) {
      i++;
      // "mil cero dos" es 1002, no mil y luego otros dos números.
      while (tk[i] === 'cero') i++;
      n = n * 1000 + (below1000() ?? 0);
    }
    out += String(n);
  }
  return out;
}
