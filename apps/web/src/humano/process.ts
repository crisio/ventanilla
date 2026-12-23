/**
 * Convierte el retrato y sus fotos en el paquete que usa el tótem: ubica la cara en cada una, revisa
 * que sirva, empareja el color y recorta. Corre en el navegador; las imágenes no salen de ahí.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { type Box, FRAME, type HumanPack, type PackPhoto, type PhotoId, photoOf } from '@ventanilla/core';
import { type Affine, apply, IDENTITY, type Point } from './affine.ts';
import { EYES, OVAL } from './mesh-face.ts';
import { distance, fitHead, measureLips, type Point3, quantile } from './shape.ts';

const { width: W, height: H } = FRAME;
/** Se guarda tan grande como venga, hasta aquí: la pantalla del tótem es de 1080 × 1920. */
const MAX_SCALE = 1.5;
/** Hasta dónde llega lo que se toma de cada foto, alrededor de la cara. Un poco más que el último anillo de la malla. */
const REACH = 1.95;
/** Frente, nariz y mejillas altas: piel que casi no cambia con la boca ni con los párpados. */
const STILL_SKIN = [151, 9, 108, 337, 69, 299, 6, 197, 195, 5, 50, 280, 117, 346, 118, 347, 101, 330, 36, 266] as const;

export interface Portrait {
  points: Point3[];
  poster: Blob;
  eyes: [number, number];
  face: Box;
  crop: Box;
  /** Píxeles de la imagen guardada por cada uno del cuadro de 720 × 1280. */
  scale: number;
  /** Color de la piel, para emparejar las fotos. */
  skin: ReturnType<typeof tones>;
}
export interface PhotoResult {
  photo: PackPhoto;
  blob: Blob;
  problems: string[];
}

/** Llena el cuadro sin deformar; lo que sobra se corta parejo. */
const cover = (ctx: CanvasRenderingContext2D, image: ImageBitmap, scale: number): void => {
  const k = Math.max((W * scale) / image.width, (H * scale) / image.height);
  ctx.drawImage(image, (W * scale - image.width * k) / 2, (H * scale - image.height * k) / 2, image.width * k, image.height * k);
};

async function open(blob: Blob, what: string): Promise<ImageBitmap> {
  const image = await createImageBitmap(blob).catch(() => null);
  if (!image) throw new Error(`No se pudo abrir ${what}.`);
  if (Math.abs(image.width / image.height / (W / H) - 1) > 0.06) {
    image.close();
    throw new Error(`Debe estar en vertical 9:16; ${what} mide otra cosa.`);
  }
  return image;
}

/** Qué tanto abre cada ojo, comparado con su ancho. */
function eyeOpening(p: readonly Point3[]): number {
  const far = (a: number, b: number) => Math.hypot(p[a]![0] - p[b]![0], p[a]![1] - p[b]![1]);
  return mean(EYES.map((ring) => (far(ring[4], ring[12]) + far(ring[3], ring[13]) + far(ring[5], ring[11])) / 3 / far(ring[0], ring[8])));
}

export class Studio {
  private readonly page = canvas(W, H);

  private constructor(private readonly model: FaceLandmarker) {}

