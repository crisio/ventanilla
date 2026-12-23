import { describe, expect, it } from 'vitest';
import { cleanPrompt, DEFAULT_PERSONA, FACE_POINTS, facePackFiles, isPhotoId, PHOTO_LIST, photoCredits, photoPrompt, PHOTOS, readFacePack, readPhotoPack, type PhotoPack } from '../src/index.ts';

const pack: PhotoPack = {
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
    for (const text of [cleanPrompt(he), ...PHOTOS.map((id) => photoPrompt(he, id))]) expect(text).not.toMatch(/\b(she|her|hers|woman)\b/i);
  });
  it('cada foto pide que no cambie nada más', () => {
    for (const id of PHOTOS) expect(photoPrompt(DEFAULT_PERSONA, id)).toMatch(/^Edit this exact photo\. Keep the same woman, same head position/);
  });
  it('un rostro completo cuesta menos de cinco créditos', () => {
    expect(photoCredits()).toBe(3.73);
    expect(photoCredits(['a'])).toBeLessThan(photoCredits());
  });
});

describe('el paquete de fotos', () => {
  it('acepta uno completo', () => {
    expect(readPhotoPack(pack)).toEqual(pack);
    expect(readFacePack(pack)).toEqual(pack);
    expect(facePackFiles(pack)).toHaveLength(PHOTOS.length + 1);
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
    ['sin fotos', (p) => delete p.photos],
    ['foto vacía', (p) => (p.photos.o = null)],
  ];
  it.each(broken)('no acepta: %s', (_, harm) => {
    const p = JSON.parse(text);
    harm(p);
    expect(readFacePack(p)).toBeNull();
  });
  it('sin una expresión sigue sirviendo', () => {
    const p = JSON.parse(text);
    delete p.photos.piensa;
    expect(readPhotoPack(p)?.photos.piensa).toBeUndefined();
  });
  it('no confunde nombres heredados con fotos', () => {
    expect(isPhotoId('constructor')).toBe(false);
  });
});
