import { type HumanClip, packFiles, readPack } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import { assemble, type Reference } from './process.ts';

const ref: Reference = { points: [], poster: new Blob(), eyes: [353.5, 455], face: [256, 385, 195, 209] };
const clip = (file: string): HumanClip => ({ file, seconds: 5, head: Array.from({ length: 120 }, () => [1, 0, 0, 1, 0, 0]).flat() });

describe('el paquete', () => {
  it('lo que se arma pasa la revisión del servidor y del tótem', () => {
    const pack = assemble('lucia', 'Lucía', ref, { reposo: clip('reposo.webm'), habla: clip('habla.mp4') }, null);
    expect(readPack(JSON.parse(JSON.stringify(pack)))).toEqual(pack);
    expect(packFiles(pack)).toEqual(['retrato.webp', 'reposo.webm', 'habla.mp4']);
  });
});
