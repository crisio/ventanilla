/**
 * La receta para armar un rostro realista solo con fotos, sin filmar nada.
 *
 * Primero un retrato; después, la misma foto editada una docena de veces cambiando una sola cosa:
 * la boca de cada sonido, los ojos cerrados o la expresión. El tótem las mezcla en vivo sobre una
 * malla de la cara, así que nunca se repite, sigue con la mirada a quien tiene enfrente y pesa
 * menos de 2 MB. Con el modelo de imágenes más barato cuesta unos 4 créditos de Higgsfield.
 *
 * Como en `humano.ts`, solo se describe con palabras: el rostro es inventado.
 */
import { type Box, type HumanPack, inHis, isPackFileName, packFiles, type Persona, readPack } from './humano.ts';

export const PHOTOS = ['a', 'e', 'o', 'u', 'f', 's', 'cerrados', 'sonrisa', 'alegre', 'preocupada', 'atenta', 'piensa'] as const;
export type PhotoId = (typeof PHOTOS)[number];

export interface Photo {
  id: PhotoId;
  /** Cómo se llama en la consola. */
  title: string;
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

const noun = (p: Persona): string => (p.gender === 'mujer' ? 'woman' : 'man');
const SAME = 'same head position and size, same framing, same hair, clothes, wall and light, pixel-aligned with the original';

/** Deja el retrato escogido listo para editarlo: la pared lisa y los labios juntos. De esta foto salen todas las demás. */
export const cleanPrompt = (p: Persona): string => inHis(p, [
  `Edit this exact photo. Keep the same ${noun(p)}, same face, ${SAME.replace(', wall', '')}.`,
  'Changes: remove every object hanging on or standing against the wall, so the background is only a plain, smooth, softly lit wall of the same color.',
  'Remove any logo, badge, embroidery or text on the clothes.',
  'Her mouth is relaxed and gently closed in a calm, kind, neutral expression, lips touching. Eyes open, looking straight into the lens. Photorealistic, natural skin texture.',
].join(' '));

export const photoPrompt = (p: Persona, id: PhotoId): string => inHis(p, `Edit this exact photo. Keep the same ${noun(p)}, ${SAME}. ${photoOf(id).change} Photorealistic, natural.`);

/** Con qué se hizo la primera Lucía. Precio por imagen, en créditos de Higgsfield. */
export const PHOTO_MODELS = {
  portrait: { id: 'soul_2', name: 'Soul 2.0', credits: 0.12 },
  edit: { id: 'muse_image_2_0', name: 'Muse Image 2.0', credits: 0.25 },
} as const;

/** Lo que cuesta un rostro: cuatro retratos para escoger, la limpieza y las fotos. */
export const photoCredits = (ids: readonly PhotoId[] = PHOTOS): number =>
  Math.round((4 * PHOTO_MODELS.portrait.credits + (1 + ids.length) * PHOTO_MODELS.edit.credits) * 100) / 100;

/* ─────────────── lo que recibe el tótem ─────────────── */

/** Puntos de la cara que da MediaPipe, con los del iris. */
export const FACE_POINTS = 478;

export interface PackPhoto {
  file: string;
  /** Dónde quedó cada punto de la cara en esa foto: x, y, en píxeles del retrato. */
  points: number[];
}
export interface PhotoPack {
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

/** Revisa un paquete de fotos antes de guardarlo o de mostrarlo. `null` si algo no cuadra. */
export function readPhotoPack(raw: unknown): PhotoPack | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.v !== 2 || typeof p.id !== 'string' || !/^[\w-]{1,64}$/.test(p.id) || typeof p.name !== 'string' || p.name.length > 80) return null;
  if (!size(p.width) || !size(p.height) || !isPackFileName(p.poster)) return null;
  const { width, height, poster } = p;
  if (!nums(p.eyes, 2, 4096) || !nums(p.face, 4, 4096) || !nums(p.crop, 4, 4096) || !nums(p.points, FACE_POINTS * 3, 8192)) return null;
  const [x, y, w, h] = p.crop as [number, number, number, number];
  if (x < 0 || y < 0 || w < 16 || h < 16 || x + w > width + 0.5 || y + h > height + 0.5 || !(p.face[2]! > 0) || !(p.face[3]! > 0)) return null;
  if (!p.photos || typeof p.photos !== 'object') return null;
  const photos: PhotoPack['photos'] = {};
  for (const [id, f] of Object.entries(p.photos as Record<string, Record<string, unknown> | null>)) {
    if (!isPhotoId(id) || !f || !isPackFileName(f.file) || !nums(f.points, FACE_POINTS * 2, 8192)) return null;
    photos[id] = { file: f.file, points: f.points };
  }
  return { v: 2, id: p.id, name: p.name, width, height, poster, eyes: p.eyes as unknown as [number, number], face: p.face as unknown as Box, points: p.points, crop: p.crop as unknown as Box, photos };
}

export const photoPackFiles = (p: PhotoPack): string[] => [...new Set([p.poster, ...Object.values(p.photos).map((f) => f.file)])];

/** Un rostro realista, sea filmado o de fotos. */
export type FacePack = HumanPack | PhotoPack;
export const readFacePack = (raw: unknown): FacePack | null => readPhotoPack(raw) ?? readPack(raw);
export const facePackFiles = (p: FacePack): string[] => (p.v === 2 ? photoPackFiles(p) : packFiles(p));
