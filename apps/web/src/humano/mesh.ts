/**
 * La malla con la que un retrato cobra vida: los puntos de la cara, varios anillos alrededor para el
 * cabello y el cuello, y una cuadrícula para el resto. Solo cuentas, sin dibujo.
 *
 * Cada punto sabe a qué región pertenece, cuánto obedece a la cabeza y dónde quedó en cada foto.
 */
import { FACE_POINTS, type PhotoId, type PhotoPack } from '@ventanilla/core';
import { apply, IDENTITY, invert } from './affine.ts';
import type { Look } from './life.ts';
import { EYES, FACE_TRIANGLES, IRIS, MOUTH, OVAL } from './mesh-face.ts';
import { fitHead, type Point3 } from './shape.ts';

/** Tamaño de cada anillo respecto al contorno de la cara. Hasta el último llega lo que cambie una expresión. */
const RINGS = [1.1, 1.24, 1.42, 1.64, 1.9] as const;
const COLUMNS = 28;
const ROWS = 48;
/** Puntos de la cara que son vértices; los del iris solo se usan para medir. */
const SKIN = 468;

export interface Mesh {
  /** Vértices de la cara y sus anillos. */
  count: number;
  /** x, y, z, y cuánto obedece a la cabeza. */
  place: Float32Array;
  /** Boca, ojos, cejas, y cuánto se ve (el último anillo se funde con lo de atrás). */
  region: Float32Array;
  /** Primero la piel; al final los huecos: boca, ojo, ojo. */
  index: Uint16Array;
  skin: number;
  mouth: readonly [start: number, count: number];
  eyes: readonly [start: number, count: number];
  /** Por foto y por vértice: x, y en la foto; x, y que tendría la expresión con la cabeza quieta. */
  photos: Map<string, Float32Array>;
  /** De la cara quieta a cada foto: dos filas de tres números. */
  fits: Map<string, number[]>;
  /** Por foto: si tiene la boca abierta y cuánto se corrió el iris. */
  looks: Look[];
  grid: { place: Float32Array; region: Float32Array; index: Uint16Array };
  /** Centro y radio de cada iris. */
  iris: readonly (readonly [x: number, y: number, r: number])[];
  /** Alrededor de qué punto gira la cabeza. */
  pivot: readonly [number, number, number];
  /** Centro, altura junto al cuello y cuánto bajan hacia los lados. */
  shoulders: readonly [number, number, number];
}

const ease = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Medidas de la cara, derechas aunque la cabeza salga ladeada. */
interface Frame {
  cx: number;
  cy: number;
  /** Medio ancho y medio alto del contorno. */
  rx: number;
  ry: number;
  chin: number;
  /** De píxeles a la cara: 0 en los ojos, 1 en la barbilla hacia abajo; a lo ancho, en medios anchos. */
  at(x: number, y: number): [across: number, down: number];
  back: number;
}

function frameOf(points: readonly Point3[]): Frame {
  const oval = OVAL.map((i) => points[i]!);
  const xs = oval.map((p) => p[0]);
  const ys = oval.map((p) => p[1]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rx = (right - left) / 2;
  const mid = (a: number, b: number): [number, number] => [(points[a]![0] + points[b]![0]) / 2, (points[a]![1] + points[b]![1]) / 2];
  const l = mid(33, 133);
  const r = mid(362, 263);
  const eyes = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2] as const;
  const chin = points[152]!;
  const tall = Math.hypot(chin[0] - eyes[0], chin[1] - eyes[1]);
  const down = [(chin[0] - eyes[0]) / tall, (chin[1] - eyes[1]) / tall] as const;
  return {
    cx: (left + right) / 2, cy: (top + bottom) / 2, rx, ry: (bottom - top) / 2, chin: bottom,
    at: (x, y) => {
      const [dx, dy] = [x - eyes[0], y - eyes[1]];
      return [(dx * down[1] - dy * down[0]) / rx, (dx * down[0] + dy * down[1]) / tall];
    },
    back: rx * 0.75,
  };
}

