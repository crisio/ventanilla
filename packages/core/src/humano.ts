/**
 * La receta para crear un rostro realista con Higgsfield y el formato en que lo usa el tótem.
 *
 * Primero un retrato. Después, ese mismo retrato editado una docena de veces, cambiando una sola
 * cosa en cada una: la boca de cada sonido, los ojos cerrados o la expresión. El tótem las mezcla en
 * vivo sobre una malla de la cara. No hay video: así nunca se repite, sigue con la mirada a quien
 * tiene enfrente, dice cualquier nombre y cualquier monto, y pesa menos de 1 MB.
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

/* ─────────────── qué fotos lleva ─────────────── */

export const PHOTOS = ['a', 'e', 'o', 'u', 'f', 's', 'cerrados', 'sonrisa', 'alegre', 'preocupada', 'atenta', 'piensa'] as const;
export type PhotoId = (typeof PHOTOS)[number];
/** `base`: el retrato escogido, ya limpio. De ella salen todas las demás. */
export type StillId = 'base' | PhotoId;
export const STILLS: readonly StillId[] = ['base', ...PHOTOS];

export interface Photo {
  id: PhotoId;
  /** Cómo se llama en la consola. */
  title: string;
  /** Para qué sirve, en una línea. */
  use: string;
  /** Qué parte de la foto se usa: lo demás se toma del retrato. */
  part: 'boca' | 'ojos' | 'cara';
  /** Sin estas no habla ni parpadea. Lo que falte de lo demás se queda en la expresión de siempre. */
  essential: boolean;
  change: string;
}

const P = (id: PhotoId, part: Photo['part'], title: string, use: string, change: string, essential = part !== 'cara'): Photo => ({ id, part, title, use, change, essential });
const TALKING = 'Not a smile, she is talking. Eyes, eyebrows and everything else stay identical.';

export const PHOTO_LIST: readonly Photo[] = [
  P('a', 'boca', 'Boca de «a»', 'La más abierta',
    'Change only her mouth and jaw: she is in the middle of saying an open "ah", jaw dropped naturally, lips relaxed, edge of the upper teeth visible, dark mouth interior, tongue resting low. Eyes, eyebrows and everything else stay identical.'),
  P('e', 'boca', 'Boca de «e»', 'También la «i» y las consonantes suaves',
    `Change only her mouth: she is in the middle of saying "eh", mouth half open, corners pulled slightly to the sides, upper teeth visible and a small dark gap below them. ${TALKING}`),
  P('o', 'boca', 'Boca de «o»', 'Redonda',
    'Change only her mouth: she is in the middle of saying "oh", lips rounded in an oval, mouth moderately open, dark interior, no teeth visible, corners drawn inward. Eyes, eyebrows and everything else stay identical.'),
  P('u', 'boca', 'Boca de «u»', 'La más cerrada y hacia adelante',
    'Change only her mouth: she is in the middle of saying "oo" as in "you", lips softly puckered forward into a small round opening, corners drawn well inward. Not a kiss, she is talking. Eyes, eyebrows and everything else stay identical.'),
  P('f', 'boca', 'Boca de «f»', 'Los dientes sobre el labio',
    'Change only her mouth: she is in the middle of saying the sound "f", upper front teeth resting lightly on her lower lip, lower lip tucked slightly in. Eyes, eyebrows and everything else stay identical.'),
  P('s', 'boca', 'Boca de «s»', 'Casi cerrada, con los dientes juntos',
    `Change only her mouth: she is in the middle of saying the sound "s", lips slightly parted, upper and lower teeth almost touching and visible, jaw nearly closed. ${TALKING}`),
  P('cerrados', 'ojos', 'Ojos cerrados', 'Para parpadear',
    'Change only her eyelids: both eyes fully and softly closed, as in the middle of a natural blink, upper lashes resting down. No squinting. Mouth, eyebrows and everything else stay identical.'),
  P('sonrisa', 'cara', 'Sonríe', 'Bienvenida y despedida',
    'Change only her expression: a warm, genuine welcoming smile with lips closed, cheeks raised, eyes smiling and slightly narrowed. Looking straight into the lens.'),
  P('alegre', 'cara', 'Se alegra', 'Pago aprobado, internet de vuelta',
    'Change only her expression: real joy at good news, a big natural open smile showing the upper teeth, cheeks raised, bright smiling eyes, eyebrows slightly raised. Looking straight into the lens. Not exaggerated.'),
  P('preocupada', 'cara', 'Le importa', 'Cuando algo salió mal',
    'Change only her expression: sincere empathy and concern for someone with a problem, inner ends of the eyebrows raised and drawn together, soft worried eyes, lips closed with no smile. Looking straight into the lens. Not crying.'),
  P('atenta', 'cara', 'Escucha', 'Mientras el cliente habla',
    'Change only her expression: attentive listening, both eyebrows raised a little, eyes open and interested, lips closed with a hint of a smile. Looking straight into the lens.'),
  P('piensa', 'cara', 'Busca un dato', 'Mientras encuentra la cuenta',
    'Change only her eyes and expression: she is reading something on a screen below the camera, eyes looking down and slightly to her left, upper eyelids lowered, thoughtful, lips closed. The head does not move.'),
];

