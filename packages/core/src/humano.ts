/**
 * La receta para filmar un rostro realista con Higgsfield y el formato en que lo usa el tótem.
 *
 * Primero un retrato; después, tomas cortas y sin sonido que empiezan y terminan en ese mismo
 * retrato, así cualquiera puede seguir a cualquiera. La boca no se filma por frase: sale de una
 * toma aparte y el tótem escoge, cuadro por cuadro, la que toca. Así dice cualquier nombre y
 * cualquier monto con la voz de siempre, sin generar nada durante la visita.
 *
 * Solo se describe con palabras, sin fotos: el rostro es inventado y no puede ser el de nadie.
 */

/* ─────────────── quién ─────────────── */

export interface Persona {
  /** Solo para reconocerlo en la lista. Lo que dice llamarse sigue siendo `assistantName`. */
  name: string;
  gender: 'mujer' | 'hombre';
  /** Siempre una persona adulta. */
  age: number;
  /** Piel, cabello, rasgos. En las palabras de quien lo crea. */
  look: string;
  clothes: string;
  wall: string;
}

export const DEFAULT_PERSONA: Persona = {
  name: 'Lucía',
  gender: 'mujer',
  age: 34,
  look: 'hondureña, piel morena clara, cabello castaño oscuro recogido, ojos café, rostro amable y natural, casi sin maquillaje',
  clothes: 'saco azul añil y blusa blanca, sin logotipos',
  wall: 'pared de cal pintada de azul añil, lisa y sin nada colgado',
};

const AGE = { min: 22, max: 70 } as const;
const LONG = { name: 40, look: 240, clothes: 140, wall: 140 } as const;

/** Lo que falte sale de la persona de siempre. Dice qué campos no sirven, en lugar de adivinar. */
export function readPersona(raw: unknown): { persona: Persona; wrong: (keyof Persona)[] } {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const persona = { ...DEFAULT_PERSONA };
  const wrong: (keyof Persona)[] = [];
  for (const k of ['name', 'look', 'clothes', 'wall'] as const) {
    if (f[k] === undefined) continue;
    const v = typeof f[k] === 'string' ? f[k].replace(/\s+/g, ' ').trim() : '';
    if (v && v.length <= LONG[k]) persona[k] = v;
    else wrong.push(k);
  }
  if (f.gender !== undefined) {
    if (f.gender === 'mujer' || f.gender === 'hombre') persona.gender = f.gender;
    else wrong.push('gender');
  }
  if (f.age !== undefined) {
    if (typeof f.age === 'number' && Number.isInteger(f.age) && f.age >= AGE.min && f.age <= AGE.max) persona.age = f.age;
    else wrong.push('age');
  }
  return { persona, wrong };
}

/* ─────────────── qué se filma ─────────────── */

export const SHOTS = [
  'reposo', 'escucha', 'habla', 'boca',
  'calida', 'piensa', 'preocupada', 'alegre', 'reposo2',
  'habla2', 'habla-calida', 'habla-preocupada', 'habla-alegre',
  'saluda', 'asiente', 'presenta', 'agradece',
] as const;
export type ShotId = (typeof SHOTS)[number];
/** Las que se reproducen. `boca` es materia prima: de ella salen los labios. */
export type ClipId = Exclude<ShotId, 'boca'>;

export interface Shot {
  id: ShotId;
  /** Cómo se llama en la consola. */
  title: string;
  /** Para qué sirve, en una línea. */
  use: string;
  seconds: number;
  /** Sin estas cuatro no hay nada que mostrar. Con ellas ya atiende; lo que falte usa la más parecida. */
  essential: boolean;
  /** Los labios tienen que quedarse juntos: encima va la boca de verdad. */
  closedLips: boolean;
  action: string;
}

const LISTENING = 'like a kind professional giving full attention to the person in front of her';

const S = (id: ShotId, title: string, use: string, seconds: number, action: string, o: Partial<Shot> = {}): Shot =>
  ({ id, title, use, seconds, action, essential: false, closedLips: true, ...o });

