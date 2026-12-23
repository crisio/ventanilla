import type { Persona } from '@ventanilla/core';

/**
 * Mientras no hay retrato, un dibujo que sigue lo que la persona va escribiendo.
 * Entiende colores, cabello y barba; lo que no entiende lo deja como estaba.
 */

type Hair = 'recogido' | 'trenza' | 'rizado' | 'suelto' | 'corto' | 'calvo';
export interface Sketch {
  skin: [string, string];
  hair: string;
  style: Hair;
  beard: boolean;
  moustache: boolean;
  lines: boolean;
  /** Lo de encima, si hay saco o chaleco; si no, la camisa. */
  coat: string | null;
  shirt: string;
  wall: string;
}

const COLORS: [RegExp, string][] = [
  [/azul (marino|oscuro|noche)/, '#22336f'], [/celeste|azul (claro|cielo)/, '#a9c8ee'], [/anil/, '#3157c9'], [/azul/, '#3a62cf'],
  [/verde (oscuro|botella)/, '#0b6e54'], [/verde (claro|menta|agua)/, '#9ccdb8'], [/turquesa/, '#4bb0ab'], [/verde/, '#2f8f70'],
  [/crema|marfil|hueso|beige|arena/, '#efe3c8'], [/blanc/, '#f4f3ec'],
  [/amarillo (suave|claro)/, '#ffdf85'], [/ocre|mostaza|amarill|dorad/, '#f0bd57'], [/naranja|anaranjad/, '#e08a45'], [/teja|terracota|ladrillo/, '#c4674c'], [/vino|corinto|burdeos/, '#8a2d3c'], [/roj/, '#b83a32'],
  [/rosad|rosa\b|palo de rosa/, '#e2ab9d'], [/lila|morad|violeta/, '#8d78b8'], [/gris claro/, '#d3daea'], [/gris/, '#8f9aab'], [/negr/, '#2b2d42'], [/cafe|marron/, '#7a5640'],
];
const SKINS: [RegExp, [string, string]][] = [
  [/negr|oscur|garifun|afro/, ['#7d4f34', '#5f3a25']], [/(morena|triguena|canela) clara/, ['#d6a57c', '#b7835c']],
  [/triguen|canela/, ['#c68a5f', '#a56b45']], [/moren/, ['#ab7450', '#8a5839']], [/clar|blanc/, ['#ecc3a5', '#cf9d7c']],
];
const HAIRS: [RegExp, string][] = [
  [/algunas canas/, '#45434f'], [/entrecan/, '#77737a'], [/canos|canas|gris|blanc|plat/, '#c9c8c6'], [/rubi|castano claro/, '#a9793f'], [/castano oscuro/, '#38241b'], [/castano|cafe/, '#55361f'], [/rojiz|pelirroj/, '#8a4326'], [/negr/, '#1f1a2c'],
];

const plain = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const pick = <T,>(list: [RegExp, T][], text: string): T | null => list.find(([re]) => re.test(text))?.[1] ?? null;
/** Lo que dice de una cosa: desde que la nombra hasta la coma. */
const about = (text: string, what: RegExp): string => new RegExp(`(?:${what.source})[^,.;]*`).exec(text)?.[0] ?? '';