export const photoOf = (id: PhotoId): Photo => PHOTO_LIST.find((p) => p.id === id)!;
export const isPhotoId = (v: unknown): v is PhotoId => (PHOTOS as readonly unknown[]).includes(v);
export const isStillId = (v: unknown): v is StillId => v === 'base' || isPhotoId(v);

/* ─────────────── cómo se pide ─────────────── */

/** Cuadro vertical, como la pantalla del tótem. */
export const FRAME = { width: 720, height: 1280, aspect: '9:16' } as const;

const noun = (p: Persona): string => (p.gender === 'mujer' ? 'woman' : 'man');
/** Las recetas están escritas en femenino. */
const inHis = (p: Persona, text: string): string =>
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

const SAME = 'same head position and size, same framing, same hair, clothes, wall and light, pixel-aligned with the original';

/** Deja el retrato escogido listo para editarlo: la pared lisa y los labios juntos. De esta foto salen todas las demás. */
const cleanPrompt = (p: Persona): string => inHis(p, [
  `Edit this exact photo. Keep the same ${noun(p)}, same face, ${SAME.replace(', wall', '')}.`,
  'Changes: remove every object hanging on or standing against the wall, so the background is only a plain, smooth, softly lit wall of the same color.',
  'Remove any logo, badge, embroidery or text on the clothes.',
  'Her mouth is relaxed and gently closed in a calm, kind, neutral expression, lips touching. Eyes open, looking straight into the lens. Photorealistic, natural skin texture.',
].join(' '));

const changePrompt = (p: Persona, id: PhotoId): string => inHis(p, `Edit this exact photo. Keep the same ${noun(p)}, ${SAME}. ${photoOf(id).change} Photorealistic, natural.`);

export const stillPrompt = (p: Persona, id: StillId): string => (id === 'base' ? cleanPrompt(p) : changePrompt(p, id));

/**
 * Modelos y precios de la API de Higgsfield, cuya cuenta es aparte de la suscripción. La edición cobra
 * según el tamaño y lo largo del texto: el precio va redondeado hacia arriba.
 */
export const MODELS = {
  portrait: { path: 'higgsfield-ai/soul/v2/standard', batch: 4, usdPerImage: 0.0057 },
  edit: { path: 'marketing-studio/image/flare', usdPerImage: 0.02 },
} as const;

/** Lo mismo, hecho a mano en higgsfield.ai con una suscripción. Precio por imagen, en créditos. */
export const BY_HAND = {
  portrait: { name: 'Soul 2.0', credits: 0.12 },
  edit: { name: 'Muse Image 2.0', credits: 0.25 },
} as const;

export const portraitInput = (p: Persona) =>
  ({ prompt: portraitPrompt(p), aspect_ratio: FRAME.aspect, resolution: '1080p', batch_size: MODELS.portrait.batch, enhance_prompt: false });

/** `from`: el retrato escogido para la base, y la base para todas las demás. */
export const stillInput = (p: Persona, id: StillId, from: string) =>
  ({ prompt: stillPrompt(p, id), image_urls: [from], aspect_ratio: FRAME.aspect, resolution: '1k', quality: 'low', enhance_prompt: false });

/** Lo que costarían esas fotos, en centavos de dólar y hacia arriba. Es un estimado: manda Higgsfield. */
export const stillCents = (n: number): number => Math.max(0, Math.ceil(n * MODELS.edit.usdPerImage * 100 - 1e-6));
export const PORTRAIT_CENTS = Math.ceil(MODELS.portrait.batch * MODELS.portrait.usdPerImage * 100 - 1e-6);
/** Un rostro completo hecho a mano: cuatro retratos para escoger, la base y sus fotos. */
export const HAND_CREDITS = Math.round((MODELS.portrait.batch * BY_HAND.portrait.credits + STILLS.length * BY_HAND.edit.credits) * 100) / 100;

