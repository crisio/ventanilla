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

/** Cómo se dice en voz alta lo que en la pantalla va abreviado. "ASI" se lee como palabra: «así». */
export function aloud(text: string): string {
  return text
    .replace(/[«»]/g, '')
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

/**
 * Saca los dígitos de algo dicho en voz alta. La gente dicta un código de mil
 * maneras: "uno cero cero dos", "diez cero dos", "mil dos", "10 02", "doble cero".
 */
export function digitsFromSpeech(text: string): string {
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
