/**
 * Convierte lo filmado en lo que usa el tótem: sigue la cabeza en cada toma, revisa que sirva y
 * recorta las bocas. Corre en el navegador de quien arma el rostro; las imágenes no salen de ahí.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { type Affine, type Box, type ClipId, FRAME, type HumanClip, type HumanMouth, type HumanPack, shotOf } from '@ventanilla/core';
import { apply, headAt, IDENTITY, invert, mix, type Point } from './affine.ts';
import { OVAL } from './mesh-face.ts';
import {
  chooseMouths, closeLoop, distance, fitHead, type HeadFit, type Lips, lipShapes, measureLips, type Point3, quantile, smoothTrack,
} from './shape.ts';

const { width: W, height: H } = FRAME;
/** Muestras por segundo, las mismas para todas las tomas. */
const FPS = 24;
const SMOOTHING = 1;
/** Cuántas bocas se guardan. */
const MOUTHS = { min: 110, max: 200 } as const;
/** Más grandes que en el video: al enderezarlas y volverlas a girar pierden menos filo. */
const CELL_SCALE = 1.5;
/** Lado máximo de la imagen con todas: lo que aguanta cualquier tarjeta gráfica. */
const ATLAS = 4096;

export interface Reference {
  /** Los 478 puntos de la cara en el retrato. */
  points: Point3[];
  /** WebP de FRAME.width × FRAME.height. */
  poster: Blob;
  eyes: [number, number];
  face: Box;
}
export interface ClipResult {
  clip: HumanClip;
  blob: Blob;
  problems: string[];
}
export interface MouthResult {
  mouth: HumanMouth;
  /** WebP con todas las bocas. */
  blob: Blob;
  problems: string[];
}

interface Sample {
  time: number;
  points: Point3[] | null;
  fit: HeadFit | null;
  others: number;
}
interface Take {
  seconds: number;
  samples: Sample[];
}

/** Quijada, de oreja a oreja por debajo de la boca. */
const JAW = [397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172];
/** Piel alrededor de la boca que casi no se mueve: ahí se compara el color. */
const SKIN = [205, 425, 207, 427, 187, 411, 192, 416, 214, 434, 212, 432, 164, 203, 423] as const;

export class Studio {
  private readonly page = canvas(W, H);

  private constructor(private readonly model: FaceLandmarker) {}

