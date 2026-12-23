/**
 * De los puntos de la cara a números: dónde está la cabeza y qué forma tiene la boca. Solo
 * cuentas, sin navegador: así se prueba solo.
 *
 * Los puntos son los 478 de MediaPipe, en píxeles del retrato; `z` va en la misma escala.
 */
import type { Box } from '@ventanilla/core';
import { type Affine, apply, invert, type Point } from './affine.ts';

export type Point3 = readonly [number, number, number];

/**
 * Lo que no se mueve al hablar ni al parpadear: frente, sienes, puente y punta de la nariz,
 * esquinas de los ojos y el borde de las orejas.
 */
export const RIGID = [
  10, 109, 338, 67, 297, 103, 332, 54, 284, 151, 21, 251, 162, 389, 127, 356, 234, 454,
  168, 6, 197, 195, 5, 4, 1, 2, 98, 327, 33, 133, 362, 263,
] as const;
/** Labios, mejillas bajas y barbilla: el plano donde se pone la boca. */
const MOUTH_PLANE = [2, 0, 17, 61, 291, 200, 199, 152, 205, 425, 202, 422, 172, 397] as const;

const LIPS = {
  corners: [61, 291],
  /** Pares arriba–abajo del borde de adentro. */
  gap: [[82, 87], [13, 14], [312, 317]],
} as const;

/* ─────────────── cuentas chicas ─────────────── */

/** Resuelve A·x = b con pivote. `null` si los puntos no alcanzan para decidir. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[p]![i]!)) p = r;
    if (Math.abs(m[p]![i]!) < 1e-9) return null;
    [m[i], m[p]] = [m[p]!, m[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const k = m[r]![i]! / m[i]![i]!;
      for (let c = i; c <= n; c++) m[r]![c]! -= k * m[i]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Mínimos cuadrados con pesos: cada fila de `X` por los coeficientes se acerca a `y`. */
function fit(X: number[][], y: number[], w: number[]): number[] | null {
  const n = X[0]!.length;
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  X.forEach((row, k) => {
    for (let i = 0; i < n; i++) {
      b[i]! += w[k]! * row[i]! * y[k]!;
      for (let j = 0; j < n; j++) A[i]![j]! += w[k]! * row[i]! * row[j]!;
    }
  });
  return solve(A, b);
}

/** El valor que deja por debajo a esa fracción de la lista. */
export function quantile(values: readonly number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  const x = q * (s.length - 1);
  const i = Math.floor(x);
  return s[i]! + ((s[i + 1] ?? s[i]!) - s[i]!) * (x - i);
}

/* ─────────────── la cabeza ─────────────── */

export interface HeadFit {
  /** Del retrato al cuadro, exacto a la profundidad de la boca. */
  affine: Affine;
  /** Qué tan grande se ve la cabeza: 1 es como en el retrato. */
  size: number;
  /** Cuánto se apartan los puntos del ajuste, en píxeles. */
  error: number;
}

/**
 * Dónde quedó la cabeza. Al girarla, la nariz y las orejas no se mueven lo mismo: por eso se busca
 * el giro, el tamaño y el corrimiento usando también la profundidad, y se entrega lo que le pasa
 * al plano de la boca, que es donde se va a pegar. Un punto mal puesto pierde peso solo.
 */
