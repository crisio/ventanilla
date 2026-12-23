/**
 * La voz de Lucía en la demostración, ya grabada (`tools/voz/grabar.mjs`): suena igual en
 * todos los equipos y mueve la boca con el sonido de verdad. Lo que no esté grabado lo
 * dice la voz del navegador.
 */
import { BASE } from '../lib/config.ts';
import { withoutDigits } from './sin-numeros.ts';

const WHERE = `${BASE}voz/`;
const files = new Map<string, Promise<ArrayBuffer>>();
let index: Promise<Record<string, string>> | null = null;

/** Cada archivo se baja una vez. Lo que falla se vuelve a pedir. */
export function download(file: string): Promise<ArrayBuffer> {
  let hit = files.get(file);
  if (!hit) {
    hit = fetch(WHERE + file, { signal: AbortSignal.timeout(15_000) }).then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      return r.arrayBuffer();
    });
    files.set(file, hit);
    hit.catch(() => files.delete(file));
  }
  return hit;
}

const list = (): Promise<Record<string, string>> =>
  (index ??= fetch(`${WHERE}lucia/indice.json`, { cache: 'no-cache', signal: AbortSignal.timeout(8000) })
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : {}))
    .catch(() => {
      index = null;
      return {};
    }));

/** `file`: por ejemplo `daniel/cobro.mp3`. */
export const clip = async (file: string, ctx: AudioContext): Promise<AudioBuffer> =>
  // Decodificar vacía lo que recibe: va una copia.
  ctx.decodeAudioData((await download(file)).slice(0));

/** `null`: esa frase no está grabada. */
export async function recorded(speech: string, ctx: AudioContext): Promise<AudioBuffer | null> {
  const all = await list();
  const file = all[speech] ?? all[withoutDigits(speech)];
  return file ? clip(`lucia/${file}`, ctx) : null;
}

/** Va bajando la voz mientras todavía no hace falta. `only`: nada más las que empiezan así. */
export async function warmUp(only = ''): Promise<void> {
  for (const [text, file] of Object.entries(await list())) if (text.startsWith(only)) await download(`lucia/${file}`).catch(() => undefined);
}
