import { DEFAULT_PERSONA, FILMING, filmingCents, FRAME, portraitPrompt, SHOT_LIST, shotOf, shotPrompt, type HumanPack, type HumanProject, type Persona, type ShotId, type TakeStatus } from '@ventanilla/core';
import { plural } from './words.ts';

/** Lo que el creador de rostros dice y calcula. Funciones puras, para poder probarlas. */

export const ESSENTIAL: readonly ShotId[] = SHOT_LIST.filter((s) => s.essential).map((s) => s.id);
export const EXTRA: readonly ShotId[] = SHOT_LIST.filter((s) => !s.essential).map((s) => s.id);

export const SUGGESTIONS: readonly Persona[] = [
  DEFAULT_PERSONA,
  { name: 'Arturo', gender: 'hombre', age: 58, look: 'hondureño, piel morena, cabello canoso corto bien peinado, bigote cuidado, ojos oscuros, arrugas suaves al sonreír, mirada tranquila', clothes: 'camisa celeste de manga larga, sin logotipos', wall: 'pared de cal pintada de ocre suave, lisa y sin nada colgado' },
  { name: 'Keyla', gender: 'mujer', age: 27, look: 'hondureña garífuna, piel negra, cabello negro rizado natural a los hombros y despejado de la cara, ojos café, sonrisa serena', clothes: 'blusa verde oscuro de cuello, sin logotipos', wall: 'pared de cal pintada de rosado viejo, lisa y sin nada colgado' },
  { name: 'Elmer', gender: 'hombre', age: 31, look: 'centroamericano, piel trigueña, cabello negro corto, barba corta bien recortada, ojos café oscuro, expresión atenta', clothes: 'saco gris y camisa blanca sin corbata, sin logotipos', wall: 'pared de cal pintada de verde claro, lisa y sin nada colgado' },
  { name: 'Mercedes', gender: 'mujer', age: 56, look: 'hondureña, piel trigueña clara, cabello entrecano suelto a los hombros y detrás de las orejas, ojos café, líneas naturales de la edad, mirada cálida', clothes: 'saco vino y blusa crema, sin logotipos', wall: 'pared de cal blanca, lisa y sin nada colgado' },
  { name: 'Nahún', gender: 'hombre', age: 45, look: 'hondureño lenca, piel morena, cabello negro corto con algunas canas, sin barba, pómulos marcados, sonrisa discreta', clothes: 'camisa blanca de cuello, sin logotipos', wall: 'pared de cal pintada de color teja, lisa y sin nada colgado' },
];

const WRONG: Record<keyof Persona, string> = {
  name: 'Escriba un nombre de hasta 40 letras.',
  gender: 'Escoja mujer u hombre.',
  age: 'La edad va de 22 a 70 años.',
  look: 'Describa cómo se ve, en 240 letras o menos.',
  clothes: 'Diga cómo viste, en 140 letras o menos.',
  wall: 'Diga cómo es la pared, en 140 letras o menos.',
};
export const wrongWords = (k: keyof Persona): string => WRONG[k];

/* ───────── cuánto cuesta ───────── */

/** 179 → "US$ 1.79", sin que se parta al final de un renglón. */
export const usd = (cents: number): string => `US$\u00a0${(cents / 100).toFixed(2)}`;
export const portraitCents = Math.ceil(FILMING.portrait.batch * FILMING.portrait.usdPerImage * 100 - 1e-6);
export const seconds = (ids: readonly ShotId[]): number => ids.reduce((n, id) => n + shotOf(id).seconds, 0);

export function filmingCost(ids: readonly ShotId[]): string {
  return `${ids.length === 1 ? 'Una toma' : `${ids.length} tomas`}, ${plural(seconds(ids), 'segundo', 'segundos')} de video: unos ${usd(filmingCents(ids))}.`;
}

/* ───────── en qué va ───────── */

export type Step = 'describir' | 'retrato' | 'filmar' | 'conversar';

const state = (p: HumanProject, id: ShotId): TakeStatus['state'] => p.shots[id]?.state ?? 'nada';
export const essentialsReady = (p: HumanProject): boolean => ESSENTIAL.every((id) => state(p, id) === 'lista');
/** Con una sola toma pedida o guardada ya no se cambia de retrato: todas empiezan y terminan en él. */
export const locked = (p: HumanProject): boolean => Object.values(p.shots).some((t) => t.state === 'pedida' || t.state === 'filmada' || t.state === 'lista');
/** Las que se pueden pedir: ni hechas ni en camino. */
export const missing = (p: HumanProject, ids: readonly ShotId[]): ShotId[] => ids.filter((id) => state(p, id) === 'nada' || state(p, id) === 'fallo');
export const waitingOutside = (p: HumanProject): boolean => p.portraits.state === 'pedida' || Object.values(p.shots).some((t) => t.state === 'pedida');

export function nextStep(p: HumanProject): Step {
  if (p.portraits.chosen === null) return 'retrato';
  return essentialsReady(p) ? 'conversar' : 'filmar';
}
export function canGo(p: HumanProject | null, step: Step): boolean {
  if (step === 'describir') return true;
  if (!p) return false;
  return step === 'retrato' || (step === 'filmar' && p.portraits.chosen !== null) || (step === 'conversar' && essentialsReady(p));
}

export interface Work { shot: ShotId; phase: 'trayendo' | 'revisando' | 'guardando'; ratio: number }
export interface TakeLook { tone: 'nada' | 'espera' | 'cerca' | 'bien' | 'duda' | 'mal'; text: string }

