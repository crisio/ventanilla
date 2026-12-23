import { describe, expect, it } from 'vitest';
import { DEFAULT_PERSONA, FACE_POINTS, HAND_CREDITS, type HumanPack, isPackFileName, isPhotoId, isStillId, packFiles, PHOTO_LIST, PHOTOS, PORTRAIT_CENTS, portraitPrompt, readPack, readPersona, stillCents, stillInput, stillPrompt, STILLS } from '../src/index.ts';

const pack: HumanPack = {
  v: 2, id: 'lucia', name: 'Lucía', width: 720, height: 1280, poster: 'retrato.webp', eyes: [352.9, 451.1], face: [247, 360, 229, 276], crop: [138, 228, 447, 540],
  points: Array.from({ length: FACE_POINTS * 3 }, (_, i) => i / 10),
  photos: Object.fromEntries(PHOTOS.map((id) => [id, { file: `${id}.webp`, points: Array.from({ length: FACE_POINTS * 2 }, (_, i) => i / 10) }])),
};
const text = JSON.stringify(pack);

describe('la receta de fotos', () => {
  it('cada foto está una vez; sin las bocas y los ojos cerrados no hay rostro', () => {
    expect(PHOTO_LIST.map((p) => p.id)).toEqual([...PHOTOS]);
    expect(PHOTO_LIST.filter((p) => p.essential).map((p) => p.id)).toEqual(['a', 'e', 'o', 'u', 'f', 's', 'cerrados']);
  });
  it('para un hombre no queda ningún "she" ni "her"', () => {
    const he = { ...DEFAULT_PERSONA, gender: 'hombre' as const };
    for (const text of [portraitPrompt(he), ...STILLS.map((id) => stillPrompt(he, id))]) expect(text).not.toMatch(/\b(she|her|hers|woman)\b/i);
  });
  it('cada foto pide que no cambie nada más', () => {
    for (const id of PHOTOS) expect(stillPrompt(DEFAULT_PERSONA, id)).toMatch(/^Edit this exact photo\. Keep the same woman, same head position/);
  });
  it('se piden de una en una, chicas y a partir de una sola imagen', () => {
    for (const id of STILLS) expect(stillInput(DEFAULT_PERSONA, id, 'https://x/r.png')).toMatchObject({ image_urls: ['https://x/r.png'], aspect_ratio: '9:16', resolution: '1k', quality: 'low', enhance_prompt: false });
  });
  it('un rostro completo cuesta centavos, y el estimado redondea hacia arriba', () => {
    expect(stillCents(0)).toBe(0);
    expect(PORTRAIT_CENTS + stillCents(STILLS.length)).toBe(29);
    expect(HAND_CREDITS).toBe(3.73);
  });

  it('una descripción incompleta usa la de siempre; una que no sirve lo dice', () => {
    expect(readPersona({ name: '  Don   Beto ', gender: 'hombre', age: 58 })).toEqual({ persona: { ...DEFAULT_PERSONA, name: 'Don Beto', gender: 'hombre', age: 58 }, wrong: [] });
    expect(readPersona({ age: 12, gender: 'niña', look: 'x'.repeat(500), clothes: ' ' }).wrong).toEqual(['look', 'clothes', 'gender', 'age']);
    expect(readPersona(null)).toEqual({ persona: DEFAULT_PERSONA, wrong: [] });
  });
});

describe('el paquete de fotos', () => {
  it('acepta uno completo', () => {
    expect(readPack(JSON.parse(text))).toEqual(pack);
    expect(packFiles(pack)).toHaveLength(PHOTOS.length + 1);
  });
  const broken: [string, (p: any) => void][] = [
    ['otra versión', (p) => (p.v = 1)],
    ['identificador raro', (p) => (p.id = '../otro')],
    ['archivo fuera de la carpeta', (p) => (p.photos.a.file = '../clave.webp')],
    ['foto que no existe', (p) => (p.photos.salto = p.photos.a)],
    ['faltan puntos', (p) => p.points.pop()],
    ['un punto que no es número', (p) => (p.photos.e.points[3] = null)],
    ['recorte fuera del retrato', (p) => (p.crop[2] = 900)],
    ['cara sin ancho', (p) => (p.face[2] = 0)],
    ['ojos en la orilla de arriba', (p) => (p.eyes[1] = 0)],
    ['ojos debajo del retrato', (p) => (p.eyes[1] = 1300)],
    ['ojos a un lado del retrato', (p) => (p.eyes[0] = 720)],
    ['sin fotos', (p) => delete p.photos],
    ['foto vacía', (p) => (p.photos.o = null)],
    ['sin la boca de la «a»', (p) => delete p.photos.a],
    ['sin los ojos cerrados', (p) => delete p.photos.cerrados],
  ];
  it.each(broken)('no acepta: %s', (_, harm) => {
    const p = JSON.parse(text);
    harm(p);
    expect(readPack(p)).toBeNull();
  });
  it('sin una expresión sigue sirviendo', () => {
    const p = JSON.parse(text);
    delete p.photos.piensa;
    expect(readPack(p)?.photos.piensa).toBeUndefined();
  });
  it('no confunde nombres heredados con fotos, ni deja pasar rutas', () => {
    expect(isPhotoId('constructor')).toBe(false);
    expect([isPhotoId('base'), isStillId('base')]).toEqual([false, true]);
    for (const f of ['../a.webp', 'a/b.webp', 'a.js', 'a.mp4', 'A.webp', '']) expect(isPackFileName(f)).toBe(false);
  });
});
