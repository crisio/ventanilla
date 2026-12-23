import {
  BY_HAND, DEFAULT_PERSONA, FRAME, isPhotoId, isStillId, PHOTO_LIST, photoOf, PORTRAIT_CENTS, stillCents, stillPrompt, STILLS,
  type HumanPack, type HumanProject, type Persona, type PhotoId, type StillId, type TakeStatus,
} from '@ventanilla/core';

/** Lo que el creador de rostros dice y calcula. Funciones puras, para poder probarlas. */

const ids = (keep: (p: (typeof PHOTO_LIST)[number]) => boolean): readonly PhotoId[] => PHOTO_LIST.filter(keep).map((p) => p.id);
export const ESSENTIAL = ids((p) => p.essential);
export const MOUTHS = ids((p) => p.part === 'boca');
export const LOOKS = ids((p) => p.part !== 'boca');

export const titleOf = (id: StillId): string => (id === 'base' ? 'La base' : photoOf(id).title);
export const useOf = (id: StillId): string => (id === 'base' ? 'El retrato con la pared lisa, sin logotipos y con los labios juntos' : photoOf(id).use);

/** Colores de pared que van con la marca. El primero es el de la persona de siempre. */
export const wallText = (color: string): string => `pared pintada de ${color}, lisa y sin nada colgado`;
export const WALLS: readonly { name: string; color: string; text: string }[] = [
  { name: 'azul', color: '#3157c9', text: DEFAULT_PERSONA.wall },
  ...([['celeste', '#a9c8ee'], ['azul marino', '#22336f'], ['amarillo suave', '#ffdf85'], ['gris claro', '#d3daea'], ['blanco', '#f7f9ff']] as const).map(([name, color]) => ({ name, color, text: wallText(name) })),
];

