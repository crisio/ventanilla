import { SIZE } from './config.ts';

/** Archivos de los rostros en D1. Uno guardado ya no cambia: subirlo otra vez crea otro, y el publicado sigue igual. */

export interface FileRow { id: number; type: string; size: number; parts: number }

/** Qué es, según sus primeros bytes. El nombre y las cabeceras los escribe quien lo manda. */
export function sniff(b: Uint8Array): string | null {
  const text = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') return 'image/webp';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^\s*[{[]/.test(text(0, 16))) return 'application/json';
  return null;
}

/** Un retrato tal como llegó no cabe en una fila de D1. Mientras no tenga número (`photos.ts`), no existe para nadie. */
export async function storePortrait(env: Env, humanId: string, type: string, bytes: Uint8Array, url: string | null): Promise<number> {
  const parts = Math.ceil(bytes.byteLength / SIZE.part);
  const id = await env.DB.prepare("INSERT INTO human_files (human_id, name, type, size, parts, at, url) VALUES (?1, 'retrato', ?2, ?3, ?4, ?5, ?6) RETURNING id")
    .bind(humanId, type, bytes.byteLength, parts, Date.now(), url).first<number>('id');
  for (let n = 1; n <= parts; n++) {
    await env.DB.prepare('INSERT INTO human_parts (file_id, n, body) VALUES (?1, ?2, ?3)').bind(id, n, bytes.subarray((n - 1) * SIZE.part, n * SIZE.part).toBase64()).run();
  }
  return id!;
}

/** De a una parte, según las va pidiendo quien descarga. Con el tamaño por delante, distingue un archivo completo de uno cortado. */
export function sendFile(env: Env, f: FileRow, headers: Record<string, string> = {}): Response {
  let n = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (n === f.parts) return c.close();
      const part = await env.DB.prepare('SELECT body FROM human_parts WHERE file_id = ?1 AND n = ?2').bind(f.id, ++n).first<string>('body');
      if (part === null) throw new Error('falta una parte');
      c.enqueue(Uint8Array.fromBase64(part));
    },
  });
  return new Response(body.pipeThrough(new FixedLengthStream(f.size)), { headers: { 'content-type': f.type, 'content-length': String(f.size), ...headers } });
}