export function fitHead(ref: readonly Point3[], now: readonly Point3[], ids: readonly number[] = RIGID): HeadFit | null {
  const n = ids.length;
  const mid = [0, 1, 2].map((k) => ids.reduce((s, i) => s + ref[i]![k]!, 0) / n);
  const from = (i: number) => [ref[i]![0] - mid[0]!, ref[i]![1] - mid[1]!, ref[i]![2] - mid[2]!, 1];
  const X = ids.map(from);
  const w = new Array<number>(n).fill(1);
  let u = [0, 0, 0, 0];
  let v = [0, 0, 0, 0];
  let error = 0;
  for (let round = 0; round < 6; round++) {
    const free = [0, 1].map((k) => fit(X, ids.map((i) => now[i]![k]!), w));
    if (!free[0] || !free[1]) return null;
    [u, v] = turnOnly(free[0], free[1]);
    // Con el giro ya limpio, el corrimiento sale de los mismos puntos.
    const total = w.reduce((s, x) => s + x, 0);
    for (const [c, k] of [[u, 0], [v, 1]] as const) c[3] = ids.reduce((s, i, j) => s + w[j]! * (now[i]![k] - along(c, X[j]!)), 0) / total;
    const off = ids.map((i, j) => Math.hypot(now[i]![0] - along(u, X[j]!) - u[3]!, now[i]![1] - along(v, X[j]!) - v[3]!));
    error = quantile(off, 0.5);
    const cut = Math.max(0.3, error) * 3;
    off.forEach((d, j) => { w[j] = d < cut ? (1 - (d / cut) ** 2) ** 2 : 0; });
  }
  const plane = fit(MOUTH_PLANE.map((i) => [from(i)[0]!, from(i)[1]!, 1]), MOUTH_PLANE.map((i) => from(i)[2]!), MOUTH_PLANE.map(() => 1));
  if (!plane) return null;
  const flat = (c: number[]) => [c[0]! + c[2]! * plane[0]!, c[1]! + c[2]! * plane[1]!, c[3]! + c[2]! * plane[2]!] as const;
  const [a, c, e] = flat(u);
  const [b, d, f] = flat(v);
  return { affine: [a, b, c, d, e - a * mid[0]! - c * mid[1]!, f - b * mid[0]! - d * mid[1]!], size: Math.sqrt(along(u, u)), error };
}

const along = (c: readonly number[], x: readonly number[]): number => c[0]! * x[0]! + c[1]! * x[1]! + c[2]! * x[2]!;

/** Lo más parecido a un giro con tamaño: una cabeza no se estira ni se tuerce. */
function turnOnly(u: number[], v: number[]): [number[], number[]] {
  const [p, q, r] = [along(u, u), along(u, v), along(v, v)];
  const det = Math.sqrt(Math.max(1e-12, p * r - q * q));
  const k = Math.sqrt(p + r + 2 * det);
  // Raíz de la matriz simétrica [p q; q r], su tamaño medio y su inversa.
  const [a, b, d] = [(p + det) / k, q / k, (r + det) / k];
  const size = (a + d) / 2 / (a * d - b * b);
  const mixed = (x: number, y: number) => [0, 1, 2].map((i) => size * (x * u[i]! + y * v[i]!));
  return [[...mixed(d, -b), 0], [...mixed(-b, a), 0]];
}

/** La distancia, en píxeles, entre lo que dos ajustes hacen con la caja. */
export function distance(p: Affine, q: Affine, [x, y, w, h]: Box): number {
  const corners: Point[] = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
  return Math.max(...corners.map((c) => {
    const [a, b] = [apply(p, c), apply(q, c)];
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }));
}

/* ─────────────── la boca ─────────────── */

/** Medidas de la boca en píxeles del retrato, ya sin el movimiento de la cabeza. */
export interface Lips {
  /** Lo que se separan los labios. */
  gap: number;
  width: number;
}

export function measureLips(points: readonly Point3[], head: Affine): Lips {
  const back = invert(head);
  const at = (i: number): Point => apply(back, [points[i]![0], points[i]![1]]);
  // Hacia abajo cuenta positivo: si los labios se montan, la abertura es cero y no al revés.
  const drop = (pairs: readonly (readonly [number, number])[]) => pairs.reduce((s, [a, b]) => s + Math.max(0, at(b)[1] - at(a)[1]), 0) / pairs.length;
  const [l, r] = [at(LIPS.corners[0]), at(LIPS.corners[1])];
  return { gap: drop(LIPS.gap), width: Math.hypot(r[0] - l[0], r[1] - l[1]) };
}
