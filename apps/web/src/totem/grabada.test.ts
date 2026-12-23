import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../../public/voz/lucia');
const read = (f: string) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Record<string, string>;

it('cada frase grabada tiene su archivo, y no sobra ninguno', () => {
  const touch = read('indice.json');
  const talk = read('hablado.json');
  expect(Object.keys(touch).filter((t) => t in talk)).toEqual([]);
  expect([...new Set([...Object.values(touch), ...Object.values(talk)])].sort()).toEqual(readdirSync(DIR).filter((f) => f.endsWith('.mp3')).sort());
});