  static async open(): Promise<Studio> {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const base = new URL(`${import.meta.env.BASE_URL}vision`, location.origin).href;
    const model = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(base), {
      baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 2,
    });
    return new Studio(model);
  }

  close(): void {
    this.model.close();
  }

  /** Todas las caras de una imagen, la más grande primero, en píxeles del cuadro de 720 × 1280. */
  private faces(image: ImageBitmap): Point3[][] {
    cover(this.page.ctx, image, 1);
    return this.model.detect(this.page.el).faceLandmarks
      .map((f) => f.map((p) => [p.x * W, p.y * H, p.z * W] as Point3))
      .sort((a, b) => boxOf(b)[2] - boxOf(a)[2]);
  }

  /** El retrato ya limpio, del que salen todas las fotos. */
  async portrait(blob: Blob): Promise<Portrait> {
    const image = await open(blob, 'el retrato');
    try {
      const faces = this.faces(image);
      if (!faces.length) throw new Error('No se ve ninguna cara en el retrato.');
      if (faces.length > 1) throw new Error('En el retrato hay más de una cara.');
      const points = faces[0]!;
      const face = boxOf(OVAL.map((i) => points[i]!));
      if (face[2] < W * 0.2) throw new Error('La cara se ve muy pequeña en el retrato: escoja uno más cercano.');
      if (face[2] > W * 0.62) throw new Error('La cara está demasiado cerca en el retrato: deben verse los hombros.');
      if (face[0] < 0 || face[1] < 0 || face[0] + face[2] > W || face[1] + face[3] > H) throw new Error('La cara se sale del retrato.');
      const lips = measureLips(points, IDENTITY);
      if (lips.gap > lips.width * 0.08) throw new Error('En el retrato la boca está abierta: los labios deben estar juntos.');
      if (eyeOpening(points) < 0.16) throw new Error('En el retrato los ojos están cerrados.');

      const scale = Math.min(MAX_SCALE, Math.max(1, Math.min(image.width / W, image.height / H)));
      const page = canvas(Math.round(W * scale), Math.round(H * scale));
      cover(page.ctx, image, page.el.width / W);
      const [cx, cy] = [face[0] + face[2] / 2, face[1] + face[3] / 2];
      const [left, top] = [Math.max(0, Math.floor(cx - (face[2] / 2) * REACH)), Math.max(0, Math.floor(cy - (face[3] / 2) * REACH))];
      const eyes = [33, 133, 362, 263].map((i) => points[i]!);
      return {
        points, face, scale: page.el.width / W,
        poster: await toWebp(page.el, 0.9),
        eyes: [round(mean(eyes.map((p) => p[0])), 1), round(mean(eyes.map((p) => p[1])), 1)],
        crop: [left, top, Math.min(W, Math.ceil(cx + (face[2] / 2) * REACH)) - left, Math.min(H, Math.ceil(cy + (face[3] / 2) * REACH)) - top],
        skin: tones(page.ctx.getImageData(0, 0, page.el.width, page.el.height), spots(points, IDENTITY), page.el.width / W),
      };
    } finally {
      image.close();
    }
  }

  async photo(ref: Portrait, id: PhotoId, blob: Blob): Promise<PhotoResult> {
    const image = await open(blob, 'la foto');
    try {
      const faces = this.faces(image);
      if (!faces.length) throw new Error('No se ve ninguna cara.');
      if (faces.length > 1) throw new Error('Hay más de una cara.');
      const points = faces[0]!;
      const size = ref.face[2];
      const fit = fitHead(ref.points, points);
      if (!fit || distance(fit.affine, IDENTITY, ref.face) > size * 0.2) throw new Error('La cabeza está en otro lugar o de otro tamaño que en el retrato.');

      const problems: string[] = [];
      if (distance(fit.affine, IDENTITY, ref.face) > size * 0.09) problems.push('La cabeza se movió respecto al retrato.');
      const [calm, lips] = [measureLips(ref.points, IDENTITY), measureLips(points, fit.affine)];
      const open = lips.gap / calm.width;
      const { part } = photoOf(id);
      // Con estos sonidos los labios se separan; con la «u» y la «s», apenas.
      const least = id === 'a' ? 0.16 : id === 'e' || id === 'o' ? 0.08 : 0;
      if (part === 'boca' && open < least) problems.push('La boca quedó casi cerrada.');
      if (part === 'cara' && id !== 'alegre' && id !== 'sonrisa' && open > 0.12) problems.push('La boca quedó abierta.');
      const [before, now] = [eyeOpening(ref.points), eyeOpening(points)];
      if (id === 'cerrados' && now > before * 0.5) problems.push('Los ojos no quedaron cerrados.');
      if (part === 'boca' && now < before * 0.55) problems.push('Cerró los ojos.');

      const { scale, crop } = ref;
      const page = canvas(Math.round(W * scale), Math.round(H * scale));
      cover(page.ctx, image, scale);
      const pixels = page.ctx.getImageData(0, 0, page.el.width, page.el.height);
      const gain = toneGain(tones(pixels, spots(ref.points, fit.affine), scale), ref.skin);
      if (gain.some((g) => g < 0.8 || g > 1.25)) problems.push('Cambió la luz o el color de la piel.');
      paint(pixels, gain);
      page.ctx.putImageData(pixels, 0, 0);
      const cut = canvas(Math.round(crop[2] * scale), Math.round(crop[3] * scale));
      cut.ctx.drawImage(page.el, crop[0] * scale, crop[1] * scale, crop[2] * scale, crop[3] * scale, 0, 0, cut.el.width, cut.el.height);
      return { photo: { file: `${id}.webp`, points: points.flatMap((p) => [round(p[0], 1), round(p[1], 1)]) }, blob: await toWebp(cut.el, 0.88), problems };
    } finally {
      image.close();
    }
  }
}

const spots = (points: readonly Point3[], head: Affine) => STILL_SKIN.map((i) => apply(head, [points[i]![0], points[i]![1]]));

export const assemble = (id: string, name: string, ref: Portrait, photos: Partial<Record<PhotoId, PackPhoto>>): HumanPack => ({
  v: 2, id, name, width: W, height: H, poster: 'retrato.webp', eyes: ref.eyes, face: ref.face, crop: ref.crop,
  points: ref.points.flatMap((p) => p.map((v) => round(v, 1))),
  photos,
});

/* ─────────────── color ─────────────── */

type Tone = readonly [number, number, number];

/** Color medio de la piel en cada punto. */
function tones({ data, width }: ImageData, spots: readonly Point[], k: number): Tone[] {
  const r = Math.round(3 * k);
  return spots.map(([x, y]) => {
    const sum = [0, 0, 0];
    const [cx, cy] = [Math.round(x * k), Math.round(y * k)];
    for (let v = cy - r; v <= cy + r; v++) for (let u = cx - r; u <= cx + r; u++) for (let c = 0; c < 3; c++) sum[c]! += data[(v * width + u) * 4 + c]!;
    return sum.map((s) => s / (2 * r + 1) ** 2) as unknown as Tone;
  });
}

/** Por cuánto multiplicar cada canal para que la piel sea la del retrato. Un punto raro no manda. */
const toneGain = (now: Tone[], want: Tone[]): number[] => [0, 1, 2].map((c) => quantile(now.map((t, i) => want[i]![c]! / Math.max(1, t[c]!)), 0.5));

function paint({ data }: ImageData, gain: number[]): void {
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = data[i + c]! * gain[c]!;
}

/* ─────────────── piezas ─────────────── */

function canvas(width: number, height: number): { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  const ctx = el.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  return { el, ctx };
}

const toWebp = (el: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((ok, bad) => el.toBlob((b) => (b?.type === 'image/webp' ? ok(b) : bad(new Error('Este navegador no guarda imágenes WebP: use Chrome.'))), 'image/webp', quality));

function boxOf(points: readonly (readonly number[])[]): Box {
  const [xs, ys] = [points.map((p) => p[0]!), points.map((p) => p[1]!)];
  const [l, t] = [Math.min(...xs), Math.min(...ys)];
  return [Math.round(l), Math.round(t), Math.round(Math.max(...xs) - l), Math.round(Math.max(...ys) - t)];
}

const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
const round = (x: number, digits: number): number => Number(x.toFixed(digits));
