import { describe, expect, it } from 'vitest';
import { type Affine, apply, IDENTITY } from './affine.ts';
import { distance, fitHead, measureLips, type Point3 } from './shape.ts';

/** Una cara de mentira: 478 puntos repartidos sobre un óvalo con volumen, y la boca donde va. */
function head(): Point3[] {
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = Array.from({ length: 478 }, (): Point3 => {
    const [x, y] = [(random() - 0.5) * 190, (random() - 0.5) * 230];
    return [360 + x, 480 + y, (x * x + y * y) / 160];
  });
  const put = (i: number, x: number, y: number, z = -8) => { points[i] = [360 + x, 480 + y, z]; };
  put(2, 0, 30); put(152, 0, 112);
  put(61, -38, 56); put(291, 38, 56);
  put(205, -40, 40); put(425, 40, 40); put(202, -30, 80); put(422, 30, 80); put(172, -60, 85); put(397, 60, 85); put(200, 0, 90); put(199, 0, 100);
  for (const [k, [out, inUp, inLow, low]] of [[37, 82, 87, 84], [0, 13, 14, 17], [267, 312, 317, 314]].entries()) {
    const x = (k - 1) * 12;
    put(out!, x, 46); put(inUp!, x, 55); put(inLow!, x, 55.2); put(low!, x, 68);
  }
  return points;
}

/** La misma cabeza girada, de otro tamaño y en otro lugar. */
function turned(points: readonly Point3[], yaw: number, pitch: number, size = 1, dx = 0, dy = 0): Point3[] {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return points.map(([x, y, z]) => {
    const [u, v] = [x - 360, y - 480];
    const [a, b] = [u * cy + z * sy, -u * sy + z * cy];
    return [360 + size * a + dx, 480 + size * (v * cp - b * sp) + dy, size * (v * sp + b * cp)];
  });
}
const off = (m: Affine, from: Point3, to: Point3) => {
  const [x, y] = apply(m, [from[0], from[1]]);
  return Math.hypot(x - to[0], y - to[1]);
};
const LIP_POINTS = [61, 291, 0, 13, 14, 17];

describe('dónde está la cabeza', () => {
  it('con la cabeza girada, la boca cae donde debe', () => {
    const ref = head();
    // Al girar, manda la profundidad de la boca y no la de las orejas.
    for (const now of [turned(ref, 0, 0, 1.04, 12, -7), turned(ref, 0.2, 0.12, 0.97, -20, 9)]) {
      const fit = fitHead(ref, now)!;
      expect(fit.error).toBeLessThan(0.05);
      for (const i of LIP_POINTS) expect(off(fit.affine, ref[i]!, now[i]!)).toBeLessThan(0.3);
    }
  });

  it('un punto muy equivocado no la mueve', () => {
    const ref = head();
    const now = turned(ref, 0.1, 0, 1, 5, 5);
    const good = fitHead(ref, now)!.affine;
    now[33] = [now[33]![0] + 60, now[33]![1] - 40, now[33]![2]];
    now[234] = [now[234]![0], now[234]![1] + 35, now[234]![2]];
    expect(distance(fitHead(ref, now)!.affine, good, [300, 500, 120, 90])).toBeLessThan(0.1);
  });

  it('hablar no mueve la cabeza', () => {
    const ref = head();
    const now = ref.map((p, i): Point3 => ([13, 14, 17, 61, 291, 152].includes(i) ? [p[0], p[1] + 25, p[2]] : p));
    expect(distance(fitHead(ref, now)!.affine, IDENTITY, [300, 500, 120, 90])).toBeLessThan(0.01);
  });
});

describe('la forma de la boca', () => {
  it('mide igual aunque la cabeza se mueva', () => {
    const ref = head();
    const a = measureLips(ref, IDENTITY);
    const now = turned(ref, 0, 0, 1.1, 30, 12);
    const b = measureLips(now, fitHead(ref, now)!.affine);
    for (const k of ['gap', 'width'] as const) expect(b[k]).toBeCloseTo(a[k], 3);
  });
});
