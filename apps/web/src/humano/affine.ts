/** Del retrato a una foto o a la pantalla, `[a, b, c, d, e, f]`: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export type Affine = readonly [number, number, number, number, number, number];
export type Point = readonly [number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

export const apply = (m: Affine, [x, y]: Point): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-9) throw new Error('La transformación no tiene inversa.');
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
