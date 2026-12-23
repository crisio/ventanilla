import { isPackFileName, packFiles, readPack, readPersona, type HumanProject, type HumanSummary, type Persona, type StillId, type TakeState, type TakeStatus } from '@ventanilla/core';
import { FACE } from './config.ts';
import { ApiError, bad, notFound } from './http.ts';
import { sendFile, type FileRow } from './human-files.ts';

/** Los rostros realistas: qué hay de cada uno, cuál se usa y lo que bajan los tótems. Las imágenes se piden en `photos.ts`. */

const DAY = 24 * 60 * 60_000;
/** Los retratos se siguen igual que una foto. */
export const PORTRAITS = 'retratos';
export type AnyPhoto = StillId | typeof PORTRAITS;

export interface HumanRow { id: string; persona: string; created_at: number; portraits: number; chosen: number | null; spent_cents: number; ready: number; version: number; active: number }
export interface PhotoRow { photo: AnyPhoto; state: TakeState; at: number; problem: string | null; url: string | null }
export interface Loaded { human: HumanRow; persona: Persona; photos: PhotoRow[] }

const HUMAN = 'id, persona, created_at, portraits, chosen, spent_cents, pack IS NOT NULL AS ready, version, active';
const gone = (): ApiError => notFound('Ese rostro ya no existe. Recargue la lista.');
export const conflict = (code: string, message: string): ApiError => new ApiError(409, code, message);

/** Se anota en el mismo lote que el cambio y con la misma condición: ni un cambio sin dueño, ni al revés. */
const NOTE = 'INSERT INTO audit (at, actor, action, subject, detail)';

/* ───────── ver ───────── */

const summary = (h: HumanRow): HumanSummary =>
  ({ id: h.id, name: (JSON.parse(h.persona) as Persona).name, createdAt: h.created_at, ready: h.ready === 1, active: h.active === 1 });

export async function listHumans(env: Env): Promise<HumanSummary[]> {
  const { results } = await env.DB.prepare(`SELECT ${HUMAN} FROM humans ORDER BY created_at DESC`).all<HumanRow>();
  return results.map(summary);
}

export async function load(env: Env, id: string): Promise<Loaded> {
  const [h, p] = await env.DB.batch<unknown>([
    env.DB.prepare(`SELECT ${HUMAN} FROM humans WHERE id = ?1`).bind(id),
    env.DB.prepare('SELECT photo, state, at, problem, url FROM human_photos WHERE human_id = ?1').bind(id),
  ]);
  const human = h?.results[0] as HumanRow | undefined;
  if (!human) throw gone();
  return { human, persona: JSON.parse(human.persona) as Persona, photos: (p?.results ?? []) as PhotoRow[] };
}

export async function show(env: Env, id: string): Promise<HumanProject> {
  const { human, persona, photos } = await load(env, id);
  const status = (p: PhotoRow): TakeStatus => ({ state: p.state, at: p.at, ...(p.problem ? { problem: p.problem } : {}) });
  const portraits = photos.find((p) => p.photo === PORTRAITS);
  return {
    ...summary(human), persona, spentCents: human.spent_cents,
    portraits: { ...(portraits ? status(portraits) : { state: human.portraits > 0 ? 'lista' : 'nada' }), count: human.portraits, chosen: human.chosen },
    photos: Object.fromEntries(photos.filter((p) => p !== portraits).map((p) => [p.photo, status(p)])),
  };
}

/* ───────── crear y borrar ───────── */

const FIELDS: Record<keyof Persona, string> = { name: 'el nombre', gender: 'si es mujer u hombre', age: 'la edad (de 22 a 70)', look: 'cómo se ve', clothes: 'la ropa', wall: 'el fondo' };

