import { describe, expect, it } from 'vitest';
import { sampleVisemes, textToVisemes, VISEME_COUNT, VISEMES, type Viseme } from '../avatar/visemes-es.ts';
import { Lips, type Shape } from './lips.ts';

/** Una filmación verosímil: la persona recorre todas las formas, con algo de ruido de medición. */
function filmed(): { shapes: number[]; count: number; rest: number } {
  const poses: Shape[] = [
    [0.02, 0.5, 0.25, 0], [0.95, 0.6, 0, 0], [0, 0.5, 0.95, 0], [0.45, 0.85, 0, 0], [0.18, 0.98, 0, 0],
    [0.5, 0.18, 0, 0], [0.02, 0.48, 0.9, 0], [0.16, 0.04, 0, 0], [0.1, 0.55, 0.1, 0.95], [0.25, 0.6, 0, 0], [0.02, 0.5, 0.25, 0],
  ];
  const shapes: number[] = [];
  let seed = 3;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.03;
  for (let i = 0; i + 1 < poses.length; i++) {
    for (let k = 0; k < 14; k++) for (let j = 0; j < 4; j++) shapes.push(Math.min(1, Math.max(0, poses[i]![j]! + (poses[i + 1]![j]! - poses[i]![j]!) * (k / 14) + noise())));
  }
  return { shapes, count: shapes.length / 4, rest: 0 };
}
const FILM = filmed();
const shape = (i: number) => FILM.shapes.slice(i * 4, i * 4 + 4) as Shape;
const only = (v: Viseme, w = 1) => {
  const out = new Float32Array(VISEME_COUNT);
  out[VISEMES.indexOf(v)] = w;
  out[0] = 1 - w;
  return out;
};
/** La boca en la que se asienta un sonido sostenido. */
const held = (v: Viseme, level = 1) => {
  const l = new Lips(FILM);
  for (let i = 0; i < 40; i++) l.update(1 / 60, only(v), level);
  return shape(l.to);
};

/** Dice una frase y anota, en cada cuadro de pantalla, qué se vio. */
function speak(text: string, hz = 60, level = 0.8) {
  const tl = textToVisemes(text);
  const l = new Lips(FILM);
  const w = new Float32Array(VISEME_COUNT);
  const frames: { t: number; to: number; mix: number; alpha: number; open: number }[] = [];
  for (let t = 0; t < tl.duration + 0.6; t += 1 / hz) {
    l.update(1 / hz, t < tl.duration ? sampleVisemes(tl, t, w) : null, level);
    const open = shape(l.from)[0] * (1 - l.mix) + shape(l.to)[0] * l.mix;
    frames.push({ t, to: l.to, mix: l.mix, alpha: l.alpha, open });
  }
  return { tl, frames };
}

describe('qué boca toca', () => {
  it('p, b y m juntan los labios de verdad', () => {
    const [open, , pressed] = held('PP');
    expect(open).toBeLessThan(0.06);
    expect(pressed).toBeGreaterThan(0.8);
  });
  it('la a abre, la o y la u redondean, la i estira, la f muerde el labio', () => {
    expect(held('aa')[0]).toBeGreaterThan(0.8);
    expect(held('O')[1]).toBeLessThan(0.35);
    expect(held('O')[0]).toBeGreaterThan(0.3);
    expect(held('U')[1]).toBeLessThan(0.15);
    expect(held('U')[0]).toBeLessThan(held('O')[0]);
    expect(held('I')[1]).toBeGreaterThan(0.9);
    expect(held('E')[1]).toBeGreaterThan(0.7);
    expect(held('FF')[3]).toBeGreaterThan(0.7);
  });
  it('hablar bajito abre menos', () => {
    expect(held('aa', 0.1)[0]).toBeLessThan(held('aa', 1)[0] - 0.15);
    expect(held('PP', 0.1)[0]).toBeLessThan(0.06);
  });
  it('sirve para alguien que abre poco: su «a» es lo más que ella abre', () => {
    const small = { ...FILM, shapes: FILM.shapes.map((v, i) => (i % 4 === 0 ? v * 0.35 : v)) };
    const l = new Lips(small);
    for (let i = 0; i < 40; i++) l.update(1 / 60, only('aa'), 1);
    expect(small.shapes[l.to * 4]!).toBeGreaterThan(0.28);
  });
});

describe('en una frase', () => {
  const TEXT = 'Buenas tardes, bienvenido. Su próximo pago es por ochocientos noventa y nueve lempiras, ¿me permite su número?';

  it.each([60, 30])('se cierra en cada p, b y m, a tiempo, a %i cuadros por segundo', (hz) => {
    const { tl, frames } = speak(TEXT, hz);
    const closures = tl.events.filter((e) => e.viseme === 'PP');
    expect(closures.length).toBeGreaterThan(8);
    for (const e of closures) {
      const during = frames.filter((f) => f.t >= e.start - 0.012 && f.t <= e.end + 0.02);
      expect(Math.min(...during.map((f) => f.open)), `en ${e.start.toFixed(2)} s`).toBeLessThan(0.09);
    }
  });

  it('abre en las vocales, sin atraso que se note', () => {
    const { tl, frames } = speak(TEXT);
    for (const e of tl.events.filter((v) => v.viseme === 'aa' && v.stressed)) {
      const during = frames.filter((f) => f.t >= e.start && f.t <= e.end + 0.03);
      expect(Math.max(...during.map((f) => f.open))).toBeGreaterThan(0.4);
    }
  });

  it('no tiembla: con un sonido sostenido no cambia, y hablando no va y viene', () => {
    const l = new Lips(FILM);
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) {
      l.update(1 / 60, only('E'), 0.8 + 0.05 * Math.sin(i));
      seen.push(l.to);
    }
    expect(new Set(seen.slice(30)).size).toBeLessThanOrEqual(2);
    const { frames } = speak(TEXT);
    const picks = frames.filter((f, i) => f.to !== frames[i - 1]?.to);
    // Ir a otra boca y volver en menos de 90 ms es un parpadeo, no un sonido.
    const back = picks.filter((f, i) => i > 1 && f.to === picks[i - 2]!.to && f.t - picks[i - 2]!.t < 0.09).length;
    expect(back / picks.length).toBeLessThan(0.05);
    // Nunca más de una boca nueva por cuadro de cine.
    expect(picks.length / frames.at(-1)!.t).toBeLessThan(30);
  });

  it('callada no hay parche, y se va suave con los labios ya juntos', () => {
    const { frames } = speak('Hola, ¿cómo le va?');
    expect(frames[0]!.alpha).toBeLessThan(0.3);
    expect(frames.at(-1)!.alpha).toBe(0);
    const leaving = frames.filter((f, i) => i > 0 && f.alpha < frames[i - 1]!.alpha);
    expect(leaving.length).toBeGreaterThan(5);
    expect(Math.max(...leaving.map((f) => f.open))).toBeLessThan(0.1);
  });

  it('se ve entera antes de que la boca se abra', () => {
    const { frames } = speak('Ahora mismo.');
    const first = frames.find((f) => f.open > 0.35)!;
    expect(first.alpha).toBeGreaterThan(0.75);
  });
});