/** Todo el cráneo y el cabello se mueven con la cabeza; el cuello cada vez menos; la pared, nada. */
function obeys(f: Frame, x: number, y: number): number {
  const d = Math.hypot((x - f.cx) / (f.rx * 1.45), (y - (f.cy - f.ry * 0.16)) / (f.ry * 1.42));
  return (1 - ease(0.96, 1.62, d)) * (1 - 0.9 * ease(f.chin - f.ry * 0.12, f.chin + f.ry * 0.85, y));
}

function regionsAt(f: Frame, eyes: { x: number; y: number; w: number }[], x: number, y: number): [number, number, number] {
  const [across, down] = f.at(x, y);
  const eye = Math.max(...eyes.map((e) => 1 - ease(0.95, 1.55, Math.hypot((x - e.x) / (e.w * 0.68), (y - e.y) / (e.w * 0.5)))));
  // De la base de la nariz para abajo, y a los lados hasta media mejilla.
  const mouth = ease(0.36, 0.6, down) * (1 - ease(0.86, 1.12, Math.abs(across))) * (1 - eye);
  const brow = 1 - ease(-0.22, 0.02, down);
  return [mouth, eye, brow * (1 - eye) * (1 - mouth)];
}

/** Dos orillas de un hueco, cosidas de una comisura a la otra. */
function stitch(ring: readonly number[]): number[] {
  const n = ring.length;
  const out: number[] = [];
  let [a, b] = [1, n - 1];
  out.push(ring[0]!, ring[a]!, ring[b]!);
  while (a + 1 < b) {
    out.push(ring[a]!, ring[a + 1]!, ring[b]!);
    a++;
    if (a + 1 < b) {
      out.push(ring[a]!, ring[b - 1]!, ring[b]!);
      b--;
    }
  }
  return out;
}

const triples = (flat: readonly number[]): Point3[] => Array.from({ length: FACE_POINTS }, (_, i) => [flat[i * 3]!, flat[i * 3 + 1]!, flat[i * 3 + 2]!]);

