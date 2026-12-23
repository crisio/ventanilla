import { describe, expect, it } from 'vitest';
import { Resolution } from './resolution.ts';

/** Corre `seconds` con un equipo simulado y devuelve la escala en cada instante. */
function run(r: Resolution, seconds: number, cost: (scale: number) => number): number[] {
  const out: number[] = [];
  for (let t = 0; t < seconds * 1000; ) {
    const ms = cost(r.scale);
    r.frame(ms);
    out.push(r.scale);
    t += ms;
  }
  return out;
}

/** Pantalla de 60 Hz: si no alcanza un cuadro, espera al siguiente. */
const vsync = (ms: number) => Math.max(1, Math.ceil(ms / 16.67 - 0.02)) * 16.67;

describe('resolución adaptable', () => {
  it('no toca nada si el equipo va sobrado', () => {
    expect(new Set(run(new Resolution(), 30, () => 16.67))).toEqual(new Set([1]));
  });

  it('baja hasta llegar a 60 y ahí se queda', () => {
    const r = new Resolution();
    const cost = (s: number) => vsync(4 + 22 * s * s);
    run(r, 20, cost);
    expect(cost(r.scale)).toBeLessThan(17);
    const later = run(r, 120, cost);
    // Puede tantear una subida de vez en cuando, pero no vive oscilando.
    let changes = 0;
    for (let i = 1; i < later.length; i++) if (later[i] !== later[i - 1]) changes++;
    expect(changes).toBeLessThan(8);
  });

  it('en una pantalla de 30 Hz no sacrifica nitidez en vano', () => {
    const r = new Resolution();
    run(r, 40, () => 33.3);
    expect(r.scale).toBe(1);
  });

  it('nunca baja de lo legible', () => {
    const r = new Resolution();
    expect(Math.min(...run(r, 60, (s) => 10 + 200 * s * s))).toBeGreaterThanOrEqual(0.45);
  });
});
