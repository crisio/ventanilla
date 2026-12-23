import { existsSync, readFileSync } from 'node:fs';
import { type PhotoId, photoPackFiles, PHOTOS, readPhotoPack } from '@ventanilla/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleVisemes, textToVisemes, VISEME_COUNT, VISEMES } from '../avatar/visemes-es.ts';
import { apply, invert } from './affine.ts';
import { type Heard, type Layer, Life } from './life.ts';
import { FACE_TRIANGLES, MOUTH } from './mesh-face.ts';
import { buildMesh } from './mesh.ts';
import { turning } from './photo-gl.ts';
import { crownAt } from './view.ts';

const site = new URL('../../public/humanos/', import.meta.url);
const pack = readPhotoPack(JSON.parse(readFileSync(new URL('lucia/humano.json', site), 'utf8')))!;
const mesh = buildMesh(pack);
const DT = 1 / 60;

beforeEach(() => {
  // Azar repetible: una prueba que falla a veces no sirve.
  let s = 7;
  vi.spyOn(Math, 'random').mockImplementation(() => (s = (s * 16807) % 2147483647) / 2147483647);
});
afterEach(() => vi.restoreAllMocks());

const alive = () => new Life(mesh.looks, pack.face[2]);
const of = (life: Life, id: PhotoId): Layer => life.layers.find((l) => l.id === id)!;
const run = (life: Life, seconds: number, each?: () => void, heard: Heard | null = null) => {
  for (let i = 0; i < seconds / DT; i++) {
    life.update(DT, heard);
    each?.();
  }
};
const sound = (v: (typeof VISEMES)[number]): Heard => ({ visemes: Float32Array.from(VISEMES, (x) => (x === v ? 1 : 0)), level: 0.7 });

it('el sitio trae a Lucía completa y es la que se usa', () => {
  expect(Object.keys(pack.photos).sort()).toEqual([...PHOTOS].sort());
  for (const f of photoPackFiles(pack)) expect(existsSync(new URL(`lucia/${f}`, site)), f).toBe(true);
  expect(JSON.parse(readFileSync(new URL('activo.json', site), 'utf8'))).toEqual({ id: 'lucia' });
});

describe('la malla', () => {
  it('trae los 852 triángulos de la cara y ningún índice de más', () => {
    expect(FACE_TRIANGLES).toHaveLength(852 * 3);
    expect(Math.max(...FACE_TRIANGLES)).toBe(467);
    expect(Math.max(...mesh.index)).toBe(mesh.count - 1);
    expect(mesh.index.length).toBe(mesh.eyes[0] + mesh.eyes[1]);
  });
  it('cose la boca entera: un triángulo menos que dos por punto', () => {
    expect(mesh.mouth[1]).toBe((MOUTH.length - 2) * 3);
    const used = new Set(mesh.index.slice(mesh.mouth[0], mesh.mouth[0] + mesh.mouth[1]));
    expect(used).toEqual(new Set(MOUTH));
  });
  it('la cara obedece a la cabeza y la pared no se mueve', () => {
    expect(mesh.place[1 * 4 + 3]).toBe(1);
    const { place } = mesh.grid;
    for (const corner of [0, 28]) expect(place[corner * 4 + 3]).toBe(0);
  });
  it('las regiones nunca suman más de uno', () => {
    for (let i = 0; i < mesh.count; i++) expect(mesh.region[i * 4]! + mesh.region[i * 4 + 1]! + mesh.region[i * 4 + 2]!).toBeLessThan(1.0001);
  });
  it('sabe qué bocas están abiertas y que «piensa» mira hacia abajo', () => {
    const open = mesh.looks.filter((l) => l.open).map((l) => l.id);
    expect(open).toEqual(expect.arrayContaining(['a', 'e', 'o', 'alegre']));
    expect(open).not.toContain('sonrisa');
    expect(open).not.toContain('cerrados');
    expect(mesh.looks.find((l) => l.id === 'piensa')!.iris[1]).toBeGreaterThan(2);
  });
  it('el último anillo cae en el mismo lugar que el fondo: ahí no hay costura', () => {
    for (const [id, row] of mesh.photos) {
      const f = mesh.fits.get(id)!;
      const undo = invert([f[0]!, f[3]!, f[1]!, f[4]!, f[2]!, f[5]!]);
      for (let i = mesh.count - 36; i < mesh.count; i++) {
        const [x, y] = apply(undo, [row[i * 4]!, row[i * 4 + 1]!]);
        expect(Math.hypot(x - mesh.place[i * 4]!, y - mesh.place[i * 4 + 1]!)).toBeLessThan(0.01);
      }
    }
  });
});