export function sketchOf(p: Persona): Sketch {
  const look = plain(p.look);
  const hairText = about(look, /cabello|pelo|calv/);
  const style: Hair = /calv|rapad/.test(hairText) ? 'calvo'
    : /trenz/.test(hairText) ? 'trenza'
    : /recogid|mono|cola/.test(hairText) ? 'recogido'
    : /rizad|crespo|colocho|afro/.test(hairText) ? 'rizado'
    : /corto/.test(hairText) ? 'corto'
    : /suelto|largo|hombros|melena/.test(hairText) || p.gender === 'mujer' ? 'suelto' : 'corto';
  const garments = plain(p.clothes).split(/,| y | con | sobre /);
  const coat = garments.find((g) => /saco|chaqueta|blazer|chaleco|sueter|cardigan|chumpa/.test(g));
  const shirt = garments.find((g) => g !== coat && /camis|blusa|polo|vestido|cuello/.test(g)) ?? (coat ? '' : garments[0] ?? '');
  return {
    skin: pick(SKINS, about(look, /piel|tez/)) ?? pick(SKINS.slice(1, 4), look) ?? ['#cf9a6f', '#ae774f'],
    hair: pick(HAIRS, hairText) ?? (p.age >= 60 ? '#c9c8c6' : '#1f1a2c'),
    style,
    beard: /barba/.test(look) && !/sin barba/.test(look),
    moustache: /bigote/.test(look) && !/sin bigote/.test(look),
    lines: p.age >= 50,
    coat: coat ? pick(COLORS, coat) ?? '#3a62cf' : null,
    shirt: pick(COLORS, shirt) ?? (coat ? '#f4f3ec' : '#3a62cf'),
    wall: pick(COLORS, plain(p.wall)) ?? '#dfe7fb',
  };
}

const shade = (c: string, pct = 78): string => `color-mix(in oklab, ${c} ${pct}%, #0a1444)`;

