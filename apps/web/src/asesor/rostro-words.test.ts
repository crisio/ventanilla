import { describe, expect, it } from 'vitest';
import { DEFAULT_PERSONA, readPersona, SHOT_LIST, type HumanPack, type HumanProject, type ShotId, type TakeState } from '@ventanilla/core';
import { canGo, cuts, ESSENTIAL, EXTRA, filmingCost, fullRecipe, locked, missing, nextStep, portraitCents, portraitRecipe, progressWords, samePack, shotRecipe, SUGGESTIONS, takeWords, usd, waitingOutside, whoseFault } from './rostro-words.ts';

const project = (shots: Partial<Record<ShotId, TakeState>> = {}, chosen: number | null = 1, portraits: TakeState = 'lista'): HumanProject => ({
  id: 'h1', name: 'Lucía', createdAt: 0, ready: false, active: false, persona: DEFAULT_PERSONA, spentCents: 0,
  portraits: { state: portraits, count: 4, chosen },
  shots: Object.fromEntries(Object.entries(shots).map(([id, state]) => [id, { state }])),
});
const four = (state: TakeState) => Object.fromEntries(ESSENTIAL.map((id) => [id, state])) as Partial<Record<ShotId, TakeState>>;

describe('sugerencias', () => {
  it('todas pasan la misma revisión que hace el servidor', () => {
    for (const p of SUGGESTIONS) expect(readPersona(p)).toEqual({ persona: p, wrong: [] });
  });
});

describe('costos', () => {
  it('en dólares, hacia arriba y con los segundos', () => {
    expect(usd(5)).toBe('US$\u00a00.05');
    expect(portraitCents).toBe(3);
    expect(filmingCost(ESSENTIAL)).toBe('4 tomas, 25 segundos de video: unos US$\u00a01.79.');
    expect(filmingCost(['asiente'])).toBe('Una toma, 3 segundos de video: unos US$\u00a00.22.');
  });
});

describe('en qué va el rostro', () => {
  it('un paso claro a la vez', () => {
    expect(nextStep(project({}, null, 'nada'))).toBe('retrato');
    expect(nextStep(project())).toBe('filmar');
    expect(nextStep(project({ ...four('lista'), boca: 'filmada' }))).toBe('filmar');
    expect(nextStep(project(four('lista')))).toBe('conversar');
    expect(canGo(null, 'retrato')).toBe(false);
    expect(canGo(project({}, null), 'filmar')).toBe(false);
    expect(canGo(project(), 'conversar')).toBe(false);
  });
  it('con una toma en camino ya no se cambia el retrato; con una que falló, sí', () => {
    expect(locked(project())).toBe(false);
    expect(locked(project({ reposo: 'fallo' }))).toBe(false);
    expect(locked(project({ reposo: 'pedida' }))).toBe(true);
  });
  it('solo se vuelve a pedir lo que falta', () => {
    expect(missing(project({ reposo: 'lista', habla: 'pedida', boca: 'fallo' }), ESSENTIAL)).toEqual(['escucha', 'boca']);
    expect(ESSENTIAL.length + EXTRA.length).toBe(SHOT_LIST.length);
  });
  it('pregunta al servidor solo si allá se está haciendo algo', () => {
    expect(waitingOutside(project({ reposo: 'filmada' }))).toBe(false);
    expect(waitingOutside(project({ reposo: 'pedida' }))).toBe(true);
    expect(waitingOutside(project({}, null, 'pedida'))).toBe(true);
  });
  it('lo resume en una línea', () => {
    expect(progressWords(project())).toBe('Todavía no hay ninguna toma.');
    expect(progressWords(project({ reposo: 'lista', habla: 'pedida', boca: 'fallo' }))).toBe('1 de 17 listas, 1 filmándose, 1 que no sirvió.');
  });
});