describe('la boca', () => {
  it.each([['aa', 'a'], ['E', 'e'], ['O', 'o'], ['U', 'u'], ['FF', 'f'], ['SS', 's']] as const)('con «%s» usa la foto «%s»', (v, id) => {
    const life = alive();
    run(life, 0.3, undefined, sound(v));
    const top = [...life.layers].sort((a, b) => b.form[1] - a.form[1])[0]!;
    expect(top.id).toBe(id);
    expect(top.form[1]).toBeGreaterThan(0.75);
  });
  it('con la «p» se cierra del todo, aunque esté riendo', () => {
    const life = alive();
    life.mood = 'joy';
    run(life, 1);
    run(life, 0.25, undefined, sound('PP'));
    for (const l of life.layers) if (mesh.looks.find((k) => k.id === l.id)!.open) expect(l.form[1], l.id).toBeLessThan(0.02);
  });
  it('en «mamá» la «a» entre dos emes alcanza a abrir', () => {
    const life = alive();
    const tl = textToVisemes('mamá');
    const heard: Heard = { visemes: new Float32Array(VISEME_COUNT), level: 0.7 };
    let most = 0;
    for (let t = 0; t < tl.duration; t += DT) {
      sampleVisemes(tl, t, heard.visemes);
      life.update(DT, heard);
      most = Math.max(most, of(life, 'a').form[1]);
    }
    expect(most).toBeGreaterThan(0.4);
  });
  it('al callar se cierra', () => {
    const life = alive();
    run(life, 0.4, undefined, sound('aa'));
    run(life, 0.6);
    expect(of(life, 'a').form[1]).toBeLessThan(0.01);
  });
});

describe('la mezcla', () => {
  it('callada todos los pesos son números', () => {
    const life = alive();
    run(life, 1);
    for (const l of life.layers) for (const v of [...l.form, ...l.ink, l.hole]) expect(Number.isFinite(v), l.id).toBe(true);
  });
  it('ninguna región pasa de una foto entera, pase lo que pase', () => {
    const life = alive();
    const moods = ['neutral', 'warm', 'attentive', 'thinking', 'concerned', 'joy'] as const;
    const gestures = ['wave', 'nod', 'present', 'thanks'] as const;
    const heard: Heard = { visemes: new Float32Array(VISEME_COUNT), level: 0.9 };
    const tl = textToVisemes('Buenos días, soy Lucía, la asistente virtual. ¿En qué le puedo ayudar hoy?');
    for (let i = 0; i < 60 * 60; i++) {
      if (i % 90 === 0) life.mood = moods[(i / 90) % 6]!;
      if (i % 130 === 0) life.gesture(gestures[(i / 130) % 4]!);
      if (i % 70 === 0) life.accent(1);
      life.target = { x: Math.sin(i / 50), y: Math.cos(i / 80) };
      const talking = i % 700 < 450;
      if (talking) sampleVisemes(tl, ((i % 700) / 60) % tl.duration, heard.visemes);
      life.update(DT, talking ? heard : null);
      for (let r = 0; r < 4; r++) {
        const sum = life.layers.reduce((s, l) => s + l.ink[r]!, 0);
        expect(sum).toBeLessThan(1.0001);
        for (const l of life.layers) expect(l.ink[r]).toBeGreaterThanOrEqual(0);
      }
      expect(Math.max(...life.turn.map(Math.abs))).toBeLessThan(0.3);
      expect(Math.hypot(...life.gaze)).toBeLessThan(pack.face[2] * 0.09);
    }
  });
  it('de un cuadro al siguiente nada da saltos', () => {
    const life = alive();
    let was: number[] | null = null;
    life.mood = 'warm';
    run(life, 20, () => {
      const now = [...life.turn, ...life.layers.filter((l) => l.id !== 'cerrados').map((l) => l.form[1])];
      was?.forEach((v, i) => expect(Math.abs(v - now[i]!)).toBeLessThan(0.05));
      was = now;
    });
  });
});

