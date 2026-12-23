import { describe, expect, it } from 'vitest';
import { DEFAULT_PERSONA, filmingCents, isPackFileName, packFiles, portraitPrompt, readPack, readPersona, SHOT_LIST, SHOTS, shotInput, shotPrompt, type HumanPack } from '../src/index.ts';

const pack: HumanPack = {
  v: 1, id: 'lucia', name: 'Lucía', width: 720, height: 1280, fps: 12, poster: 'retrato.webp', eyes: [360, 460], face: [220, 300, 280, 380],
  clips: { reposo: { file: 'reposo.webm', seconds: 5, head: [1, 0, 0, 1, 0, 0] } },
  mouth: { file: 'boca.webp', columns: 2, count: 2, cell: [200, 180], box: [260, 560, 200, 180], shapes: [0, 0.5, 0, 0, 1, 0.5, 0, 0], rest: 0 },
};

describe('la receta', () => {
  it('cada toma está una vez, con las cuatro imprescindibles primero', () => {
    expect(SHOT_LIST.map((s) => s.id)).toEqual([...SHOTS]);
    expect(SHOT_LIST.filter((s) => s.essential).map((s) => s.id)).toEqual(['reposo', 'escucha', 'habla', 'boca']);
    expect(SHOT_LIST.filter((s) => !s.closedLips).map((s) => s.id)).toEqual(['boca']);
    // Kling 3.0 filma de 3 a 15 segundos.
    for (const s of SHOT_LIST) expect(s.seconds >= 3 && s.seconds <= 15, s.id).toBe(true);
  });

  it('toda toma empieza y termina en el retrato, sin sonido', () => {
    for (const id of SHOTS) expect(shotInput(DEFAULT_PERSONA, id, 'https://x/r.png')).toMatchObject({ image_url: 'https://x/r.png', last_image_url: 'https://x/r.png', sound: 'off' });
    expect(shotPrompt(DEFAULT_PERSONA, 'saluda')).toContain('lips stay gently closed');
    expect(shotPrompt(DEFAULT_PERSONA, 'boca')).not.toContain('lips stay gently closed');
  });

  it('para un hombre no queda ningún "she" ni "her"', () => {
    for (const id of SHOTS) expect(shotPrompt({ ...DEFAULT_PERSONA, gender: 'hombre' }, id)).not.toMatch(/\b(she|her|hers|woman)\b/i);
    expect(portraitPrompt({ ...DEFAULT_PERSONA, gender: 'hombre' })).toContain('man who works');
  });

  it('el estimado redondea hacia arriba', () => {
    expect(filmingCents([])).toBe(0);
    expect(filmingCents(['reposo', 'escucha', 'habla', 'boca'])).toBe(179);
    expect(filmingCents(SHOTS)).toBe(Math.ceil(SHOT_LIST.reduce((n, s) => n + s.seconds, 0) * 7.14));
  });

  it('una descripción incompleta usa la de siempre; una que no sirve lo dice', () => {
    expect(readPersona({ name: '  Don   Beto ', gender: 'hombre', age: 58 })).toEqual({ persona: { ...DEFAULT_PERSONA, name: 'Don Beto', gender: 'hombre', age: 58 }, wrong: [] });
    expect(readPersona({ age: 12, gender: 'niña', look: 'x'.repeat(500), clothes: ' ' }).wrong).toEqual(['look', 'clothes', 'gender', 'age']);
    expect(readPersona(null)).toEqual({ persona: DEFAULT_PERSONA, wrong: [] });
  });
});

describe('el paquete', () => {
  it('lo bueno pasa igual y nombra sus archivos', () => {
    expect(readPack(JSON.parse(JSON.stringify(pack)))).toEqual(pack);
    expect(packFiles(pack)).toEqual(['retrato.webp', 'reposo.webm', 'boca.webp']);
  });

  it('lo roto no pasa', () => {
    const bad: unknown[] = [
      null, {}, { ...pack, v: 2 }, { ...pack, clips: {} }, { ...pack, poster: '../x.webp' },
      { ...pack, clips: { boca: pack.clips.reposo } }, { ...pack, clips: { reposo: { ...pack.clips.reposo, head: [1, 0, 0] } } },
      { ...pack, clips: { reposo: { ...pack.clips.reposo, head: [1, 0, 0, 1, 0, null] } } },
      { ...pack, mouth: { ...pack.mouth, rest: 2 } }, { ...pack, mouth: { ...pack.mouth, shapes: [0] } },
    ];
    for (const b of bad) expect(readPack(b), JSON.stringify(b)?.slice(0, 60)).toBeNull();
    for (const f of ['../a.webm', 'a/b.webm', 'a.js', 'A.webm', '']) expect(isPackFileName(f)).toBe(false);
  });
});
