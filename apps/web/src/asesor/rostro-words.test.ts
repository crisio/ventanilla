import { describe, expect, it } from 'vitest';
import { BY_HAND, DEFAULT_PERSONA, PHOTOS, PORTRAIT_CENTS, readPersona, stillCents, stillPrompt, STILLS, type HumanPack, type HumanProject, type StillId, type TakeState } from '@ventanilla/core';
import { allRecipes, canGo, costOf, costWords, ESSENTIAL, FACE_CENTS, locked, lookOf, LOOKS, missing, MOUTHS, namedAfter, nextStep, progressWords, samePack, shareOut, stepNote, SUGGESTIONS, usd, waitingOutside, whoseFault } from './rostro-words.ts';

const project = (photos: Partial<Record<StillId, TakeState>> = {}, chosen: number | null = 1, portraits: TakeState = 'lista'): HumanProject => ({
  id: 'h1', name: 'Lucía', createdAt: 0, ready: false, active: false, persona: DEFAULT_PERSONA, spentCents: 0,
  portraits: { state: portraits, count: 4, chosen },
  photos: Object.fromEntries(Object.entries(photos).map(([id, state]) => [id, { state }])),
});
const enough = Object.fromEntries(['base', ...ESSENTIAL].map((id) => [id, 'lista'])) as Partial<Record<StillId, TakeState>>;

it('todas las sugerencias pasan la misma revisión que hace el servidor', () => {
  for (const p of SUGGESTIONS) expect(readPersona(p)).toEqual({ persona: p, wrong: [] });
});

it('el precio que se confirma es la suma de lo que se va a pedir', () => {
  expect(usd(5)).toBe('US$\u00a00.05');
  expect(costOf(STILLS)).toBe(stillCents(1) + stillCents(PHOTOS.length));
  expect(costOf(PHOTOS)).toBe(stillCents(PHOTOS.length));
  expect(costOf(['base'])).toBe(stillCents(1));
  expect(FACE_CENTS).toBe(PORTRAIT_CENTS + costOf(STILLS));
  expect(costWords(['a'])).toBe(`Una foto: unos ${usd(stillCents(1))}.`);
  expect(costWords(STILLS)).toBe(`13 fotos: unos ${usd(costOf(STILLS))}.`);
});

describe('en qué va el rostro', () => {
  it('un paso claro a la vez', () => {
    expect(nextStep(project({}, null, 'nada'))).toBe('retrato');
    expect(nextStep(project())).toBe('fotos');
    expect(nextStep(project({ ...enough, a: 'hecha' }))).toBe('fotos');
    expect(nextStep(project(enough))).toBe('conversar');
    expect(canGo(null, 'retrato')).toBe(false);
    expect(canGo(project({}, null), 'fotos')).toBe(false);
    expect(canGo(project(), 'conversar')).toBe(false);
  });
  it('la base y el retrato cambian mientras nada haya salido de ellos', () => {
    expect(locked(project({ base: 'lista' }))).toBe(false);
    expect(locked(project({ base: 'lista', a: 'fallo' }))).toBe(false);
    expect(locked(project({ base: 'lista', a: 'pedida' }))).toBe(true);
  });
  it('solo se vuelve a pedir lo que falta', () => {
    expect(missing(project())).toEqual(STILLS);
    expect(missing(project({ base: 'lista', a: 'pedida', e: 'fallo', o: 'hecha' }), ['base', 'a', 'e', 'o', 'u'])).toEqual(['e', 'u']);
    expect([...MOUTHS, ...LOOKS].sort()).toEqual([...PHOTOS].sort());
  });
  it('pregunta al servidor solo si allá se está haciendo algo', () => {
    expect(waitingOutside(project({ base: 'hecha' }))).toBe(false);
    expect(waitingOutside(project({ base: 'pedida' }))).toBe(true);
    expect(waitingOutside(project({}, null, 'pedida'))).toBe(true);
  });
  it('la barra dice qué ya está, qué falta y qué cuesta', () => {
    const all = Object.fromEntries(STILLS.map((id) => [id, 'lista'])) as Partial<Record<StillId, TakeState>>;
    const steps = (p: HumanProject | null, paid = true): string[] => (['describir', 'retrato', 'fotos', 'conversar', 'usar'] as const).map((s) => stepNote(p, s, paid));
    const [portrait, stills] = [usd(PORTRAIT_CENTS), usd(costOf(STILLS))];
    expect(steps(null)).toEqual(['Sin costo', portrait, stills, 'Sin costo', 'Sin costo']);
    expect(steps(null, false)).toEqual(['Sin costo', 'A mano', 'A mano', 'Sin costo', 'Sin costo']);
    expect(steps({ ...project({}, null, 'nada'), portraits: { state: 'nada', count: 0, chosen: null } })).toEqual(['Listo', portrait, stills, 'Sin costo', 'Sin costo']);
    expect(stepNote(project({}, null, 'pedida'), 'retrato', true)).toBe('Haciéndose');
    expect(stepNote(project({}, null), 'retrato', true)).toBe('Escójalo');
    expect(stepNote(project({ base: 'pedida' }), 'fotos', true)).toBe('Haciéndose');
    expect(stepNote(project({ base: 'lista', a: 'pedida' }), 'fotos', true)).toBe('1 de 13');
    expect(steps({ ...project(all), active: true })).toEqual(['Listo', 'Listo', 'Listas', 'Sin costo', 'Atiende hoy']);
  });
  it('lo resume en una línea', () => {
    expect(progressWords(project())).toBe('Todavía no hay ninguna foto.');
    expect(progressWords(project({ base: 'lista', a: 'pedida', e: 'hecha', o: 'fallo' }))).toBe('1 de 13 listas, 1 haciéndose, 1 por revisar, 1 que no sirvió.');
  });
});

