import { isPackFileName, type ShotId } from '@ventanilla/core';
import { FACE, LIFE, SIZE } from './config.ts';
import { ApiError, bad } from './http.ts';

/**
 * Archivos de los rostros en D1, en partes de 1 MB. Un archivo completo ya no cambia: subirlo otra vez
 * crea otro, y el publicado sigue sirviéndose igual hasta que alguien publica de nuevo.
 */

export const TYPES: Record<string, string> = { webm: 'video/webm', mp4: 'video/mp4', webp: 'image/webp', json: 'application/json' };
export const typeOf = (name: string): string => TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream';

/** Qué es, según sus primeros bytes. El nombre y las cabeceras los escribe quien lo manda. */
export function sniff(b: Uint8Array): string | null {
  const text = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  if (text(0, 4) === '\x1aE\xdf\xa3') return 'video/webm';
  if (text(4, 4) === 'ftyp') return 'video/mp4';
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') return 'image/webp';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^\s*[{[]/.test(text(0, 16))) return 'application/json';
  return null;
}

const addPart = (env: Env, body: string, size: number, fileSql: string, n: number, ...key: unknown[]): D1PreparedStatement =>
  env.DB.prepare(
    `INSERT INTO human_parts (file_id, n, size, body) SELECT id, ?1, ?2, ?3 FROM human_files WHERE ${fileSql}
     ON CONFLICT (file_id, n) DO UPDATE SET size = excluded.size, body = excluded.body`,
  ).bind(n, size, body, ...key);

/* ───────── lo que sube la consola ───────── */

export interface Part {
  name: string;
  /** Desde 1. */
  n: number;
  of: number;
  /** La sesión que lo sube: dos consolas abiertas a la vez no mezclan sus partes. */
  upload: string;
  /** La toma que queda lista cuando el archivo está completo. */
  shot: ShotId | null;
}

/** Las partes pueden llegar en cualquier orden y repetidas. Devuelve si con esta ya está completo. */
export async function savePart(env: Env, humanId: string, p: Part, bytes: Uint8Array): Promise<boolean> {
  if (!isPackFileName(p.name)) throw bad('Ese nombre de archivo no sirve.');
  if (!(Number.isInteger(p.n) && Number.isInteger(p.of) && p.n >= 1 && p.n <= p.of)) throw bad('No se entendió qué parte del archivo es.');
  if (p.of > FACE.fileParts) throw new ApiError(413, 'muy_grande', `Cada archivo puede pesar hasta ${FACE.fileParts} MB.`);
  if (bytes.byteLength === 0) throw bad('El archivo llegó vacío.');
  if (p.n === 1 && sniff(bytes) !== typeOf(p.name)) throw new ApiError(415, 'formato_no_valido', 'El contenido del archivo no corresponde a su nombre.');

  const now = Date.now();
  const key = [humanId, p.name, p.upload] as const;
  const mine = 'human_id = ?1 AND name = ?2 AND upload = ?3';
  const before = await env.DB.prepare(
    `SELECT (SELECT state FROM human_takes WHERE human_id = h.id AND shot = ?2) AS take,
       (SELECT COALESCE(SUM(p.size), 0) FROM human_files f JOIN human_parts p ON p.file_id = f.id WHERE f.human_id = h.id AND f.name NOT LIKE 'retrato/%') AS stored
     FROM humans h WHERE h.id = ?1`,
  ).bind(humanId, p.shot).first<{ take: string | null; stored: number }>();
  if (!before) throw new ApiError(404, 'no_encontrado', 'Ese rostro ya no existe. Recargue la lista.');
  if (before.take === 'pedida') throw new ApiError(409, 'toma_en_camino', 'Higgsfield todavía está filmando esa toma. Espere a que termine.');
  if (before.stored + bytes.byteLength > FACE.storedBytes) throw new ApiError(413, 'muy_grande', 'Este rostro ya ocupa todo el espacio que puede. Borre alguno que no use, o empiece uno nuevo.');

  const body = bytes.toBase64();
  const open = 'human_id = ?4 AND name = ?5 AND upload = ?6 AND size IS NULL';
  const result = await env.DB.batch([
    // Un intento anterior que quedó a medias no se mezcla con este.
    env.DB.prepare(`DELETE FROM human_files WHERE ${mine} AND size IS NULL AND (parts <> ?4 OR touched_at < ?5)`).bind(...key, p.of, now - LIFE.uploadMs),
    // Si se perdió la respuesta de la última parte, la consola la repite cuando el archivo ya está completo.
    // Anotarla de nuevo la dejaría suelta, y la siguiente subida se daría por completa con ese final. Se
    // reconoce por su tamaño y sus dos puntas: mandar dos veces el megabyte entero cuesta procesador.
    env.DB.prepare(
      `INSERT INTO human_files (human_id, name, upload, type, parts, touched_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE ?7 = 1 OR EXISTS (SELECT 1 FROM human_files WHERE ${mine} AND size IS NULL) OR NOT EXISTS (
         SELECT 1 FROM human_files f JOIN human_parts p ON p.file_id = f.id AND p.n = ?7
         WHERE f.human_id = ?1 AND f.name = ?2 AND f.upload = ?3 AND f.parts = ?5 AND f.touched_at > ?8 AND p.size = ?9
           AND substr(p.body, 1, 64) = ?10 AND substr(p.body, -64) = ?11)
       ON CONFLICT (human_id, name, upload) WHERE size IS NULL DO UPDATE SET touched_at = excluded.touched_at`,
    ).bind(...key, typeOf(p.name), p.of, now, p.n, now - LIFE.uploadMs, bytes.byteLength, body.slice(0, 64), body.slice(-64)),
    addPart(env, body, bytes.byteLength, open, p.n, ...key),
    env.DB.prepare(
      `UPDATE human_files SET size = (SELECT SUM(size) FROM human_parts WHERE file_id = human_files.id)
       WHERE ${mine} AND size IS NULL AND parts = (SELECT COUNT(*) FROM human_parts WHERE file_id = human_files.id)`,
    ).bind(...key),
    // Reemplaza al que estaba subido sin publicar. El publicado no se toca.
    env.DB.prepare(
      `DELETE FROM human_files WHERE human_id = ?1 AND name = ?2 AND size IS NOT NULL AND version IS NULL
         AND id < (SELECT MAX(id) FROM human_files WHERE human_id = ?1 AND name = ?2 AND size IS NOT NULL)`,
    ).bind(humanId, p.name),
    ...(p.shot ? [env.DB.prepare(
      `INSERT INTO human_takes (human_id, shot, state, at) SELECT ?1, ?4, 'lista', ?5 WHERE EXISTS (SELECT 1 FROM human_files WHERE ${mine} AND size IS NOT NULL AND touched_at = ?5)
       ON CONFLICT (human_id, shot) DO UPDATE SET state = 'lista', at = excluded.at, problem = NULL WHERE human_takes.state <> 'pedida'`,
    ).bind(...key, p.shot, now)] : []),
  ]);
  return result[3]!.meta.changes === 1;
}

