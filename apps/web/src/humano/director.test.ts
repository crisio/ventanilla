import { SHOTS, type ClipId } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import type { AvatarGesture, AvatarMood } from '../avatar/types.ts';
import { Director, JOIN, type Moment } from './director.ts';

const ALL = SHOTS.filter((s): s is ClipId => s !== 'boca');
const CALM: Moment = { mood: 'neutral', speaking: false, listening: false };

/** Reproduce de mentira, cuadro por cuadro, y anota en qué segundo entra cada toma. */
function theatre(clips: readonly ClipId[] = ALL, seconds = 5) {
  let seed = 7;
  const d = new Director((c) => clips.includes(c), () => (seed = (seed * 16807) % 2147483647) / 2147483647);
  let clip: ClipId = 'reposo';
  let left = seconds;
  let t = 0;
  const cuts: { t: number; clip: ClipId; fade: number }[] = [];
  return {
    d,
    cuts,
    get clip() {
      return clip;
    },
    names: () => cuts.map((c) => c.clip),
    run(s: number, m: Partial<Moment> = {}) {
      const moment = { ...CALM, ...m };
      for (const end = t + s; t < end; t += 1 / 60) {
        left -= 1 / 60;
        const cut = d.next({ clip, left }, moment, 1 / 60);
        if (!cut) continue;
        clip = cut.clip;
        left = seconds;
        cuts.push({ t, ...cut });
      }
    },
  };
}

describe('en reposo', () => {
  it('cambia solo al final de cada toma y nunca repite tres veces la misma', () => {
    const s = theatre();
    s.run(120);
    expect(s.cuts.length).toBeGreaterThan(20);
    expect(s.cuts.every((c) => c.fade === JOIN.end)).toBe(true);
    expect(new Set(s.names())).toEqual(new Set(['reposo', 'reposo2']));
    expect(s.names().join(' ')).not.toMatch(/\b(\S+) \1 \1\b/);
  });

  it.each([['warm', 'calida', 1], ['joy', 'alegre', 1], ['concerned', 'preocupada', 2], ['thinking', 'piensa', 2]] as const)('%s: la cara se hace y después se asienta', (mood, clip, times) => {
    const s = theatre();
    s.run(1);
    s.run(60, { mood });
    expect(s.cuts[0]!.t).toBeLessThan(1.1);
    expect(s.names().slice(0, times)).toEqual(Array(times).fill(clip));
    expect(s.names().slice(times).every((c) => c.startsWith('reposo'))).toBe(true);
  });

  it('escucha asintiendo, con descansos entre medio', () => {
    const s = theatre();
    s.run(40, { listening: true });
    expect(s.names()[0]).toBe('escucha');
    expect(s.names().filter((c) => c === 'escucha').length).toBeGreaterThan(2);
    expect(s.names().join(' ')).not.toContain('escucha escucha');
    expect(s.names().every((c) => c === 'escucha' || c.startsWith('reposo'))).toBe(true);
  });

  it('no se queda mirando abajo cuando el cliente empieza a hablar', () => {
    const s = theatre();
    s.run(1, { mood: 'thinking' });
    expect(s.clip).toBe('piensa');
    s.run(0.1, { mood: 'thinking', listening: true });
    expect(s.clip).toBe('escucha');
  });
});