describe('letrero de cada foto', () => {
  it('manda lo que está pasando ahora mismo', () => {
    expect(lookOf(undefined)).toEqual({ tone: 'nada', text: 'Falta' });
    expect(lookOf({ state: 'pedida' }).text).toBe('Haciéndose');
    expect(lookOf({ state: 'hecha' }, { work: 'revisando' }).text).toBe('Revisándola');
    expect(lookOf({ state: 'lista' }, { queued: true }).text).toBe('En turno');
    expect(lookOf(undefined, { trouble: 'No se ve ninguna cara.' }).tone).toBe('mal');
    expect(lookOf({ state: 'hecha' }, { trouble: 'Este navegador no pudo.' })).toEqual({ tone: 'duda', text: 'Falta revisarla' });
    // Está guardada: no se dice que no sirvió, porque eso invita a pagarla otra vez.
    expect(lookOf({ state: 'lista' }, { trouble: 'No se pudo leer.' })).toEqual({ tone: 'duda', text: 'No se pudo leer' });
  });
  it('una dudosa no se ve igual que una buena', () => {
    expect(lookOf({ state: 'lista' }).tone).toBe('bien');
    expect(lookOf({ state: 'lista' }, { doubts: 1 }).tone).toBe('duda');
    expect(lookOf({ state: 'lista' }, { off: true }).text).toBe('Sin usar');
  });
});

describe('a mano', () => {
  it('las recetas van todas, en orden, con el modelo de la suscripción', () => {
    const t = allRecipes(DEFAULT_PERSONA);
    expect(t).toContain(BY_HAND.edit.name);
    expect(t.match(/^\d+\. /gm)).toHaveLength(STILLS.length);
    let from = 0;
    for (const id of STILLS) {
      const at = t.indexOf(stillPrompt(DEFAULT_PERSONA, id), from);
      expect(at, id).toBeGreaterThan(from);
      from = at;
    }
  });
  it('reconoce la foto por el nombre del archivo, sin adivinar', () => {
    for (const [name, id] of [['a.png', 'a'], ['boca-e (1).png', 'e'], ['03 cerrados.webp', 'cerrados'], ['base.png', 'base'], ['Sonrisa_final.JPG', 'sonrisa']] as const) expect(namedAfter(name), name).toBe(id);
    for (const name of ['hf_20260101_a1b2c3.png', 'foto.png', 'imagen a color.png', 'descarga (3).png']) expect(namedAfter(name), name).toBeNull();
  });
  it('reparte las demás en orden y nunca dos en la misma casilla', () => {
    expect(shareOut(['x1.png', 'e.png', 'x2.png'], ['a', 'e', 'o'])).toEqual([{ id: 'a', sure: false }, { id: 'e', sure: true }, { id: 'o', sure: false }]);
    expect(shareOut(['a.png', 'a (1).png'], ['a', 'e'])).toEqual([{ id: 'a', sure: true }, { id: 'e', sure: false }]);
    expect(shareOut(['x.png', 'y.png'], ['a'])).toEqual([{ id: 'a', sure: false }, { id: null, sure: false }]);
  });
});

it('una foto pagada solo se descarta por lo que se ve en ella', () => {
  expect(whoseFault(new Error('No se ve ninguna cara.'))).toEqual({ bad: true, text: 'No se ve ninguna cara.' });
  expect(whoseFault(new Error('Este navegador no guarda imágenes WebP: use Chrome.'))).toMatchObject({ bad: false, text: expect.stringContaining('WebP') });
  for (const e of [new TypeError('x is undefined'), new DOMException('no', 'EncodingError'), new Error('INVALID_ARGUMENT: roi'), 'nada']) expect(whoseFault(e)).toMatchObject({ bad: false, text: expect.stringContaining('Chrome') });
});

it('reconoce si lo publicado ya no es lo último', () => {
  const photo = (file: string, x = 1) => ({ file, points: [x, 2] });
  const pack: HumanPack = { v: 2, id: 'h1', name: 'Lucía', width: 720, height: 1280, poster: 'retrato.webp', eyes: [360, 460], face: [250, 330, 220, 300], crop: [138, 228, 447, 540], points: [1, 2, 3], photos: { a: photo('a.webp'), e: photo('e.webp') } };
  expect(samePack(pack, { ...pack, photos: { e: photo('e.webp'), a: photo('a.webp') } })).toBe(true);
  expect(samePack(pack, { ...pack, photos: { ...pack.photos, o: photo('o.webp') } })).toBe(false);
  // Se repitió: el archivo se llama igual, pero la cara quedó en otro lugar.
  expect(samePack(pack, { ...pack, photos: { ...pack.photos, a: photo('a.webp', 5) } })).toBe(false);
  expect(samePack(null, pack)).toBe(false);
});