/** El letrero corto debajo de cada ventana. */
export function takeWords(t: TakeStatus | undefined, o: { seconds: number; work?: Work | null; queued?: boolean; doubts?: number; off?: boolean; trouble?: string | undefined }): TakeLook {
  if (o.work) {
    const pct = `${Math.round(Math.min(1, o.work.ratio) * 100)}\u00a0%`;
    return { tone: 'cerca', text: o.work.phase === 'trayendo' ? 'Trayéndola' : o.work.phase === 'revisando' ? `Revisando ${pct}` : `Guardando ${pct}` };
  }
  if (o.queued) return { tone: 'cerca', text: 'En turno' };
  // Una pagada que este navegador no pudo revisar no es una mala.
  if (o.trouble && t?.state === 'filmada') return { tone: 'duda', text: 'Falta revisarla' };
  if (o.trouble) return { tone: 'mal', text: 'No sirvió' };
  switch (t?.state) {
    case 'pedida': return { tone: 'espera', text: 'Filmando' };
    case 'filmada': return { tone: 'cerca', text: 'Falta revisarla' };
    case 'fallo': return { tone: 'mal', text: 'No sirvió' };
    case 'lista': return o.off ? { tone: 'duda', text: 'Sin usar' } : o.doubts ? { tone: 'duda', text: 'Véala antes' } : { tone: 'bien', text: 'Lista' };
    default: return { tone: 'nada', text: `${o.seconds} segundos` };
  }
}

/** Una línea para todo el conjunto: también la oye quien usa lector de pantalla. */
export function progressWords(p: HumanProject): string {
  const of = (s: TakeStatus['state']) => SHOT_LIST.filter((x) => state(p, x.id) === s).length;
  const others = [
    of('pedida') && `${of('pedida')} filmándose`,
    of('filmada') && `${of('filmada')} por revisar`,
    of('fallo') && `${of('fallo')} que no ${of('fallo') === 1 ? 'sirvió' : 'sirvieron'}`,
  ].filter(Boolean);
  if (!of('lista') && !others.length) return 'Todavía no hay ninguna toma.';
  return `${[`${of('lista')} de ${SHOT_LIST.length} listas`, ...others].join(', ')}.`;
}

/* ───────── la receta para llevar ───────── */

export function portraitRecipe(p: Persona): string {
  return [
    `RETRATO DE ${p.name.toUpperCase()}`,
    `En higgsfield.ai: imagen con ${FILMING.portrait.name}, formato ${FRAME.aspect}, la mejor resolución que tenga. Apague la mejora automática del texto.`,
    '',
    portraitPrompt(p),
  ].join('\n');
}

const oneShot = (p: Persona, id: ShotId, n?: number): string => {
  const s = shotOf(id);
  return [
    `${n === undefined ? '' : `${n}. `}${s.title.toUpperCase()} (${s.seconds} segundos${s.essential ? ', necesaria' : ''})`,
    shotPrompt(p, id),
  ].join('\n');
};

const HOW = [
  `En higgsfield.ai: video a partir de imagen con ${FILMING.video.name}, formato ${FRAME.aspect}, sin sonido.`,
  'Imagen de inicio e imagen final: el mismo retrato en las dos. Así cualquier toma puede seguir a cualquier otra.',
].join('\n');

export function shotRecipe(p: Persona, id: ShotId): string {
  return [`TOMA PARA ${p.name.toUpperCase()}`, HOW, '', oneShot(p, id)].join('\n');
}
export function fullRecipe(p: Persona): string {
  return [
    `TOMAS PARA ${p.name.toUpperCase()}`,
    HOW,
    `Son ${SHOT_LIST.length}, en orden de importancia. Con las primeras ${ESSENTIAL.length} ya puede atender.`,
    ...SHOT_LIST.map((s, i) => `\n${oneShot(p, s.id, i + 1)}`),
  ].join('\n');
}

/* ───────── archivos ───────── */

export const PART = 1_000_000;
/** Cortes [desde, hasta) de un archivo en partes de a lo más `size` bytes. */
export function cuts(total: number, size = PART): [number, number][] {
  const n = Math.max(1, Math.ceil(total / size));
  return Array.from({ length: n }, (_, i) => [i * size, Math.min(total, (i + 1) * size)]);
}

/** Lo publicado y lo que hay ahora, ¿son lo mismo? El orden de las tomas no cuenta. */
export function samePack(a: HumanPack | null, b: HumanPack | null): boolean {
  const flat = (p: HumanPack) => JSON.stringify([p.id, p.width, p.height, p.fps, p.poster, p.eyes, p.face, p.mouth && [p.mouth.file, p.mouth.columns, p.mouth.count, p.mouth.cell, p.mouth.box, p.mouth.shapes, p.mouth.rest], Object.entries(p.clips).sort(([x], [y]) => (x < y ? -1 : 1)).map(([id, c]) => [id, c.file, c.seconds, c.head])]);
  return !!a && !!b && flat(a) === flat(b);
}

/* ───────── de quién es la culpa ───────── */

/** Así empiezan los avisos de `process.ts` que hablan del navegador y no del video. */
export const ABOUT_BROWSER = /^Este navegador/;

/**
 * Lo que no pasó la revisión viene explicado para la persona: `bad`, y la toma se descarta aunque ya esté pagada.
 * Cualquier otro error es de este navegador, y en otro equipo la misma toma puede servir.
 */
export function whoseFault(e: unknown): { bad: boolean; text: string } {
  const said = e instanceof Error && e.constructor === Error && !/^[A-Z_]{4,}/.test(e.message) ? e.message : '';
  if (said && !ABOUT_BROWSER.test(said)) return { bad: true, text: said };
  return { bad: false, text: said || 'Este navegador no pudo revisarla. Abra esta página en Chrome o Edge, en una computadora.' };
}