describe('al hablar', () => {
  it.each([['neutral', /^habla2?$/], ['warm', /^habla-calida$/], ['concerned', /^habla-preocupada$/], ['joy', /^habla-alegre$/]] as const)('%s: reacciona en el mismo cuadro', (mood, clip) => {
    const s = theatre();
    s.run(2);
    s.run(0.05, { mood, speaking: true });
    expect(s.clip).toMatch(clip);
    expect(s.cuts.at(-1)).toMatchObject({ fade: JOIN.middle });
    expect(s.cuts.at(-1)!.t).toBeLessThan(2.03);
  });

  it('una frase larga no repite dos veces seguidas la misma toma', () => {
    for (const mood of ['neutral', 'warm', 'joy', 'concerned'] as AvatarMood[]) {
      const s = theatre();
      s.run(40, { mood, speaking: true });
      expect(s.names().every((c) => c.startsWith('habla'))).toBe(true);
      expect(s.names().join(' ')).not.toMatch(/(?:^| )(\S+) \1(?: |$)/);
    }
  });

  it('si el ánimo cambia a media frase, la cara cambia con él', () => {
    const s = theatre();
    s.run(1.5, { speaking: true });
    s.run(0.05, { speaking: true, mood: 'concerned' });
    expect(s.clip).toBe('habla-preocupada');
  });

  it('una pausa corta entre dos frases no la interrumpe; al callar del todo, sí', () => {
    const s = theatre();
    s.run(1, { speaking: true });
    const talk = s.clip;
    s.run(0.2);
    s.run(0.5, { speaking: true });
    expect(s.clip).toBe(talk);
    s.run(0.6, { listening: true });
    expect(s.clip).toBe('escucha');
  });
});

describe('gestos', () => {
  const GESTURES: [AvatarGesture, ClipId][] = [['wave', 'saluda'], ['nod', 'asiente'], ['present', 'presenta'], ['thanks', 'agradece']];
  it.each(GESTURES)('%s se hace una vez, completo, aunque esté hablando', (g, clip) => {
    const s = theatre();
    s.run(1);
    s.d.gesture(g);
    s.run(30, { mood: 'warm', speaking: true });
    expect(s.names()[0]).toBe(clip);
    expect(s.names().filter((c) => c === clip)).toHaveLength(1);
    expect(s.cuts[1]!.t - s.cuts[0]!.t).toBeGreaterThan(4.7);
    // Después del saludo sigue con la cara que tocaba.
    expect(s.cuts[1]!.clip).toBe('habla-calida');
  });

  it('un segundo gesto espera a que termine el primero', () => {
    const s = theatre();
    s.d.gesture('wave');
    s.run(1);
    s.d.gesture('present');
    s.run(2);
    expect(s.clip).toBe('saluda');
    s.run(3);
    expect(s.names()).toEqual(['saluda', 'presenta']);
  });
});

describe('cuando faltan tomas', () => {
  it('con solo el reposo atiende igual y no corta sin motivo', () => {
    const s = theatre(['reposo']);
    for (const g of ['wave', 'nod', 'present', 'thanks'] as const) s.d.gesture(g);
    for (const mood of ['neutral', 'warm', 'attentive', 'thinking', 'concerned', 'joy'] as const) {
      s.run(6, { mood, speaking: true });
      s.run(6, { mood, listening: true });
      s.run(6, { mood });
    }
    expect(new Set(s.names())).toEqual(new Set(['reposo']));
    expect(s.cuts.every((c) => c.fade === JOIN.end)).toBe(true);
  });

  it('con las esenciales, toda frase usa la de hablar', () => {
    const s = theatre(['reposo', 'escucha', 'habla']);
    s.run(1);
    s.run(12, { mood: 'joy', speaking: true });
    expect(new Set(s.names())).toEqual(new Set(['habla']));
    expect(s.cuts).toHaveLength(3);
  });

  it('con dos reposos y sin tomas de hablar tampoco brinca de una a otra', () => {
    const s = theatre(['reposo', 'reposo2']);
    s.run(20, { speaking: true });
    expect(s.cuts.length).toBeLessThan(6);
  });
});

describe('lo que conviene tener listo', () => {
  it('incluye lo que de verdad sigue y la toma para ponerse a hablar', () => {
    const s = theatre();
    for (let i = 0; i < 12; i++) {
      s.run(2, { mood: 'warm' });
      const ready = s.d.likely({ ...CALM, mood: 'warm' });
      expect(ready).toContain('habla-calida');
      expect(ready.length).toBeLessThan(4);
      const n = s.cuts.length;
      while (s.cuts.length === n) s.run(1 / 60, { mood: 'warm' });
      expect(ready).toContain(s.clip);
    }
  });
});