export const SHOT_LIST: readonly Shot[] = [
  S('reposo', 'En reposo', 'Espera frente al cliente', 5,
    'She stands relaxed and present, breathing naturally, with two soft natural blinks and tiny weight shifts. Friendly neutral expression.', { essential: true }),
  S('escucha', 'Escucha', 'Mientras el cliente habla', 5,
    `She listens closely, ${LISTENING}: eyebrows slightly raised, head tilting a few degrees, one small slow nod of understanding.`, { essential: true }),
  S('habla', 'Habla', 'Casi todo lo que dice', 5,
    'She looks engaged as if in the middle of explaining something: subtle head movements, lively eyebrows and eyes, shoulders moving slightly.', { essential: true }),
  S('boca', 'La boca', 'De aquí salen los labios de todas las frases', 10,
    'She speaks slowly and very clearly in Latin American Spanish the whole time, going through every mouth shape: wide open "a", smiling "e" and "i", rounded "o" and "u", lips pressed together for "m" and "p", lower lip under the teeth for "f". Only her mouth and jaw move. Her head, eyes and shoulders stay perfectly still.',
    { essential: true, closedLips: false }),
  S('calida', 'Sonríe', 'Bienvenida y despedida', 5, 'A warm, genuine closed-mouth smile grows slowly, reaching her eyes, then softens back.'),
  S('piensa', 'Busca un dato', 'Mientras encuentra la cuenta', 5, 'She glances down and to the side as if reading a screen below the frame, thoughtful, then looks back at the camera.'),
  S('preocupada', 'Le importa', 'Cuando algo salió mal', 5, 'Her expression turns empathetic and concerned: inner eyebrows rise, head tilts gently, a slow understanding nod.'),
  S('alegre', 'Se alegra', 'Pago aprobado, internet de vuelta', 5, 'Her face lights up with real joy, eyes smiling, a small happy lift of the shoulders, then settles.'),
  S('reposo2', 'En reposo, otra', 'Para que no se note la repetición', 5, 'She waits calmly, takes one deeper breath, blinks, and adjusts her posture almost imperceptibly.'),
  S('habla2', 'Habla, otra', 'Para que no se note la repetición', 5, 'As if in the middle of a calm explanation: a slow nod, eyebrows lifting on a key idea, a slight lean forward and back.'),
  S('habla-calida', 'Habla sonriendo', 'Saludos y buenas noticias', 5, 'As if in the middle of a friendly greeting: smiling eyes, light nods, cheerful eyebrows, open posture.'),
  S('habla-preocupada', 'Habla con empatía', 'Disculpas y malas noticias', 5, 'As if in the middle of a sincere apology: soft worried eyebrows, slow small head shakes and nods.'),
  S('habla-alegre', 'Habla con alegría', 'Cuando todo salió bien', 5, 'As if in the middle of sharing great news: bright eyes, happy raised eyebrows, lively nods.'),
  S('saluda', 'Saluda', 'Cuando alguien llega', 4, 'She raises one hand to shoulder height and gives a small friendly wave, then lowers it completely.'),
  S('asiente', 'Asiente', 'Para decir que sí', 3, 'She gives two clear, gentle nods.'),
  S('presenta', 'Señala abajo', 'Para mostrar el lector o la cuenta', 4, 'She gestures with one open palm towards the counter below the frame, glancing down at it, then lowers the hand and looks back.'),
  S('agradece', 'Agradece', 'Al despedirse', 4, 'She places one hand on her chest and bows her head slightly in gratitude, then lowers the hand.'),
];

export const shotOf = (id: ShotId): Shot => SHOT_LIST.find((s) => s.id === id)!;
export const isShotId = (v: unknown): v is ShotId => (SHOTS as readonly unknown[]).includes(v);

/* ─────────────── cómo se pide ─────────────── */

/** Cuadro vertical, como la pantalla del tótem. Los ojos, a esta altura desde arriba (0–1). */
export const FRAME = { width: 720, height: 1280, aspect: '9:16', eyes: 0.36 } as const;

const noun = (p: Persona): string => (p.gender === 'mujer' ? 'woman' : 'man');
/** Las recetas están escritas en femenino. */
export const inHis = (p: Persona, text: string): string =>
  p.gender === 'mujer' ? text : text.replace(/\bShe\b/g, 'He').replace(/\bshe\b/g, 'he').replace(/\bHer\b/g, 'His').replace(/\bin front of her\b/g, 'in front of him').replace(/\bher\b/g, 'his');

