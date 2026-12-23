import type { Affine, Box } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import { apply, IDENTITY } from './affine.ts';
import { chooseMouths, closeLoop, distance, fitHead, type Lips, lipShapes, measureLips, type Point3, quantile, smoothTrack } from './shape.ts';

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

describe('seguimiento en el tiempo', () => {
  const box: Box = [300, 500, 120, 90];
  const slide = (x: number, y = 0): Affine => [1, 0, 0, 1, x, y];

  it('suaviza el temblor sin atrasarse ni frenar en las puntas', () => {
    const moving = Array.from({ length: 40 }, (_, i) => slide(i * 3));
    smoothTrack(moving, 1.5).forEach((m, i) => expect(m[4]).toBeCloseTo(i * 3, 6));
    const shaky = Array.from({ length: 40 }, (_, i) => slide(i % 2 ? 1 : -1));
    expect(Math.max(...smoothTrack(shaky, 1).slice(3, -3).map((m) => Math.abs(m[4])))).toBeLessThan(0.1);
  });

  it('cierra el ciclo si termina casi donde empezó, y si no, no miente', () => {
    const near = closeLoop(Array.from({ length: 40 }, (_, i) => slide(i * 0.05)), box, 3, 8);
    expect(distance(near[0]!, near[39]!, box)).toBeLessThan(1e-9);
    expect(near[20]![4]).toBeCloseTo(1, 6);
    const far = Array.from({ length: 40 }, (_, i) => slide(i));
    expect(closeLoop(far, box, 3, 8)).toEqual(far);
  });
});

describe('la forma de la boca', () => {
  const calm: Lips = { gap: 0, width: 76, upper: 9, lower: 13, lip: 16, chin: 82 };
  const like = (o: Partial<Lips>): Lips => ({ ...calm, ...o });

  it('mide igual aunque la cabeza se mueva', () => {
    const ref = head();
    const a = measureLips(ref, IDENTITY);
    const now = turned(ref, 0, 0, 1.1, 30, 12);
    const b = measureLips(now, fitHead(ref, now)!.affine);
    for (const k of ['gap', 'width', 'upper', 'lower', 'lip', 'chin'] as const) expect(b[k]).toBeCloseTo(a[k], 3);
  });

  it('distingue la a, la i, la u, la m y la f', () => {
    const take: Record<string, Lips> = {
      a: like({ gap: 24, width: 70, chin: 98 }),
      i: like({ gap: 7, width: 86, chin: 84 }),
      u: like({ gap: 6, width: 56, chin: 86 }),
      m: like({ upper: 5, lower: 8 }),
      f: like({ gap: 5, width: 72, upper: 8, lower: 8, lip: 14 }),
    };
    const names = Object.keys(take);
    const s = lipShapes([...Array.from({ length: 10 }, () => names.map((n) => take[n]!)).flat(), calm], calm);
    const of = Object.fromEntries(names.map((n, i) => [n, s[i]!]));
    const top = (k: number) => names.reduce((a, b) => (of[b]![k]! > of[a]![k]! ? b : a));
    expect([0, 1, 2, 3].map(top)).toEqual(['a', 'i', 'm', 'f']);
    expect(of.u![1]).toBeLessThan(0.1);
    expect(of.m![0]).toBe(0);
    expect(of.a![2] + of.a![3]).toBe(0);
    expect(s[s.length - 1]![0]).toBe(0);
  });

  it('una toma que casi no se mueve no se agranda', () => {
    const s = lipShapes(Array.from({ length: 20 }, (_, i) => like({ gap: i % 2 ? 0.6 : 0, width: 76 + (i % 3) * 0.3 })), calm);
    expect(Math.max(...s.map((x) => Math.max(...x)))).toBeLessThan(0.2);
  });
});

describe('qué bocas se guardan', () => {
  // La mitad quieta y la mitad recorriendo de cerrada a abierta.
  const shapes = Array.from({ length: 200 }, (_, i) => [i < 100 ? 0 : (i - 100) / 99, 0.5, 0, 0] as const);

  it('quita las repetidas, respeta el tope y conserva el orden', () => {
    const kept = chooseMouths(shapes, shapes.map(() => true), 7, 60, 90);
    expect(kept.length).toBeLessThanOrEqual(90);
    expect(kept).toContain(7);
    expect(kept).toEqual([...kept].sort((a, b) => a - b));
    const open = kept.map((i) => shapes[i]![0]).sort((a, b) => a - b);
    expect(quantile(open, 1)).toBeGreaterThan(0.97);
    // Sin huecos: de una a la siguiente no hay brincos.
    expect(Math.max(...open.slice(1).map((v, i) => v - open[i]!))).toBeLessThan(0.05);
  });

  it('las que no sirven no entran', () => {
    const kept = chooseMouths(shapes, shapes.map((_, i) => i % 5 !== 0), 7, 60, 90);
    expect(kept.some((i) => i % 5 === 0)).toBe(false);
  });
});