export async function createHuman(env: Env, by: string, raw: unknown): Promise<HumanProject> {
  const { persona, wrong } = readPersona(raw);
  if (wrong.length > 0) throw bad(`Revise estos datos, que faltan o son muy largos: ${wrong.map((k) => FIELDS[k]).join(', ')}.`);
  const id = crypto.randomUUID();
  const now = Date.now();
  const [made] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO humans (id, persona, created_at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM humans) < ${FACE.max}`).bind(id, JSON.stringify(persona), now),
    env.DB.prepare(`${NOTE} SELECT ?2, ?3, 'rostro.crear', id, ?4 FROM humans WHERE id = ?1`).bind(id, now, by, persona.name),
  ]);
  if (made!.meta.changes !== 1) throw conflict('muchos_rostros', `Ya hay ${FACE.max} rostros. Borre uno que no use.`);
  return show(env, id);
}

export async function removeHuman(env: Env, by: string, id: string): Promise<void> {
  const [, erased] = await env.DB.batch([
    env.DB.prepare(`${NOTE} SELECT ?2, ?3, 'rostro.borrar', id, NULL FROM humans WHERE id = ?1 AND active = 0`).bind(id, Date.now(), by),
    env.DB.prepare('DELETE FROM humans WHERE id = ?1 AND active = 0').bind(id),
  ]);
  if (erased!.meta.changes > 0) return;
  await load(env, id);
  throw conflict('en_uso', 'Es el rostro que se ve hoy en los tótems. Ponga otro antes de borrarlo.');
}

/* ───────── publicar y usar ───────── */

/** `seen`: el `at` de cada foto lista que tenía la consola al armarlo. Si una cambió, el rostro saldría con los puntos de otra imagen. */
export async function publish(env: Env, by: string, id: string, raw: unknown, seen: unknown): Promise<HumanProject> {
  const pack = readPack(raw);
  const saw = seen && typeof seen === 'object' ? (seen as Record<string, unknown>) : {};
  if (!pack || pack.id !== id || !['base', ...Object.keys(pack.photos)].every((p) => Number.isInteger(saw[p]))) throw bad('El rostro no quedó bien armado. Recargue la página y pruebe de nuevo.');
  const { human } = await load(env, id);
  const names = packFiles(pack);
  const { results: files } = await env.DB.prepare(
    'SELECT MAX(id) AS id, name, size FROM human_files WHERE human_id = ?1 AND name IN (SELECT value FROM json_each(?2)) GROUP BY name',
  ).bind(id, JSON.stringify(names)).all<{ id: number; name: string; size: number }>();
  const missing = names.filter((n) => !files.some((f) => f.name === n));
  if (missing.length > 0) throw conflict('faltan_archivos', `Falta subir: ${missing.join(', ')}.`);
  if (files.reduce((n, f) => n + f.size, 0) > FACE.packBytes) throw new ApiError(413, 'muy_grande', `El rostro completo puede pesar hasta ${FACE.packBytes / 1024 / 1024} MB.`);

  const ids = JSON.stringify(files.map((f) => f.id));
  // `?2` es la versión que se leyó: si otra persona publicó mientras tanto, ninguna de estas hace nada.
  const ready = `FROM human_photos WHERE human_id = ?1 AND photo <> '${PORTRAITS}' AND state = 'lista'`;
  const same = `EXISTS (SELECT 1 FROM humans WHERE id = ?1 AND version = ?2) AND (SELECT COUNT(*) FROM human_files WHERE id IN (SELECT value FROM json_each(?3))) = ${files.length}
    AND (SELECT COUNT(*) ${ready}) = (SELECT COUNT(*) FROM json_each(?4))
    AND NOT EXISTS (SELECT 1 ${ready} AND at IS NOT (SELECT value FROM json_each(?4) WHERE key = photo))`;
  const old = 'human_id = ?1 AND version IS NOT NULL AND id NOT IN (SELECT value FROM json_each(?3))';
  const key = [id, human.version, ids, JSON.stringify(saw)] as const;
  const results = await env.DB.batch([
    // De lo publicado antes se borra lo que tiene reemplazo. Una foto que solo se quitó vuelve a quedar sin
    // publicar: costó dinero y pueden querer ponerla otra vez.
    env.DB.prepare(`DELETE FROM human_files WHERE ${old} AND name IN (SELECT name FROM human_files WHERE human_id = ?1 AND version IS NULL) AND ${same}`).bind(...key),
    env.DB.prepare(`UPDATE human_files SET version = NULL WHERE ${old} AND ${same}`).bind(...key),
    env.DB.prepare(`UPDATE human_files SET version = ?2 + 1 WHERE version IS NULL AND id IN (SELECT value FROM json_each(?3)) AND ${same}`).bind(...key),
    env.DB.prepare(`${NOTE} SELECT ?5, ?6, 'rostro.publicar', id, 'versión ' || (version + 1) FROM humans WHERE id = ?1 AND ${same}`).bind(...key, Date.now(), by),
    env.DB.prepare(`UPDATE humans SET pack = ?5, version = version + 1 WHERE id = ?1 AND ${same}`).bind(...key, JSON.stringify(pack)),
  ]);
  if (results[4]!.meta.changes !== 1) {
    if ((await load(env, id)).human.version !== human.version) throw conflict('otra_publicacion', 'Alguien más cambió este rostro mientras lo publicaba. Recargue la página y pruebe de nuevo.');
    throw conflict('cambio_una_foto', 'Una foto cambió mientras conversaba. Véala en el paso Fotos y vuelva a conversar antes de usarlo.');
  }
  return show(env, id);
}

/** `null`: la Lucía en 3D de siempre. */
export async function useHuman(env: Env, by: string, id: string | null): Promise<HumanSummary[]> {
  const now = Date.now();
  if (id === null) {
    await env.DB.batch([
      env.DB.prepare(`${NOTE} VALUES (?1, ?2, 'rostro.usar', NULL, '3D')`).bind(now, by),
      env.DB.prepare('UPDATE humans SET active = 0 WHERE active = 1'),
    ]);
    return listHumans(env);
  }
  const [, changed] = await env.DB.batch([
    env.DB.prepare(`${NOTE} SELECT ?2, ?3, 'rostro.usar', id, NULL FROM humans WHERE id = ?1 AND pack IS NOT NULL`).bind(id, now, by),
    env.DB.prepare('UPDATE humans SET active = (id = ?1) WHERE (active = 1 OR id = ?1) AND EXISTS (SELECT 1 FROM humans WHERE id = ?1 AND pack IS NOT NULL)').bind(id),
  ]);
  if (changed!.meta.changes === 0) {
    await load(env, id);
    throw conflict('sin_publicar', 'Ese rostro todavía no está publicado.');
  }
  return listHumans(env);
}

/* ───────── lo que bajan los tótems ───────── */

const has = (known: string | undefined, tag: string): boolean => (known ?? '').includes(tag);
const unchanged = (etag: string, cache: string): Response => new Response(null, { status: 304, headers: { etag, 'cache-control': cache } });

/** El paquete pesa unos 75 KB y el tótem pregunta a cada rato: si no cambió, se contesta sin mandarlo. */
export async function activePack(env: Env, known: string | undefined): Promise<Response> {
  const row = await env.DB.prepare("SELECT id, version, CASE WHEN instr(?1, '\"' || id || '.' || version || '\"') = 0 THEN pack END AS pack FROM humans WHERE active = 1")
    .bind(known ?? '').first<{ id: string; version: number; pack: string | null }>();
  const etag = row ? `"${row.id}.${row.version}"` : '"3d"';
  const cache = 'private, no-cache';
  if (row ? row.pack === null : has(known, etag)) return unchanged(etag, cache);
  // Va tal como se guardó: ya se revisó al publicarlo.
  return new Response(`{"version":${row?.version ?? 0},"pack":${row?.pack ?? 'null'}}`, { headers: { 'content-type': 'application/json', etag, 'cache-control': cache } });
}

/**
 * Un tótem solo recibe lo publicado del rostro en uso. La versión va en la dirección, así puede guardarse para
 * siempre; si ya no es la que se está usando se dice, en lugar de mandar otro archivo con ese nombre.
 */
export async function packFile(env: Env, id: string, name: string, v: string | undefined, supervisor: boolean, known: string | undefined): Promise<Response> {
  const none = (): ApiError => notFound('Ese archivo no existe.');
  if (!isPackFileName(name)) throw none();
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.type, f.size, f.parts, f.version, h.version AS current, h.active FROM human_files f JOIN humans h ON h.id = f.human_id
     WHERE f.human_id = ?1 AND f.name = ?2 ORDER BY f.id DESC`,
  ).bind(id, name).all<FileRow & { version: number | null; current: number; active: number }>();
  const live = results.find((f) => f.version !== null);
  // La consola le agrega otras cosas a la dirección de lo que aún no publica: eso no es una versión.
  const wanted = v === undefined ? null : /^\d{1,9}$/.test(v) ? Number(v) : NaN;
  const exact = live && wanted !== null && live.version! <= wanted && wanted <= live.current ? live : null;
  const file = exact ?? (supervisor ? results[0] : wanted === null ? live : undefined);
  if (!supervisor && live?.active !== 1) throw none();
  if (!file) throw live ? conflict('cambio_el_rostro', 'El rostro cambió. Vuelva a pedir el que está en uso.') : none();

  const etag = `"${file.id}"`;
  const cache = exact ? 'private, max-age=31536000, immutable' : 'private, no-cache';
  if (has(known, etag)) return unchanged(etag, cache);
  return sendFile(env, file, { etag, 'cache-control': cache });
}

/* ───────── limpieza diaria ───────── */

export const cleanHumans = (env: Env, now: number): D1PreparedStatement[] => [
  // Retratos que no terminaron de guardarse.
  env.DB.prepare("DELETE FROM human_files WHERE name = 'retrato' AND at < ?1").bind(now - DAY),
  // Lo que ya se guardó no necesita la dirección de Higgsfield.
  env.DB.prepare("UPDATE human_photos SET url = NULL WHERE state <> 'hecha' AND url IS NOT NULL AND at < ?1").bind(now - 30 * DAY),
  env.DB.prepare('DELETE FROM human_spend WHERE day < ?1').bind(Math.floor(now / DAY) - 90),
];
