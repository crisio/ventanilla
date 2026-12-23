import type { Affine } from '@ventanilla/core';

/** Del retrato a un cuadro: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export type Point = readonly [number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

export const apply = (m: Affine, [x, y]: Point): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Primero `q`, después `p`. */
export const compose = (p: Affine, q: Affine): Affine => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
];

export function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) throw new Error('La transformación no tiene inversa.');
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** Mezcla directa de los seis números: vale entre poses parecidas, que es lo que hay entre dos tomas. */
export const mix = (p: Affine, q: Affine, t: number): Affine => p.map((v, i) => v + (q[i]! - v) * t) as unknown as Affine;

/** La muestra de `head` que toca en el segundo `t`, interpolada. */
export function headAt(head: readonly number[], fps: number, t: number): Affine {
  const n = head.length / 6;
  const x = Math.min(n - 1, Math.max(0, t * fps));
  const i = Math.min(n - 1, Math.floor(x));
  const at = (k: number): Affine => head.slice(k * 6, k * 6 + 6) as unknown as Affine;
  return i + 1 < n ? mix(at(i), at(i + 1), x - i) : at(i);
}