export function portraitPrompt(p: Persona): string {
  return [
    `Photorealistic portrait photograph of a fictional ${p.age}-year-old ${noun(p)} who works at a customer service counter.`,
    `Appearance: ${p.look}.`,
    `Clothes: ${p.clothes}.`,
    `Background: ${p.wall}, softly lit, slightly out of focus.`,
    'Vertical medium shot from the waist up, centered, body and face squarely towards the camera, shoulders level, both arms relaxed down at the sides, hands out of frame.',
    'Head fully inside the frame with generous space above it, eyes about one third of the way down, looking straight into the lens.',
    'Gentle neutral expression, lips softly closed. Soft window light from the front left, true skin texture with pores and small imperfections, 50mm lens at eye level.',
    'Nobody else, no text, no logos, no glasses, no microphone, hair away from the mouth.',
  ].join(' ');
}

export function shotPrompt(p: Persona, id: ShotId): string {
  const s = shotOf(id);
  return inHis(p, [
    'Locked-off static camera on a tripod, no zoom, no cuts, one continuous take. Background and light never change.',
    s.action,
    s.closedLips ? 'Her lips stay gently closed the entire time; she does not speak.' : '',
    'Her feet stay planted and her body keeps facing the camera. She starts and ends in exactly the same resting pose, looking into the lens.',
    'Natural human timing, realistic skin and eyes, subtle and restrained performance.',
  ].filter(Boolean).join(' '));
}

/** Modelos y precios de la API de Higgsfield. La cuenta de la API es aparte de la suscripción. */
export const FILMING = {
  portrait: { path: 'higgsfield-ai/soul/v2/standard', name: 'Soul 2', batch: 4, usdPerImage: 0.0057 },
  video: { path: 'kling-video/v3.0/std/image-to-video', name: 'Kling 3.0 Standard', usdPerSecond: 0.0714 },
} as const;

export const portraitInput = (p: Persona) =>
  ({ prompt: portraitPrompt(p), aspect_ratio: FRAME.aspect, resolution: '1080p', batch_size: FILMING.portrait.batch, enhance_prompt: false });

/** Empieza y termina en el retrato: es lo que permite unir cualquier toma con cualquier otra. */
export const shotInput = (p: Persona, id: ShotId, portraitUrl: string) =>
  ({ prompt: shotPrompt(p, id), image_url: portraitUrl, last_image_url: portraitUrl, duration: shotOf(id).seconds, sound: 'off' });

/** Lo que costarían esas tomas, en centavos de dólar y hacia arriba. Es un estimado: manda Higgsfield. */
export const filmingCents = (ids: readonly ShotId[]): number =>
  Math.max(0, Math.ceil(ids.reduce((n, id) => n + shotOf(id).seconds, 0) * FILMING.video.usdPerSecond * 100 - 1e-6));

/* ─────────────── lo que recibe el tótem ─────────────── */

/**
 * Del retrato a un cuadro del video: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`, en el orden
 * [a, b, c, d, e, f]. Todas las coordenadas van en píxeles del video (width × height).
 */
export type Affine = readonly [number, number, number, number, number, number];
/** Izquierda, arriba, ancho y alto, en píxeles del retrato. */
export type Box = readonly [number, number, number, number];

export interface HumanClip {
  file: string;
  seconds: number;
  /** Dónde está la cabeza: seis números por muestra, `HumanPack.fps` muestras por segundo. */
  head: number[];
}

export interface HumanMouth {
  /** Una sola imagen con todas las bocas, en cuadrícula, ya enderezadas como en el retrato. */
  file: string;
  columns: number;
  count: number;
  /** Tamaño de cada una dentro de la imagen. */
  cell: readonly [number, number];
  /** Qué parte del retrato cubre: de la base de la nariz a debajo de la barbilla. */
  box: Box;
  /** Cuatro números por boca, de 0 a 1: abierta, ancha, labios apretados, labio bajo los dientes. */
  shapes: number[];
  /** La de labios juntos, sin hablar. */
  rest: number;
}

