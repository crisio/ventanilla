import type { HumanPack } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import { apply, compose, IDENTITY, invert, mix } from './affine.ts';
import { textToVisemes } from '../avatar/visemes-es.ts';
import { gainOf, reachOf } from './gl.ts';
import { heightFor, lightAt, sooner, viewFor } from './stage.ts';

const PACK: HumanPack = {
  v: 1, id: 'prueba', name: 'Prueba', width: 720, height: 1280, fps: 24, poster: 'retrato.webp', eyes: [352, 452], face: [250, 330, 220, 320],
  clips: { reposo: { file: 'reposo.webm', seconds: 5, head: [...IDENTITY] } },
  mouth: { file: 'bocas.webp', columns: 1, count: 1, cell: [196, 184], box: [262, 535, 196, 185], shapes: [0, 0.5, 0, 0], rest: 0 },
};
const SCREENS = { 'tótem': 9 / 16, angosta: 0.45, cuadrada: 1, acostada: 16 / 9 };

describe('encuadre', () => {
  it.each(Object.entries(SCREENS))('%s: la toma cubre todo y los ojos quedan donde los tenía Lucía', (_, aspect) => {
    const h = heightFor(PACK, aspect, 'medium');
    const [x, y, w] = viewFor(PACK, aspect, h, 0.385);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + w).toBeLessThanOrEqual(PACK.width);
    expect(y + h).toBeLessThanOrEqual(PACK.height);
    expect((PACK.eyes[1] - y) / h).toBeCloseTo(0.385, 2);
  });
  it('de cerca, la cara llena casi la mitad de la pantalla y no se corta', () => {
    const h = heightFor(PACK, 9 / 16, 'close');
    expect(PACK.face[3] / h).toBeGreaterThan(0.4);
    expect(h * (9 / 16)).toBeGreaterThan(PACK.face[2] * 1.15);
    expect(h).toBeLessThan(heightFor(PACK, 9 / 16, 'medium'));
  });
});

describe('luz', () => {
  it('de día no toca la imagen; de noche baja la orilla más que la cara', () => {
    expect(lightAt(12)).toEqual([1, 1, 1, 1, 1, 1]);
    const night = lightAt(23);
    expect(Math.min(...night.slice(0, 3))).toBeGreaterThan(0.85);
    expect(night[3]!).toBeLessThan(night[0]!);
  });
  it('pasa de una hora a otra sin escalones, también a medianoche', () => {
    for (let h = 0; h < 24; h += 0.05) {
      const [a, b] = [lightAt(h), lightAt(h + 0.05)];
      expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(0.015);
    }
  });
});

describe('la cabeza', () => {
  it('manda en toda la boca, y lejos de ella no mueve nada', () => {
    const [inner, outer] = reachOf(PACK.face, PACK.mouth!.box);
    const far = (x: number, y: number) => Math.hypot((x - 360) / 110, (y - 490) / 160);
    const [x, y, w, h] = PACK.mouth!.box;
    for (const [a, b] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]] as const) expect(far(a, b)).toBeLessThan(inner);
    expect(far(0, 490)).toBeGreaterThan(outer);
    expect(far(360, 0)).toBeGreaterThan(outer);
  });
  it('a media unión, las dos tomas ponen la nariz en el mismo punto', () => {
    const a = compose([1, 0, 0, 1, 14, -6], [0.99, 0.08, -0.08, 0.99, 30, -28]);
    const b = compose([1, 0, 0, 1, -9, 4], [1.02, -0.05, 0.05, 1.02, -20, 12]);
    const nose = [360, 520] as const;
    const between = mix(a, b, 0.4);
    // Lo que hace el dibujo: del punto de pantalla al retrato, y de ahí a cada cuadro.
    const q = apply(invert(between), apply(between, nose));
    expect(q[0]).toBeCloseTo(nose[0], 6);
    expect(q[1]).toBeCloseTo(nose[1], 6);
  });
});

describe('el color', () => {
  const picture = (paint: (i: number) => [number, number, number]) => Uint8ClampedArray.from(Array.from({ length: 18 * 32 }, (_, i) => [...paint(i), 255]).flat());
  const portrait = picture((i) => [60 + (i % 90), 70 + (i % 60), 100 + (i % 50)]);

  it('le quita a la toma el tinte que el retrato no tiene', () => {
    const pink = picture((i) => [(60 + (i % 90)) * 1.06, (70 + (i % 60)) * 0.97, (100 + (i % 50)) * 1.03]);
    const gain = gainOf(pink, portrait);
    [1 / 1.06, 1 / 0.97, 1 / 1.03].forEach((want, c) => expect(gain[c]).toBeCloseTo(want, 1));
  });
  it('que se haya movido una parte no cambia el color de todo', () => {
    const moved = picture((i) => (i % 5 === 0 ? [220, 40, 40] : [60 + (i % 90), 70 + (i % 60), 100 + (i % 50)]));
    for (const g of gainOf(moved, portrait)) expect(g).toBeCloseTo(1, 1);
  });
  it('en una toma negra o quemada no inventa nada', () => {
    expect(gainOf(picture(() => [0, 0, 0]), portrait)).toEqual([1, 1, 1]);
    expect(gainOf(picture(() => [255, 255, 255]), portrait)).toEqual([1, 1, 1]);
  });
});

describe('los sonidos', () => {
  it('se adelantan sin cambiar lo que dura la frase', () => {
    const tl = textToVisemes('Buenas tardes, mamá.');
    const early = sooner(tl, 0.05);
    expect(early.duration).toBe(tl.duration);
    expect(early.events[3]!.start).toBeCloseTo(tl.events[3]!.start - 0.05, 9);
    expect(early.pauses[0]!.end).toBeCloseTo(tl.pauses[0]!.end - 0.05, 9);
  });
});
