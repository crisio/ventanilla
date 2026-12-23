import { FACE_POINTS, type HumanPack } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import { textToVisemes } from '../avatar/visemes-es.ts';
import { heightFor, lightAt, sooner, viewFor } from './view.ts';

const PACK: HumanPack = {
  v: 2, id: 'prueba', name: 'Prueba', width: 720, height: 1280, poster: 'retrato.webp', eyes: [352, 452], face: [250, 330, 220, 320],
  points: Array.from({ length: FACE_POINTS * 3 }, () => 0), crop: [140, 200, 440, 560], photos: {},
};
const SCREENS = { 'tótem': 9 / 16, angosta: 0.45, cuadrada: 1, acostada: 16 / 9 };

describe('encuadre', () => {
  it.each(Object.entries(SCREENS))('%s: la foto cubre todo y los ojos quedan donde los tenía Lucía', (_, aspect) => {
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

describe('los sonidos', () => {
  it('se adelantan sin cambiar lo que dura la frase', () => {
    const tl = textToVisemes('Buenas tardes, mamá.');
    const early = sooner(tl, 0.05);
    expect(early.duration).toBe(tl.duration);
    expect(early.events[3]!.start).toBeCloseTo(tl.events[3]!.start - 0.05, 9);
    expect(early.pauses[0]!.end).toBeCloseTo(tl.pauses[0]!.end - 0.05, 9);
  });
});