/* ───────── lo que guarda el servidor ───────── */

export interface Stored { id: number; size: number; parts: number }

/** Guarda en trozos de 1 MB, sin tener el archivo entero en memoria. Queda abierto hasta que `filming.ts` le pone número. */
export async function storePortrait(env: Env, humanId: string, type: string, url: string | null, chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<Stored> {
  const id = await env.DB.prepare("INSERT INTO human_files (human_id, name, upload, type, parts, touched_at, url) VALUES (?1, 'retrato', ?2, ?3, 0, ?4, ?5) RETURNING id")
    .bind(humanId, crypto.randomUUID(), type, Date.now(), url).first<number>('id');
  const buffer = new Uint8Array(SIZE.part);
  let used = 0, parts = 0, size = 0;
  const flush = async (): Promise<void> => {
    if (used === 0) return;
    await addPart(env, buffer.subarray(0, used).toBase64(), used, 'id = ?4', ++parts, id).run();
    size += used;
    used = 0;
  };
  for await (let chunk of chunks) {
    while (chunk.byteLength > 0) {
      const piece = chunk.subarray(0, buffer.byteLength - used);
      buffer.set(piece, used);
      used += piece.byteLength;
      chunk = chunk.subarray(piece.byteLength);
      if (used === buffer.byteLength) await flush();
    }
  }
  await flush();
  return { id: id!, size, parts };
}

/* ───────── leer ───────── */

export interface FileRow { id: number; type: string; size: number; parts: number; version: number | null }

/** De a una parte, según las va pidiendo quien descarga. */
export function readFile(env: Env, f: Pick<FileRow, 'id' | 'size' | 'parts'>): ReadableStream<Uint8Array> {
  async function* parts(): AsyncGenerator<Uint8Array> {
    for (let n = 1; n <= f.parts; n++) {
      const body = await env.DB.prepare('SELECT body FROM human_parts WHERE file_id = ?1 AND n = ?2').bind(f.id, n).first<string>('body');
      if (body === null) throw new Error('falta una parte');
      yield Uint8Array.fromBase64(body);
    }
  }
  return sized(parts(), f.size);
}

/** Con el tamaño por delante, quien descarga distingue un archivo completo de uno cortado. */
export function sized(chunks: AsyncGenerator<Uint8Array>, size: number | null): ReadableStream<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      const { done, value } = await chunks.next();
      if (done) c.close();
      else c.enqueue(value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
  return size === null ? stream : stream.pipeThrough(new FixedLengthStream(size));
}