/* ─────────────── lo que recibe el tótem ─────────────── */

/** Izquierda, arriba, ancho, alto. */
export type Box = readonly [number, number, number, number];

/** Puntos de la cara que da MediaPipe, con los del iris. */
export const FACE_POINTS = 478;

export interface PackPhoto {
  file: string;
  /** Dónde quedó cada punto de la cara en esa foto: x, y, en píxeles del retrato. */
  points: number[];
}
export interface HumanPack {
  v: 2;
  id: string;
  name: string;
  /** Medidas en que están todas las coordenadas. Las imágenes pueden ser más grandes. */
  width: number;
  height: number;
  poster: string;
  eyes: readonly [number, number];
  face: Box;
  /** Los puntos en el retrato: x, y, z. `z` va en la misma escala y crece hacia atrás. */
  points: number[];
  /** Qué parte del retrato traen las fotos recortadas. */
  crop: Box;
  photos: Partial<Record<PhotoId, PackPhoto>>;
}

const nums = (v: unknown, n: number, max: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= max);
const size = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 64 && v <= 4096;

export const PACK_FILE = 'humano.json';
/** Nombres que puede tener un archivo del paquete. Nada de rutas. */
export const isPackFileName = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,40}\.(webp|json)$/.test(v);

/** Revisa un paquete antes de guardarlo o de mostrarlo. `null` si algo no cuadra. */
export function readPack(raw: unknown): HumanPack | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.v !== 2 || typeof p.id !== 'string' || !/^[\w-]{1,64}$/.test(p.id) || typeof p.name !== 'string' || p.name.length > 80) return null;
  if (!size(p.width) || !size(p.height) || !isPackFileName(p.poster)) return null;
  const { width, height, poster } = p;
  if (!nums(p.eyes, 2, 4096) || !nums(p.face, 4, 4096) || !nums(p.crop, 4, 4096) || !nums(p.points, FACE_POINTS * 3, 8192)) return null;
  // El encuadre sale de los ojos: pegados a la orilla, el tótem se vería negro.
  const [across, down] = [p.eyes[0]! / width, p.eyes[1]! / height];
  if (across <= 0 || across >= 1 || down < 0.05 || down > 0.95) return null;
  const [x, y, w, h] = p.crop as [number, number, number, number];
  if (x < 0 || y < 0 || w < 16 || h < 16 || x + w > width + 0.5 || y + h > height + 0.5 || !(p.face[2]! > 0) || !(p.face[3]! > 0)) return null;
  if (!p.photos || typeof p.photos !== 'object') return null;
  const photos: HumanPack['photos'] = {};
  for (const [id, f] of Object.entries(p.photos as Record<string, Record<string, unknown> | null>)) {
    if (!isPhotoId(id) || !f || !isPackFileName(f.file) || !nums(f.points, FACE_POINTS * 2, 8192)) return null;
    photos[id] = { file: f.file, points: f.points };
  }
  // Con una cara que no habla o no parpadea es mejor la Lucía de siempre.
  if (PHOTO_LIST.some((f) => f.essential && !photos[f.id])) return null;
  return { v: 2, id: p.id, name: p.name, width, height, poster, eyes: p.eyes as unknown as [number, number], face: p.face as unknown as Box, points: p.points, crop: p.crop as unknown as Box, photos };
}

export const packFiles = (p: HumanPack): string[] => [...new Set([p.poster, ...Object.values(p.photos).map((f) => f.file)])];

/* ─────────────── entre el servidor y la consola ─────────────── */

/**
 * `pedida`: Higgsfield la está haciendo. `hecha`: está lista allá y falta traerla y revisarla.
 * `lista`: ya revisada y guardada en el sistema. `fallo`: `problem` dice por qué, en español.
 */
export type TakeState = 'nada' | 'pedida' | 'hecha' | 'lista' | 'fallo';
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
  photos: Partial<Record<StillId, TakeStatus>>;
  /** Estimado de lo pedido a Higgsfield para este rostro, en centavos de dólar. */
  spentCents: number;
}