export interface HumanPack {
  v: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  poster: string;
  /** Punto medio entre los ojos en el retrato, en píxeles. */
  eyes: readonly [number, number];
  /** La cara en el retrato. */
  face: Box;
  clips: Partial<Record<ClipId, HumanClip>>;
  mouth: HumanMouth | null;
}

export const PACK_FILE = 'humano.json';
/** Nombres que puede tener un archivo del paquete. Nada de rutas. */
export const isPackFileName = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,40}\.(webm|mp4|webp|json)$/.test(v);

const nums = (v: unknown, n?: number): v is number[] => Array.isArray(v) && (n === undefined || v.length === n) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const size = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max;

/** Revisa un paquete antes de guardarlo o de mostrarlo. `null` si algo no cuadra. */
export function readPack(raw: unknown): HumanPack | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.v !== 1 || typeof p.id !== 'string' || !/^[\w-]{1,64}$/.test(p.id) || typeof p.name !== 'string' || p.name.length > 80) return null;
  if (!size(p.width, 4096) || !size(p.height, 4096) || !size(p.fps, 60) || !isPackFileName(p.poster)) return null;
  if (!nums(p.eyes, 2) || !nums(p.face, 4) || !p.clips || typeof p.clips !== 'object') return null;
  const clips: HumanPack['clips'] = {};
  for (const [id, c] of Object.entries(p.clips as Record<string, Record<string, unknown> | null>)) {
    if (!isShotId(id) || id === 'boca' || !c || !isPackFileName(c.file)) return null;
    if (typeof c.seconds !== 'number' || !(c.seconds > 0.5 && c.seconds < 60) || !nums(c.head)) return null;
    if (c.head.length < 6 || c.head.length % 6 !== 0 || c.head.length > 6 * 61 * p.fps) return null;
    clips[id] = { file: c.file, seconds: c.seconds, head: c.head };
  }
  if (!clips.reposo) return null;
  let mouth: HumanMouth | null = null;
  if (p.mouth !== null && p.mouth !== undefined) {
    const m = p.mouth as Record<string, unknown>;
    if (!isPackFileName(m.file) || !size(m.columns, 64) || !size(m.count, 512) || !nums(m.cell, 2) || !nums(m.box, 4) || !nums(m.shapes, 4 * m.count)) return null;
    if (typeof m.rest !== 'number' || !Number.isInteger(m.rest) || m.rest < 0 || m.rest >= m.count) return null;
    mouth = { file: m.file, columns: m.columns, count: m.count, cell: m.cell as unknown as [number, number], box: m.box as unknown as Box, shapes: m.shapes, rest: m.rest };
  }
  return { v: 1, id: p.id, name: p.name, width: p.width, height: p.height, fps: p.fps, poster: p.poster, eyes: p.eyes as unknown as [number, number], face: p.face as unknown as Box, clips, mouth };
}

/** Todos los archivos que el paquete nombra. */
export const packFiles = (p: HumanPack): string[] => [...new Set([p.poster, ...Object.values(p.clips).map((c) => c.file), ...(p.mouth ? [p.mouth.file] : [])])];

/* ─────────────── entre el servidor y la consola ─────────────── */

/**
 * `pedida`: Higgsfield la está haciendo. `filmada`: está lista allá y falta traerla.
 * `lista`: ya procesada y guardada en el sistema. `fallo`: `problem` dice por qué, en español.
 */
export type TakeState = 'nada' | 'pedida' | 'filmada' | 'lista' | 'fallo';
export interface TakeStatus { state: TakeState; problem?: string; at?: number }

export interface HumanSummary {
  id: string;
  name: string;
  createdAt: number;
  /** Tiene paquete publicado: se puede poner en los tótems. */
  ready: boolean;
  /** Es el que se ve hoy en los tótems. */
  active: boolean;
}

export interface HumanProject extends HumanSummary {
  persona: Persona;
  /** Retratos para escoger. Se ven en `GET /api/humanos/:id/retratos/:n`. */
  portraits: TakeStatus & { count: number; chosen: number | null };
  shots: Partial<Record<ShotId, TakeStatus>>;
  /** Estimado de lo pedido a Higgsfield para este rostro, en centavos de dólar. */
  spentCents: number;
}