export function buildMesh(pack: PhotoPack): Mesh {
  const base = triples(pack.points);
  const f = frameOf(base);
  const eyes = ([[33, 133], [362, 263]] as const).map(([a, b]) => {
    const [p, q] = [base[a]!, base[b]!];
    return { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, w: Math.hypot(p[0] - q[0], p[1] - q[1]) };
  });
  const rim = OVAL.length;
  const count = SKIN + rim * RINGS.length;
  const place = new Float32Array(count * 4);
  const region = new Float32Array(count * 4);
  const put = (i: number, x: number, y: number, z: number, show: number) => {
    const [mouth, eye, brow] = regionsAt(f, eyes, x, y);
    place.set([x, y, z, obeys(f, x, y)], i * 4);
    region.set([mouth, eye, brow, show], i * 4);
  };
  for (let i = 0; i < SKIN; i++) put(i, ...base[i]!, 1);
  /** Los párpados son del ojo por completo, por más larga que sea la ceja. */
  for (const ring of EYES) for (const i of ring) region.set([0, 1, 0, 1], i * 4);
  for (const i of MOUTH) region.set([1, 0, 0, 1], i * 4);
  RINGS.forEach((s, r) => OVAL.forEach((o, k) => {
    const [x, y, z] = base[o]!;
    // Lejos de la cara la profundidad ya es la de atrás de la cabeza: ahí el giro casi no se nota.
    const deep = ease(1, RINGS[RINGS.length - 1]!, s);
    put(SKIN + r * rim + k, f.cx + (x - f.cx) * s, f.cy + (y - f.cy) * s, z + (f.back - z) * deep, r === RINGS.length - 1 ? 0 : 1);
  }));

  const index: number[] = [...FACE_TRIANGLES];
  for (let r = 0; r < RINGS.length; r++) {
    for (let k = 0; k < rim; k++) {
      const next = (k + 1) % rim;
      const [a, b] = r === 0 ? [OVAL[k]!, OVAL[next]!] : [SKIN + (r - 1) * rim + k, SKIN + (r - 1) * rim + next];
      const [c, d] = [SKIN + r * rim + k, SKIN + r * rim + next];
      index.push(a, c, b, b, c, d);
    }
  }
  const skin = index.length;
  const lips = stitch(MOUTH);
  const lids = EYES.flatMap(stitch);
  index.push(...lips, ...lids);

  const photos = new Map<string, Float32Array>();
  const fits = new Map<string, number[]>();
  const looks: Look[] = [];
  for (const [id, photo] of Object.entries(pack.photos)) {
    const there: Point3[] = Array.from({ length: FACE_POINTS }, (_, i) => [photo.points[i * 2]!, photo.points[i * 2 + 1]!, base[i]![2]]);
    // La foto editada nunca queda exactamente en el mismo lugar: ese corrimiento no es parte de la expresión.
    const head = fitHead(base, there)?.affine ?? IDENTITY;
    const undo = invert(head);
    fits.set(id, [head[0], head[2], head[4], head[1], head[3], head[5]]);
    const row = new Float32Array(count * 4);
    const moved = there.map((p, i): [number, number] => {
      const [x, y] = apply(undo, [p[0], p[1]]);
      return [x - base[i]![0], y - base[i]![1]];
    });
    const gap = Math.hypot(moved[13]![0] - moved[14]![0] + base[13]![0] - base[14]![0], moved[13]![1] - moved[14]![1] + base[13]![1] - base[14]![1]);
    const shift = (k: 0 | 1) => (moved[IRIS[0][0]]![k] + moved[IRIS[1][0]]![k]) / 2;
    looks.push({ id: id as PhotoId, open: gap > f.rx * 0.045, iris: [shift(0), shift(1)] });
    for (let i = 0; i < SKIN; i++) row.set([there[i]![0], there[i]![1], base[i]![0] + moved[i]![0], base[i]![1] + moved[i]![1]], i * 4);
    RINGS.forEach((_, r) => OVAL.forEach((o, k) => {
      const i = SKIN + r * rim + k;
      const fade = (1 - (r + 1) / RINGS.length) ** 1.5;
      const at: [number, number] = [place[i * 4]! + moved[o]![0] * fade, place[i * 4 + 1]! + moved[o]![1] * fade];
      row.set([...apply(head, at), ...at], i * 4);
    }));
    photos.set(id, row);
  }

  return {
    count, place, region, index: Uint16Array.from(index), skin,
    mouth: [skin, lips.length], eyes: [skin + lips.length, lids.length],
    photos, fits, looks,
    grid: gridOf(pack, f),
    iris: IRIS.map(([c, ...edge]) => {
      const [x, y] = base[c]!;
      return [x, y, edge.reduce((s, i) => s + Math.hypot(base[i]![0] - x, base[i]![1] - y), 0) / edge.length] as const;
    }),
    pivot: [f.cx, f.chin + f.ry * 0.1, f.back],
    shoulders: [f.cx, f.chin + f.ry * 0.3, 0.42],
  };
}

function gridOf(pack: PhotoPack, f: Frame): Mesh['grid'] {
  const place = new Float32Array((COLUMNS + 1) * (ROWS + 1) * 4);
  const region = new Float32Array(place.length);
  const index: number[] = [];
  for (let r = 0, i = 0; r <= ROWS; r++) {
    for (let c = 0; c <= COLUMNS; c++, i++) {
      const [x, y] = [(c / COLUMNS) * pack.width, (r / ROWS) * pack.height];
      place.set([x, y, f.back, obeys(f, x, y)], i * 4);
      region[i * 4 + 3] = 1;
      if (r < ROWS && c < COLUMNS) index.push(i, i + COLUMNS + 1, i + 1, i + 1, i + COLUMNS + 1, i + COLUMNS + 2);
    }
  }
  return { place, region, index: Uint16Array.from(index) };
}