/** `busto` recorta cabeza y hombros, para las sugerencias. */
export function Drawing({ persona, busto = false }: { persona: Persona; busto?: boolean }) {
  const s = sketchOf(persona);
  const [skin, dark] = s.skin;
  const ink = '#1f1a2c';
  const outer = s.coat ?? s.shirt;
  return (
    <svg class="dibujo" viewBox={busto ? '92 142 176 176' : '0 0 360 640'} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="360" height="640" style={{ fill: `color-mix(in oklab, ${s.wall} 80%, #fff)` }} />
      <path d="M0 0H200L0 330z" fill="#fff" opacity="0.16" />
      <g transform="translate(180 236) scale(1.42)">
        {/* cabello de atrás */}
        {s.style === 'recogido' && <circle cx="13" cy="-62" r="18" style={{ fill: s.hair }} />}
        {s.style === 'suelto' && <path d="M-38 -6C-48 -52 -20 -64 4 -62C34 -62 48 -40 40 -4C42 22 50 40 46 62C42 80 22 74 0 74C-22 74 -42 80 -46 62C-50 40 -40 22 -38 -6z" style={{ fill: shade(s.hair, 88) }} />}
        {s.style === 'rizado' && <path d="M-34 -52C-20 -76 26 -78 40 -50C58 -44 62 -16 54 2C64 20 58 46 44 54C24 62 -30 62 -46 52C-62 42 -62 18 -52 2C-62 -18 -54 -44 -34 -52z" style={{ fill: s.hair }} />}
        {s.style === 'trenza' && <path d="M30 0C48 30 44 60 50 86C52 102 34 104 36 88C32 62 30 40 22 24z" style={{ fill: s.hair }} />}
        <path d="M-15 24h30v46h-30z" fill={dark} />
        {/* ropa */}
        <path d="M-92 292C-98 152 -86 100 -24 66C-10 80 10 80 24 66C86 100 98 152 92 292z" style={{ fill: outer }} />
        <path d="M-92 292C-98 152 -86 100 -24 66C-22 70 -18 73 -14 75C-46 116 -54 190 -50 292z" style={{ fill: shade(outer) }} />
        <path d="M-66 292C-63 244 -65 206 -71 176M66 292C63 244 65 206 71 176" fill="none" style={{ stroke: shade(outer, 66) }} stroke-width="2" stroke-linecap="round" />
        {s.coat ? (
          <>
            <path d="M-25 62L-6 292H6L25 62L14 54H-14z" style={{ fill: s.shirt }} />
            <path d="M-25 62L-46 88L-29 100L-36 110L-4 292H-1L0 200z" style={{ fill: `color-mix(in oklab, ${s.coat} 84%, white)` }} />
            <path d="M25 62L46 88L29 100L36 110L4 292H1L0 200z" style={{ fill: `color-mix(in oklab, ${s.coat} 84%, white)` }} />
          </>
        ) : (
          <>
            <path d="M-24 60C-33 68 -37 80 -34 92L-4 80L0 100L4 80L34 92C37 80 33 68 24 60C12 76 -12 76 -24 60z" style={{ fill: `color-mix(in oklab, ${s.shirt} 82%, white)` }} />
            <path d="M0 100V292" style={{ stroke: shade(s.shirt, 70) }} stroke-width="2" />
          </>
        )}
        {/* cara */}
        <ellipse cx="-32" cy="2" rx="6.5" ry="10" fill={dark} />
        <ellipse cx="32" cy="2" rx="6.5" ry="10" fill={skin} />
        <path d="M-32 -12C-32 -46 32 -46 32 -12C32 14 25 30 13 39C6 44 -6 44 -13 39C-25 30 -32 14 -32 -12z" fill={skin} />
        <path d="M-32 -12C-32 -30 -24 -38 -12 -39C-20 -12 -19 18 -2 42C-7 42 -10 41 -13 39C-25 30 -32 14 -32 -12z" fill={dark} opacity="0.5" />
        {s.lines && <path d="M-24 6c-3 2 -5 3 -7 3M24 6c3 2 5 3 7 3M-15 13c-3 3 -4 6 -4 9M15 13c3 3 4 6 4 9" fill="none" stroke={dark} stroke-width="1.8" stroke-linecap="round" />}
        {s.beard && <path d="M-31 0C-30 30 -14 46 0 46C14 46 30 30 31 0C27 12 22 15 13 14C6 11 -6 11 -13 14C-22 15 -27 12 -31 0z" style={{ fill: s.hair }} />}
        <path d="M-21 -12C-17 -17 -11 -19 -6 -17M6 -17C11 -19 17 -17 21 -12" fill="none" style={{ stroke: s.hair }} stroke-width="3" stroke-linecap="round" />
        <g class="dibujo-ojos">
          <ellipse cx="-13" cy="-3" rx="3.4" ry="4.2" fill={ink} />
          <ellipse cx="13" cy="-3" rx="3.4" ry="4.2" fill={ink} />
          <circle cx="-11.8" cy="-4.6" r="1.2" fill="#fff" />
          <circle cx="14.2" cy="-4.6" r="1.2" fill="#fff" />
        </g>
        <path d="M2 -3C7 6 7 10 -1 11" fill="none" stroke={dark} stroke-width="2.6" stroke-linecap="round" />
        {s.moustache && <path d="M-15 21C-10 12 -3 13 0 15C3 13 10 12 15 21C9 18 4 19 0 19C-4 19 -9 18 -15 21z" style={{ fill: s.hair }} />}
        {/* labios juntos, como los pide la receta */}
        <path d="M-10 24C-4 27 4 27 10 24" fill="none" stroke={s.beard ? skin : shade('#b4574a', 92)} stroke-width="2.6" stroke-linecap="round" />
        {/* cabello de enfrente */}
        {(s.style === 'recogido' || s.style === 'trenza' || s.style === 'suelto') && <path d="M-34 4C-45 -40 -22 -60 4 -57C32 -58 45 -34 34 4C33 -10 28 -24 14 -34C-2 -22 -24 -22 -30 -12C-32 -6 -33 0 -34 4z" style={{ fill: s.hair }} />}
        {s.style === 'rizado' && <path d="M-35 0C-46 -34 -26 -58 -8 -56C6 -64 34 -56 38 -34C42 -22 38 -8 35 0C33 -14 27 -22 18 -28C10 -22 0 -28 -8 -24C-18 -28 -30 -18 -35 0z" style={{ fill: s.hair }} />}
        {s.style === 'corto' && <path d="M-34 0C-42 -44 -20 -62 6 -58C32 -58 42 -34 34 0C32 -12 29 -20 22 -27C6 -20 -12 -22 -24 -30C-31 -20 -32 -10 -34 0z" style={{ fill: s.hair }} />}
      </g>
    </svg>
  );
}