export const SUGGESTIONS: readonly Persona[] = [
  DEFAULT_PERSONA,
  { name: 'Arturo', gender: 'hombre', age: 58, look: 'hondureño, piel morena, cabello canoso corto bien peinado, bigote cuidado, ojos oscuros, arrugas suaves al sonreír, mirada tranquila', clothes: 'camisa celeste de manga larga, sin logotipos', wall: wallText('amarillo suave') },
  { name: 'Keyla', gender: 'mujer', age: 27, look: 'hondureña garífuna, piel negra, cabello negro rizado natural a los hombros y despejado de la cara, ojos café, sonrisa serena', clothes: 'blusa verde oscuro de cuello, sin logotipos', wall: wallText('celeste') },
  { name: 'Elmer', gender: 'hombre', age: 31, look: 'centroamericano, piel trigueña, cabello negro corto, barba corta bien recortada, ojos café oscuro, expresión atenta', clothes: 'saco gris y camisa blanca sin corbata, sin logotipos', wall: wallText('gris claro') },
  { name: 'Mercedes', gender: 'mujer', age: 56, look: 'hondureña, piel trigueña clara, cabello entrecano suelto a los hombros y detrás de las orejas, ojos café, líneas naturales de la edad, mirada cálida', clothes: 'saco vino y blusa crema, sin logotipos', wall: wallText('blanco') },
  { name: 'Nahún', gender: 'hombre', age: 45, look: 'hondureño lenca, piel morena, cabello negro corto con algunas canas, sin barba, pómulos marcados, sonrisa discreta', clothes: 'camisa blanca de cuello, sin logotipos', wall: wallText('azul marino') },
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
export const credits = (n: number): string => `${n.toFixed(2)} créditos`;

/** La base se pide sola y antes que las demás: son dos pedidos, y cada uno se redondea aparte. */
export const costOf = (list: readonly StillId[]): number => (list.includes('base') ? stillCents(1) + stillCents(list.length - 1) : stillCents(list.length));
export const costWords = (list: readonly StillId[]): string => `${list.length === 1 ? 'Una foto' : `${list.length} fotos`}: unos ${usd(costOf(list))}.`;
/** Un rostro entero, desde sus retratos. */
export const FACE_CENTS = PORTRAIT_CENTS + costOf(STILLS);

/* ───────── en qué va ───────── */

export type Step = 'describir' | 'retrato' | 'fotos' | 'conversar';

export const stateOf = (p: HumanProject, id: StillId): TakeStatus['state'] => p.photos[id]?.state ?? 'nada';
const going = (p: HumanProject, id: StillId): boolean => ['pedida', 'hecha', 'lista'].includes(stateOf(p, id));
export const essentialsReady = (p: HumanProject): boolean => (['base', ...ESSENTIAL] as const).every((id) => stateOf(p, id) === 'lista');
/** Con una foto pedida o guardada ya no cambian ni la base ni el retrato: todas salen de ahí. */
export const locked = (p: HumanProject): boolean => STILLS.some((id) => id !== 'base' && going(p, id));
/** Las que se pueden pedir: ni hechas ni en camino. */
export const missing = (p: HumanProject, list: readonly StillId[] = STILLS): StillId[] => list.filter((id) => !going(p, id));
export const waitingOutside = (p: HumanProject): boolean => p.portraits.state === 'pedida' || STILLS.some((id) => stateOf(p, id) === 'pedida');

export function nextStep(p: HumanProject): Step {
  if (p.portraits.chosen === null) return 'retrato';
  return essentialsReady(p) ? 'conversar' : 'fotos';
}
export function canGo(p: HumanProject | null, step: Step): boolean {
  if (step === 'describir') return true;
  if (!p) return false;
  return step === 'retrato' || (step === 'fotos' && p.portraits.chosen !== null) || (step === 'conversar' && essentialsReady(p));
}

/** Lo que dice cada paso en la barra: qué ya está, qué falta y qué cuesta. `paid`: hay llave para pedirlo desde aquí. */
export function stepNote(p: HumanProject | null, step: Step | 'usar', paid: boolean): string {
  const price = (cents: number): string => (paid ? usd(cents) : 'A mano');
  const done = p ? STILLS.filter((id) => stateOf(p, id) === 'lista').length : 0;
  switch (step) {
    case 'describir': return p ? 'Listo' : 'Sin costo';
    case 'retrato': return p?.portraits.chosen != null ? 'Listo' : p?.portraits.state === 'pedida' ? 'Haciéndose' : p?.portraits.count ? 'Escójalo' : price(PORTRAIT_CENTS);
    case 'fotos': return done === STILLS.length ? 'Listas' : done ? `${done} de ${STILLS.length}` : p && STILLS.some((id) => stateOf(p, id) === 'pedida') ? 'Haciéndose' : price(costOf(STILLS));
    case 'conversar': return 'Sin costo';
    case 'usar': return p?.active ? 'Atiende hoy' : 'Sin costo';
  }
}

export interface Work { id: StillId; phase: 'trayendo' | 'revisando' | 'guardando' }
export interface Look { tone: 'nada' | 'espera' | 'cerca' | 'bien' | 'duda' | 'mal'; text: string }
const DOING = { trayendo: 'Trayéndola', revisando: 'Revisándola', guardando: 'Guardándola' } as const;

/** El letrero corto debajo de cada foto. */
export function lookOf(t: TakeStatus | undefined, o: { work?: Work['phase'] | undefined; queued?: boolean; doubts?: number; off?: boolean; trouble?: string | undefined } = {}): Look {
  if (o.work) return { tone: 'cerca', text: DOING[o.work] };
  if (o.queued) return { tone: 'cerca', text: 'En turno' };
  // Una pagada que este navegador no pudo revisar no es una mala.
  if (o.trouble && t?.state === 'hecha') return { tone: 'duda', text: 'Falta revisarla' };
  // Está guardada: no hay que hacerla de nuevo.
  if (o.trouble && t?.state === 'lista') return { tone: 'duda', text: 'No se pudo leer' };
  if (o.trouble) return { tone: 'mal', text: 'No sirvió' };
  switch (t?.state) {
    case 'pedida': return { tone: 'espera', text: 'Haciéndose' };
    case 'hecha': return { tone: 'cerca', text: 'Falta revisarla' };
    case 'fallo': return { tone: 'mal', text: 'No sirvió' };
    case 'lista': return o.off ? { tone: 'duda', text: 'Sin usar' } : o.doubts ? { tone: 'duda', text: 'Mírela bien' } : { tone: 'bien', text: 'Lista' };
    default: return { tone: 'nada', text: 'Falta' };
  }
}

/** Una línea para todo el conjunto: también la oye quien usa lector de pantalla. */
export function progressWords(p: HumanProject): string {
  const of = (s: TakeStatus['state']) => STILLS.filter((id) => stateOf(p, id) === s).length;
  const others = [
    of('pedida') && `${of('pedida')} haciéndose`,
    of('hecha') && `${of('hecha')} por revisar`,
    of('fallo') && `${of('fallo')} que no ${of('fallo') === 1 ? 'sirvió' : 'sirvieron'}`,
  ].filter(Boolean);
  if (!of('lista') && !others.length) return 'Todavía no hay ninguna foto.';
  return `${[`${of('lista')} de ${STILLS.length} listas`, ...others].join(', ')}.`;
}

/* ───────── a mano ───────── */

/** Todas las recetas en un solo texto, en el orden en que se hacen. */
export function allRecipes(p: Persona): string {
  return [
    `FOTOS DE ${p.name.toUpperCase()}`,
    `En higgsfield.ai, imagen a partir de imagen con ${BY_HAND.edit.name}, vertical ${FRAME.aspect}. Cada una gasta unos ${credits(BY_HAND.edit.credits)}.`,
    'La primera sale del retrato escogido. Todas las demás salen de la primera, nunca unas de otras.',
    ...STILLS.map((id, i) => `\n${i + 1}. ${titleOf(id).toUpperCase()}\n${stillPrompt(p, id)}`),
  ].join('\n');
}

/** Qué foto es, si el archivo se llama como ella: `cerrados.png`, `03 boca-e (1).png`. */
export function namedAfter(file: string): StillId | null {
  const name = file.replace(/\.\w+$/, '').toLowerCase();
  const word = name.split(/[^a-z]+/).find((w) => w.length > 1 && isStillId(w));
  // Una letra suelta en medio de otras palabras puede ser cualquier cosa.
  const letter = /^[\d\s._-]*(?:boca|foto)?[\s._-]*([a-z])[\s._-]*\(?\d*\)?$/.exec(name)?.[1];
  return word && isStillId(word) ? word : isPhotoId(letter) ? letter : null;
}

/** A qué casilla va cada archivo: por su nombre y, si no dice nada, en el orden de las recetas. `sure`: lo decía el nombre. */
export function shareOut(files: readonly string[], free: readonly StillId[]): { id: StillId | null; sure: boolean }[] {
  const out = files.map((f) => ({ id: namedAfter(f), sure: true }));
  out.forEach((x, i) => { if (!x.id || out.findIndex((y) => y.id === x.id) < i) Object.assign(x, { id: null, sure: false }); });
  const left = free.filter((id) => !out.some((x) => x.id === id));
  for (const x of out) x.id ??= left.shift() ?? null;
  return out;
}

/* ───────── lo publicado ───────── */

/** Lo publicado y lo que hay ahora, ¿son lo mismo? El orden de las fotos no cuenta. */
export function samePack(a: HumanPack | null, b: HumanPack | null): boolean {
  const flat = (p: HumanPack) => JSON.stringify([p.id, p.width, p.height, p.poster, p.eyes, p.face, p.crop, p.points, STILLS.map((id) => id !== 'base' && p.photos[id] && [p.photos[id].file, p.photos[id].points])]);
  return !!a && !!b && flat(a) === flat(b);
}

/* ───────── de quién es la culpa ───────── */

/** Así empiezan los avisos de `process.ts` que hablan del navegador y no de la foto. */
export const ABOUT_BROWSER = /^Este navegador/;

/**
 * Lo que no pasó la revisión viene explicado para la persona: `bad`, y la foto se descarta aunque ya esté pagada.
 * Cualquier otro error es de este navegador, y en otro equipo la misma foto puede servir.
 */
export function whoseFault(e: unknown): { bad: boolean; text: string } {
  const said = e instanceof Error && e.constructor === Error && !/^[A-Z_]{4,}/.test(e.message) ? e.message : '';
  if (said && !ABOUT_BROWSER.test(said)) return { bad: true, text: said };
  return { bad: false, text: said || 'Este navegador no pudo revisarla. Abra esta página en Chrome o Edge, en una computadora.' };
}