describe('letrero de cada toma', () => {
  const s = { seconds: 5 };
  it('manda lo que está pasando ahora mismo', () => {
    expect(takeWords(undefined, s)).toEqual({ tone: 'nada', text: '5 segundos' });
    expect(takeWords({ state: 'pedida' }, s).text).toBe('Filmando');
    expect(takeWords({ state: 'filmada' }, { ...s, work: { shot: 'reposo', phase: 'revisando', ratio: 0.416 } }).text).toBe('Revisando 42\u00a0%');
    expect(takeWords({ state: 'lista' }, { ...s, trouble: 'La cara se sale del cuadro.' }).tone).toBe('mal');
    expect(takeWords({ state: 'filmada' }, { ...s, trouble: 'Este navegador no pudo abrir el video.' })).toEqual({ tone: 'duda', text: 'Falta revisarla' });
  });
  it('una toma dudosa no se ve igual que una buena', () => {
    expect(takeWords({ state: 'lista' }, s).tone).toBe('bien');
    expect(takeWords({ state: 'lista' }, { ...s, doubts: 1 }).tone).toBe('duda');
    expect(takeWords({ state: 'lista' }, { ...s, off: true }).text).toBe('Sin usar');
  });
});

describe('receta para llevar', () => {
  it('trae todas las tomas, en orden, con su duración y la regla del retrato', () => {
    const t = fullRecipe(DEFAULT_PERSONA);
    expect(t).toContain('el mismo retrato en las dos');
    expect(t.match(/^\d+\. /gm)).toHaveLength(17);
    expect(t.indexOf('1. EN REPOSO (5 segundos, necesaria)')).toBeLessThan(t.indexOf('4. LA BOCA (10 segundos, necesaria)'));
    expect(t).toContain('17. AGRADECE (4 segundos)');
  });
  it('la de una toma y la del retrato sirven solas', () => {
    expect(shotRecipe(DEFAULT_PERSONA, 'saluda')).toContain('She raises one hand');
    expect(shotRecipe(DEFAULT_PERSONA, 'saluda')).toContain('9:16, sin sonido');
    expect(portraitRecipe(DEFAULT_PERSONA)).toContain('34-year-old woman');
  });
});

it('una toma pagada solo se descarta por lo que se ve en ella', () => {
  expect(whoseFault(new Error('La cara no se ve en buena parte de la toma.'))).toEqual({ bad: true, text: 'La cara no se ve en buena parte de la toma.' });
  for (const text of ['Este navegador no pudo abrir el video.', 'Este navegador no guarda imágenes WebP: use Chrome.', 'Este navegador no puede procesar video: use Chrome.']) expect(whoseFault(new Error(text))).toEqual({ bad: false, text });
  for (const e of [new TypeError('x is undefined'), new DOMException('no', 'EncodingError'), new Error('INVALID_ARGUMENT: roi'), 'nada']) expect(whoseFault(e)).toMatchObject({ bad: false, text: expect.stringContaining('Chrome') });
});

it('corta un archivo sin perder ni repetir bytes', () => {
  expect(cuts(0)).toEqual([[0, 0]]);
  expect(cuts(10, 10)).toEqual([[0, 10]]);
  expect(cuts(25, 10)).toEqual([[0, 10], [10, 20], [20, 25]]);
});

it('reconoce si lo publicado ya no es lo último', () => {
  const clip = (file: string) => ({ file, seconds: 5, head: [1, 0, 0, 1, 0, 0] });
  const pack: HumanPack = { v: 1, id: 'h1', name: 'Lucía', width: 720, height: 1280, fps: 30, poster: 'retrato.webp', eyes: [360, 460], face: [250, 330, 220, 300], clips: { reposo: clip('reposo.webm'), habla: clip('habla.webm') }, mouth: null };
  expect(samePack(pack, { ...pack, clips: { habla: clip('habla.webm'), reposo: clip('reposo.webm') } })).toBe(true);
  expect(samePack(pack, { ...pack, clips: { ...pack.clips, saluda: clip('saluda.webm') } })).toBe(false);
  expect(samePack(null, pack)).toBe(false);
});