  static async open(): Promise<Studio> {
    if (!('VideoFrame' in globalThis)) throw new Error('Este navegador no puede procesar video: use Chrome.');
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const base = new URL(`${import.meta.env.BASE_URL}vision`, location.origin).href;
    const files = await FilesetResolver.forVisionTasks(base);
    // Cuadro por cuadro y no en modo video: ahí suaviza por su cuenta y llega tarde.
    const model = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${base}/face_landmarker.task`, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 2,
    });
    return new Studio(model);
  }

  async reference(portrait: Blob): Promise<Reference> {
    const image = await createImageBitmap(portrait).catch(() => null);
    if (!image) throw new Error('No se pudo abrir el retrato.');
    // Llena el cuadro sin deformar; lo que sobra se corta parejo.
    const k = Math.max(W / image.width, H / image.height);
    const { ctx, el } = this.page;
    ctx.drawImage(image, (W - image.width * k) / 2, (H - image.height * k) / 2, image.width * k, image.height * k);
    image.close();
    const faces = this.look();
    if (!faces.length) throw new Error('No se ve ninguna cara en el retrato.');
    if (faces.length > 1) throw new Error('En el retrato hay más de una cara.');
    const points = faces[0]!;
    const face = boxOf(OVAL.map((i) => points[i]!));
    if (face[2] < W * 0.14) throw new Error('La cara se ve muy pequeña en el retrato: escoja uno más cercano.');
    if (face[2] > W * 0.62) throw new Error('La cara está demasiado cerca en el retrato: deben verse los hombros.');
    if (face[0] < 0 || face[1] < 0 || face[0] + face[2] > W || face[1] + face[3] > H) throw new Error('La cara se sale del retrato.');
    const lips = measureLips(points, IDENTITY);
    if (lips.gap > lips.width * 0.08) throw new Error('En el retrato la boca está abierta: escoja uno con los labios juntos.');
    const eyes = [33, 133, 362, 263].map((i) => points[i]!);
    return {
      points,
      poster: await toWebp(el, 0.92),
      eyes: [round(mean(eyes.map((p) => p[0])), 1), round(mean(eyes.map((p) => p[1])), 1)],
      face,
    };
  }

  async clip(ref: Reference, id: ClipId, video: Blob, onProgress?: (ratio: number) => void, signal?: AbortSignal): Promise<ClipResult> {
    const shot = shotOf(id);
    const thumbs: Uint8ClampedArray[] = [];
    const take = await this.follow(ref, video, (_, i, n) => {
      if (i === 0 || i === n - 1) thumbs.push(thumb(this.page.el));
    }, onProgress, signal);
    const problems: string[] = [];
    const seen = usable(take.samples);
    checkFace(take, seen, problems);
    if (take.seconds < shot.seconds * 0.7) problems.push('Quedó más corta de lo pedido.');

    const near = mouthArea(ref);
    const size = ref.face[2];
    let track = steady(take.samples, seen);
    track = closeLoop(smoothTrack(track, SMOOTHING), near, size * 0.012, 8);

    if (track.some((m) => leaves(m, ref.face))) problems.push('La cara se sale del cuadro.');
    const sizes = take.samples.flatMap((s, i) => (seen[i] ? [s.fit!.size] : []));
    if (quantile(sizes, 0.97) / quantile(sizes, 0.03) > 1.15) problems.push('La cámara se acerca o se aleja.');
    const [start, end] = [track[0]!, track[track.length - 1]!];
    if (distance(start, IDENTITY, ref.face) > size * 0.14) problems.push('No empieza como el retrato: el encuadre es otro.');
    else if (changed(await thumbOf(ref.poster), thumbs[0]!) > JUMP * 1.3) problems.push('No se parece al retrato: cambió la ropa, la luz o el fondo.');
    if (distance(start, end, ref.face) > size * 0.07 || changed(thumbs[0]!, thumbs[1]!) > JUMP) problems.push('No termina donde empezó: se notaría el salto.');

    if (shot.closedLips) {
      const calm = measureLips(ref.points, IDENTITY);
      const open = take.samples.filter((s, i) => seen[i] && measureLips(s.points!, s.fit!.affine).gap > calm.width * 0.09).length;
      if (open >= 3) problems.push('Mueve los labios: vuelva a filmarla.');
    }
    return { clip: { file: `${id}.${extension(video)}`, seconds: round(take.seconds, 3), head: track.flatMap(tidy) }, blob: video, problems };
  }

  async mouth(ref: Reference, video: Blob, onProgress?: (ratio: number) => void, signal?: AbortSignal): Promise<MouthResult> {
    // Alrededor de la boca, con aire para lo que se mueva la cabeza y al tamaño original del video.
    const [ax, ay, aw, ah] = mouthArea(ref);
    const room: Box = [Math.floor(ax - aw * 0.4), Math.floor(ay - ah * 0.3), Math.ceil(aw * 1.8), Math.ceil(ah * 1.7)];
    const cuts: HTMLCanvasElement[] = [];
    const take = await this.follow(ref, video, (image) => {
      const detail = Math.min(2, image.displayWidth / W);
      const [sx, sy] = [image.displayWidth / W, image.displayHeight / H];
      const c = canvas(Math.round(room[2] * detail), Math.round(room[3] * detail));
      c.ctx.drawImage(image, room[0] * sx, room[1] * sy, room[2] * sx, room[3] * sy, 0, 0, c.el.width, c.el.height);
      cuts.push(c.el);
    }, (r) => onProgress?.(r * 0.9), signal);

    const problems: string[] = [];
    const seen = usable(take.samples);
    checkFace(take, seen, problems);
    const even = smoothTrack(steady(take.samples, seen), SMOOTHING).flat();
    // Cada recorte es de un cuadro de verdad: la cabeza, en el instante de ese cuadro.
    const track = take.samples.map((s) => headAt(even, FPS, s.time));
    const size = ref.face[2];
    const middle = track[Math.floor(track.length / 2)]!;
    if (track.some((m) => distance(m, middle, ref.face) > size * 0.16)) problems.push('Mueve mucho la cabeza: los labios pueden salir borrosos o torcidos.');

    const calm = measureLips(ref.points, IDENTITY);
    const lips = take.samples.map((s, i): Lips => (seen[i] ? measureLips(s.points!, track[i]!) : calm));
    const unit = calm.width;
    if (quantile(lips.map((l) => l.gap), 0.97) < unit * 0.16) throw new Error('Casi no abre la boca: vuelva a filmarla.');
    if (quantile(lips.map((l) => l.width), 0.97) - quantile(lips.map((l) => l.width), 0.03) < unit * 0.08) problems.push('Falta variedad: casi no estira ni redondea los labios.');
    if (lips.filter((l) => l.gap < unit * 0.04).length < 6) problems.push('Casi no junta los labios: la "m" y la "p" se verán flojas.');
    const shapes = lipShapes(lips, calm);

    // La caja: de la base de la nariz a debajo de la barbilla más abierta, y ancha como la quijada.
    const spread = take.samples.flatMap((s, i) => (seen[i] ? JAW.map((k) => apply(invert(track[i]!), [s.points![k]![0], s.points![k]![1]])) : []));
    const box = fitBox(ref, quantile(spread.map((p) => p[1]), 0.995));
    const { k, cell } = cellSize(box);
    const bench = canvas(cell[0], cell[1]);
    const straighten = (i: number): ImageData => {
      const { ctx } = bench;
      const [a, b, c, d, e, f] = invert(track[i]!);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cell[0], cell[1]);
      ctx.setTransform(k * a, k * b, k * c, k * d, k * (e - box[0]), k * (f - box[1]));
      ctx.drawImage(cuts[i]!, ...room);
      return ctx.getImageData(0, 0, cell[0], cell[1]);
    };
    const spots = SKIN.map((i): Point => [ref.points[i]![0] - box[0], ref.points[i]![1] - box[1]]).filter(([x, y]) => x > 4 && y > 4 && x < box[2] - 4 && y < box[3] - 4);
    const poster = await createImageBitmap(ref.poster);
    const model = canvas(cell[0], cell[1]);
    model.ctx.drawImage(poster, ...box, 0, 0, cell[0], cell[1]);
    poster.close();
    const skin = tones(model.ctx.getImageData(0, 0, cell[0], cell[1]), spots, k);
    const looks = track.map((_, i) => {
      const image = straighten(i);
      return { edges: edges(image), gain: toneGain(tones(image, spots, k), skin) };
    });
    // Contra sus vecinas en el tiempo: 1 es lo normal; menos, movida o borrosa.
    const around = (i: number, reach: number) => looks.slice(Math.max(0, i - reach), i + reach + 1);
    const good = looks.map((l, i) => seen[i]! && distance(track[i]!, IDENTITY, box) < size * 0.28 && l.edges > 0.55 * quantile(around(i, 6).map((x) => x.edges), 0.5));
    if (good.filter(Boolean).length < MOUTHS.min / 2) throw new Error('Muy pocos cuadros sirven: la toma está borrosa o la cara no se ve bien.');
    const rest = restOf(lips, good, calm);
    const chosen = chooseMouths(shapes, good, rest, MOUTHS.min, MOUTHS.max);

    let columns = Math.min(Math.floor(ATLAS / cell[0]), Math.ceil(Math.sqrt((chosen.length * cell[1]) / cell[0])));
    while (Math.ceil(chosen.length / columns) * cell[1] > ATLAS) columns++;
    const sheet = canvas(columns * cell[0], Math.ceil(chosen.length / columns) * cell[1]);
    for (const [n, i] of chosen.entries()) {
      signal?.throwIfAborted();
      const image = straighten(i);
      // El color se corrige parejo entre vecinas: si cambiara de una a otra, la piel titilaría.
      paint(image, [0, 1, 2].map((c) => mean(around(i, 3).map((l) => l.gain[c]!))));
      sheet.ctx.putImageData(image, (n % columns) * cell[0], Math.floor(n / columns) * cell[1]);
    }
    const blob = await toWebp(sheet.el, 0.9);
    onProgress?.(1);
    const mouth: HumanMouth = {
      file: 'boca.webp', columns, count: chosen.length, cell, box,
      shapes: chosen.flatMap((i) => shapes[i]!.map((v) => round(v, 3))),
      rest: chosen.indexOf(rest),
    };
    return { mouth, blob, problems };
  }

  close(): void {
    this.model.close();
  }

  /** Las caras de lo que haya en la hoja, de la más grande a la más chica. */
  /** Todas las caras de una imagen, la más grande primero. `draw` la pone en un cuadro de 720 × 1280. */
  facesIn(draw: (ctx: CanvasRenderingContext2D) => void): Point3[][] {
    draw(this.page.ctx);
    return this.look();
  }

  private look(): Point3[][] {
    return this.model.detect(this.page.el).faceLandmarks
      .map((f) => f.map((p) => [p.x * W, p.y * H, p.z * W] as Point3))
      .sort((a, b) => boxOf(b)[2] - boxOf(a)[2]);
  }

  /** Recorre el video cuadro por cuadro y ubica la cabeza en cada uno. */
  private async follow(ref: Reference, video: Blob, see: (image: VideoFrame, index: number, count: number) => void, onProgress?: (ratio: number) => void, signal?: AbortSignal): Promise<Take> {
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    const url = URL.createObjectURL(video);
    try {
      el.src = url;
      await event(el, 'loadeddata', signal);
      const { videoWidth: w, videoHeight: h, duration } = el;
      if (Math.abs(w / h / (W / H) - 1) > 0.03) throw new Error('El video no está en vertical 9:16.');
      if (!Number.isFinite(duration) || duration < 1.5) throw new Error('El video es demasiado corto.');
      const n = Math.round(duration * FPS);
      const samples: Sample[] = [];
      for (let i = 0; i < n; i++) {
        signal?.throwIfAborted();
        const seeked = event(el, 'seeked', signal);
        el.currentTime = Math.min((i + 0.5) / FPS, duration - 0.001);
        await seeked;
        // Vale el instante que trae el cuadro y no el pedido: a 30 por segundo no coinciden, y a veces
        // el navegador entrega todavía el anterior.
        const image = new VideoFrame(el);
        const time = image.timestamp / 1e6;
        this.page.ctx.drawImage(image, 0, 0, W, H);
        see(image, i, n);
        image.close();
        const faces = this.look();
        const points = faces[0] ?? null;
        const own = points ? boxOf(points)[2] : 0;
        samples.push({ time, points, fit: points && fitHead(ref.points, points), others: faces.filter((f) => boxOf(f)[2] > own * 0.4).length - 1 });
        onProgress?.((i + 1) / n);
      }
      return { seconds: duration, samples };
    } finally {
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    }
  }
}

export function assemble(id: string, name: string, ref: Reference, clips: Partial<Record<ClipId, HumanClip>>, mouth: HumanMouth | null): HumanPack {
  return { v: 1, id, name, width: W, height: H, fps: FPS, poster: 'retrato.webp', eyes: ref.eyes, face: ref.face, clips, mouth };
}

/* ─────────────── la cabeza ─────────────── */

/** Qué muestras son de fiar: con cara y con los puntos donde deben ir. */
function usable(samples: Sample[]): boolean[] {
  const typical = quantile(samples.flatMap((s) => (s.fit ? [s.fit.error] : [])), 0.5);
  return samples.map((s) => s.fit !== null && s.fit.error < Math.max(2.5, typical * 3));
}

function checkFace({ samples }: Take, seen: boolean[], problems: string[]): void {
  const lost = seen.filter((ok) => !ok).length / seen.length;
  if (lost > 0.2) throw new Error('La cara no se ve en buena parte de la toma.');
  if (lost > 0.04) problems.push('La cara se pierde por momentos.');
  if (samples.filter((s) => s.others > 0).length >= 3) throw new Error('Aparece otra cara en la toma.');
}

/** Una muestra por cada 1/FPS exacto; donde no hubo dato, lo que haya entre las vecinas. */
function steady(samples: Sample[], seen: boolean[]): Affine[] {
  const known = samples.flatMap((s, i) => (seen[i] ? [{ t: s.time, m: s.fit!.affine }] : [])).filter((s, i, all) => i === 0 || s.t > all[i - 1]!.t);
  let k = 0;
  return samples.map((_, i) => {
    const t = i / FPS;
    while (k < known.length - 2 && known[k + 1]!.t < t) k++;
    const [a, b] = [known[k]!, known[k + 1] ?? known[k]!];
    return b.t === a.t ? a.m : mix(a.m, b.m, Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))));
  });
}

const leaves = (m: Affine, [x, y, w, h]: Box): boolean =>
  [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].some(([px, py]) => {
    const [u, v] = apply(m, [px!, py!]);
    return u < 0 || v < 0 || u > W || v > H;
  });

/* ─────────────── la boca ─────────────── */

/** Más o menos dónde cae la boca en el retrato, para escoger qué mirar. */
function mouthArea(ref: Reference): Box {
  const top = ref.points[2]![1];
  const chin = ref.points[152]![1];
  const [l, r] = [ref.points[172]![0], ref.points[397]![0]];
  return [l, top, r - l, (chin - top) * 1.4];
}

function fitBox(ref: Reference, lowest: number): Box {
  const p = ref.points;
  const top = Math.floor(p[2]![1]);
  const bottom = Math.min(H, Math.ceil(lowest + (p[152]![1] - top) * 0.08));
  const middle = (p[61]![0] + p[291]![0]) / 2;
  const half = Math.ceil(Math.max(middle - p[172]![0], p[397]![0] - middle, (p[291]![0] - p[61]![0]) * 0.9));
  const left = Math.max(0, Math.floor(middle - half));
  return [left, top, Math.min(W - left, half * 2), bottom - top];
}

/** El tamaño más grande con el que caben todas en una imagen. */
function cellSize(box: Box): { k: number; cell: [number, number] } {
  for (let k = CELL_SCALE; ; k -= 0.05) {
    const cell: [number, number] = [Math.round(box[2] * k), Math.round(box[3] * k)];
    if (Math.ceil(MOUTHS.max / Math.floor(ATLAS / cell[0])) * cell[1] <= ATLAS) return { k, cell };
  }
}

/** La más parecida a la boca del retrato. */
function restOf(lips: Lips[], good: boolean[], calm: Lips): number {
  const off = lips.map((l, i) => (good[i] ? l.gap * 3 + Math.abs(l.width - calm.width) + Math.abs(l.upper - calm.upper) + Math.abs(l.lower - calm.lower) : Infinity));
  return off.indexOf(Math.min(...off));
}

/** Cuánto detalle tiene la imagen. */
function edges({ data, width, height }: ImageData): number {
  const g = (i: number) => data[i]! + 2 * data[i + 1]! + data[i + 2]!;
  let sum = 0;
  for (let y = 2; y < height - 2; y += 2) for (let x = 2; x < width - 2; x += 2) {
    const i = (y * width + x) * 4;
    sum += Math.abs(4 * g(i) - g(i - 8) - g(i + 8) - g(i - width * 8) - g(i + width * 8));
  }
  return sum;
}

type Tone = readonly [number, number, number];

/** Color medio de la piel en cada punto. */
export function tones({ data, width }: ImageData, spots: readonly Point[], k: number): Tone[] {
  const r = Math.round(3 * k);
  return spots.map(([x, y]) => {
    const sum = [0, 0, 0];
    const [cx, cy] = [Math.round(x * k), Math.round(y * k)];
    for (let v = cy - r; v <= cy + r; v++) for (let u = cx - r; u <= cx + r; u++) for (let c = 0; c < 3; c++) sum[c]! += data[(v * width + u) * 4 + c]!;
    return sum.map((s) => s / (2 * r + 1) ** 2) as unknown as Tone;
  });
}

/** Por cuánto multiplicar cada canal para que la piel sea la del retrato. Un punto raro no manda. */
export const toneGain = (now: Tone[], want: Tone[]): number[] => [0, 1, 2].map((c) => quantile(now.map((t, i) => want[i]![c]! / Math.max(1, t[c]!)), 0.5));

export function paint({ data }: ImageData, gain: number[]): void {
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = data[i + c]! * gain[c]!;
}

/* ─────────────── piezas ─────────────── */

/** Diferencia, de 0 a 255, a partir de la cual el corte entre dos tomas se nota. */
const JUMP = 14;
const THUMB = [36, 64] as const;

function thumb(source: CanvasImageSource): Uint8ClampedArray {
  const { ctx } = canvas(THUMB[0], THUMB[1]);
  ctx.drawImage(source, 0, 0, THUMB[0], THUMB[1]);
  return ctx.getImageData(0, 0, THUMB[0], THUMB[1]).data;
}
async function thumbOf(blob: Blob): Promise<Uint8ClampedArray> {
  const image = await createImageBitmap(blob);
  const t = thumb(image);
  image.close();
  return t;
}

/** Cuánto cambia el 5 % que más cambia. Un tinte parejo no cuenta: el tótem funde entre tomas. */
function changed(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  const shift = [0, 1, 2].map((c) => mean(Array.from({ length: a.length / 4 }, (_, i) => b[i * 4 + c]! - a[i * 4 + c]!)));
  return quantile(Array.from({ length: a.length / 4 }, (_, i) => mean([0, 1, 2].map((c) => Math.abs(b[i * 4 + c]! - a[i * 4 + c]! - shift[c]!)))), 0.95);
}

export function canvas(width: number, height: number): { el: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  const ctx = el.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  return { el, ctx };
}

export const toWebp = (el: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((ok, bad) => el.toBlob((b) => (b?.type === 'image/webp' ? ok(b) : bad(new Error('Este navegador no guarda imágenes WebP: use Chrome.'))), 'image/webp', quality));

function event(el: HTMLVideoElement, name: string, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, bad) => {
    const end = (run: () => void) => {
      el.removeEventListener(name, done);
      el.removeEventListener('error', failed);
      signal?.removeEventListener('abort', stopped);
      run();
    };
    const done = () => end(ok);
    const failed = () => end(() => bad(new Error('Este navegador no pudo abrir el video.')));
    const stopped = () => end(() => bad(signal!.reason));
    el.addEventListener(name, done);
    el.addEventListener('error', failed);
    signal?.addEventListener('abort', stopped);
  });
}

export function boxOf(points: readonly (readonly number[])[]): Box {
  const [xs, ys] = [points.map((p) => p[0]!), points.map((p) => p[1]!)];
  const [l, t] = [Math.min(...xs), Math.min(...ys)];
  return [Math.round(l), Math.round(t), Math.round(Math.max(...xs) - l), Math.round(Math.max(...ys) - t)];
}

const extension = (b: Blob): string => (b.type.includes('mp4') ? 'mp4' : 'webm');
export const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
export const round = (x: number, digits: number): number => Number(x.toFixed(digits));
const tidy = (m: Affine): number[] => m.map((v, i) => round(v, i < 4 ? 5 : 2));