describe('la vida', () => {
  it('parpadea entre 8 y 40 veces por minuto y cierra los ojos del todo', () => {
    const life = alive();
    let blinks = 0;
    let shut = false;
    run(life, 60, () => {
      const now = of(life, 'cerrados').form[2] > 0.95;
      if (now && !shut) blinks++;
      shut = now;
    });
    expect(blinks).toBeGreaterThanOrEqual(8);
    expect(blinks).toBeLessThanOrEqual(40);
  });
  it('sigue a la persona con la cabeza y los ojos, hacia el lado correcto', () => {
    const life = alive();
    const mean = (x: number) => {
      life.target = { x, y: 0 };
      let [yaw, gaze, n] = [0, 0, 0];
      run(life, 2);
      run(life, 20, () => {
        yaw += life.turn[0];
        gaze += life.gaze[0];
        n++;
      });
      return [yaw / n, gaze / n] as const;
    };
    const [right, left] = [mean(1), mean(-1)];
    expect(right[0]).toBeGreaterThan(0.08);
    expect(left[0]).toBeLessThan(-0.08);
    expect(right[1]).toBeGreaterThan(left[1] + 2);
  });
  it('asiente en la pausa del cliente, no mientras habla', () => {
    const life = alive();
    life.listening = true;
    life.hearing = 0.6;
    run(life, 2.4);
    const calm = life.turn[1];
    let low = calm;
    life.hearing = 0;
    run(life, 0.7, () => (low = Math.min(low, life.turn[1])));
    expect(calm - low).toBeGreaterThan(0.02);
  });
  it('la risa se calma sola', () => {
    const life = alive();
    life.mood = 'joy';
    run(life, 1.5);
    expect(of(life, 'alegre').form[0]).toBeGreaterThan(0.75);
    run(life, 5);
    expect(of(life, 'alegre').form[0]).toBeLessThan(0.25);
    expect(of(life, 'sonrisa').form[0]).toBeGreaterThan(0.55);
  });
  it('con menos movimiento casi no mueve la cabeza', () => {
    const life = alive();
    life.calm = true;
    life.gesture('thanks');
    let most = 0;
    run(life, 10, () => (most = Math.max(most, ...life.turn.map(Math.abs))));
    expect(most).toBeLessThan(0.06);
  });
  it('funciona sin las expresiones, solo con bocas y ojos', () => {
    const life = new Life(mesh.looks.filter((l) => ['a', 'e', 'o', 'u', 'f', 's', 'cerrados'].includes(l.id)), pack.face[2]);
    life.mood = 'joy';
    run(life, 2, undefined, sound('aa'));
    expect(of(life, 'a').form[1]).toBeGreaterThan(0.7);
  });
});

describe('el giro', () => {
  const move = (m: number[], [x, y, z]: number[]) => [0, 1, 2].map((r) => m[r]! * x! + m[r + 3]! * y! + m[r + 6]! * z!);
  it('la nariz va hacia donde gira, y al asentir baja', () => {
    expect(move(turning(0.1, 0, 0), [0, 0, -50])[0]).toBeGreaterThan(0);
    expect(move(turning(0, -0.1, 0), [0, 0, -50])[1]).toBeGreaterThan(0);
  });
  it('no deforma', () => {
    expect(Math.hypot(...move(turning(0.2, -0.1, 0.05), [3, 4, 12]))).toBeCloseTo(13, 6);
  });
});

it('la coronilla de Lucía queda donde empieza su cabello', () => {
  expect(crownAt(pack, 9 / 16)).toBeGreaterThan(0.15);
  expect(crownAt(pack, 9 / 16)).toBeLessThan(0.22);
});
