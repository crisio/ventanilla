import { isPhotoId, isStillId, MODELS, photoOf, PORTRAIT_CENTS, portraitInput, stillCents, stillInput, STILLS, type HumanProject, type StillId } from '@ventanilla/core';
import { pepperOf } from './auth.ts';
import { FACE, LIFE, SIZE } from './config.ts';
import { hmac, sameSecret } from './crypto.ts';
import { BAD_KEY, download, findKey, order, progress, stillThere, UNKNOWN, type HiggsfieldKey, type Refusal } from './higgsfield.ts';
import { ApiError, bad, line, notFound } from './http.ts';
import { sendFile, sniff, storePortrait, type FileRow } from './human-files.ts';
import { conflict, load, PORTRAITS, show, type Loaded, type AnyPhoto, type PhotoRow } from './humans.ts';

/** Los retratos y las fotos de un rostro: pedirlos a Higgsfield y guardar los que sirven. Aquí es donde se gasta. */

const DAY = 24 * 60 * 60_000;
/** La base ya revisada. Los tótems también la bajan con este nombre. */
const BASE_IMAGE = 'retrato.webp';

/* ───────── de qué sale cada una ───────── */

/** Del retrato sale la base, y de la base todas las demás. Con una ya pedida o guardada, cambiarlos las dejaría disparejas. */
const IN_USE = `EXISTS (SELECT 1 FROM human_photos WHERE human_id = ?1 AND photo NOT IN ('base', '${PORTRAITS}') AND state <> 'fallo')`;
const inUse = (photos: PhotoRow[]): boolean => photos.some((p) => isPhotoId(p.photo) && p.state !== 'fallo');
/** Con esto no se cambia de retrato. */
const LOCKED = `(${IN_USE} OR EXISTS (SELECT 1 FROM human_photos WHERE human_id = ?1 AND photo = 'base' AND state = 'pedida'))`;
const isLocked = (photos: PhotoRow[]): boolean => inUse(photos) || photos.some((p) => p.photo === 'base' && p.state === 'pedida');

const hasPhotos = (): ApiError => conflict('ya_hay_fotos', 'Ya hay fotos hechas a partir de este retrato. Para cambiarlo, empiece un rostro nuevo.');
const noBase = (): ApiError => conflict('sin_base', 'La base todavía no está lista, y todas las fotos salen de ella.');
const onTheWay = (): ApiError => conflict('ya_pedida', 'Eso ya está pedido o cambió. Recargue la página para ver cómo va.');
const whyLocked = (photos: PhotoRow[]): ApiError => (inUse(photos) ? hasPhotos() : onTheWay());

const atOf = (photos: PhotoRow[], id: AnyPhoto): number | undefined => photos.find((p) => p.photo === id)?.at;
/** El `at` de la base, si está lista. */
const baseAt = (photos: PhotoRow[]): number | null => photos.find((p) => p.photo === 'base' && p.state === 'lista')?.at ?? null;

/** Antes de contestar pregunta por lo que Higgsfield todavía debe. */
export async function project(env: Env, id: string): Promise<HumanProject> {
  await followUp(env, id);
  return show(env, id);
}

/* ───────── pedir a Higgsfield ───────── */

async function higgsfieldKey(env: Env): Promise<HiggsfieldKey> {
  const { key, status } = await findKey(env);
  if (!key) throw conflict('sin_llave', status.unreadable ? 'La llave de Higgsfield ya no abre. Escríbala otra vez en Administrar, Llaves.' : 'Primero guarde la llave de Higgsfield en Administrar, Llaves.');
  return key;
}

const tooManyPortraits = (n: number): ApiError => conflict('muchos_retratos', `Este rostro ya tiene ${n} retratos. Escoja uno, o empiece un rostro nuevo.`);

/** `seen`: el `at` de los retratos que tenía a la vista quien los pide. */
export async function orderPortraits(env: Env, by: string, id: string, cents: unknown, seen: unknown): Promise<HumanProject> {
  const now = await load(env, id);
  if (isLocked(now.photos)) throw whyLocked(now.photos);
  if (now.human.portraits + MODELS.portrait.batch > FACE.portraits) throw tooManyPortraits(now.human.portraits);
  const last = now.photos.find((p) => p.photo === PORTRAITS);
  if (last?.state === 'pedida' || last?.at !== seen) throw onTheWay();
  await place(env, by, now, [{ photo: PORTRAITS, cents: PORTRAIT_CENTS }], cents, async () => ({ path: MODELS.portrait.path, input: () => portraitInput(now.persona) }));
  return show(env, id);
}

/**
 * `seen`: el `at` de cada una, según la pantalla de quien las pide. Si no es el de ahora, no se pide nada: esa persona
 * no ha visto que ya está hecha, o que falló sin saberse si se cobró.
 */
export async function orderPhotos(env: Env, by: string, id: string, raw: unknown, cents: unknown, seen: unknown, here: string): Promise<HumanProject> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > STILLS.length || !raw.every(isStillId)) throw bad('Escoja qué fotos pedir.');
  const wanted = [...new Set(raw)];
  if (wanted.includes('base') && wanted.length > 1) throw bad('La base se pide sola: las demás fotos salen de ella.');
  const now = await load(env, id);
  const { chosen } = now.human;
  if (wanted[0] === 'base') {
    if (chosen === null) throw conflict('sin_retrato', 'Primero escoja un retrato: de él sale la base.');
  } else if (baseAt(now.photos) === null) throw noBase();
  const mine = now.photos.filter((p) => wanted.includes(p.photo as StillId));
  if (mine.some((p) => p.state === 'pedida' || p.state === 'hecha')) throw onTheWay();
  const saw = (seen ?? {}) as Partial<Record<AnyPhoto, unknown>>;
  // Repetir una que ya sirve se pide aparte y a propósito.
  const done = mine.find((p) => p.state === 'lista');
  if (done && (wanted.length > 1 || done.at !== saw[done.photo])) throw conflict('ya_lista', `“${isPhotoId(done.photo) ? photoOf(done.photo).title : 'La base'}” ya está lista, así que no se pidió nada. Véala antes de repetirla.`);
  // Al final: a una pantalla sin recargar hay que decirle que la base ya está, no que empiece otro rostro.
  if (wanted[0] === 'base' && inUse(now.photos)) throw hasPhotos();
  if (wanted.some((photo) => atOf(now.photos, photo) !== saw[photo])) throw onTheWay();

  // El estimado se redondea una vez, al final. Cada foto lleva su parte para que sumen lo que la persona vio.
  const orders = wanted.map((photo, i) => ({ photo, cents: stillCents(i + 1) - stillCents(i) }));
  await place(env, by, now, orders, cents, async () => {
    const from = wanted[0] === 'base'
      ? await reachable(env, here, `${id}/retratos/${chosen}`, (await portraitRow(env, id, chosen!))?.url)
      : await reachable(env, here, `${id}/base`, now.photos.find((p) => p.photo === 'base')?.url);
    return { path: MODELS.edit.path, input: (photo) => stillInput(now.persona, photo as StillId, from) };
  });
  return show(env, id);
}

interface Order { photo: AnyPhoto; cents: number }
type Recipe = { path: string; input: (photo: AnyPhoto) => object };

/**
 * Anota el pedido y suma lo que cuesta antes de llamar a Higgsfield, todo en una transacción. Si otra
 * persona pidió lo mismo un instante antes, o cambió de dónde sale, aquí ya no se anota y no se vuelve a
 * pedir: cada una tiene que seguir como se leyó en `now`.
 */
async function place(env: Env, by: string, now: Loaded, orders: Order[], seen: unknown, prepare: () => Promise<Recipe>): Promise<void> {
  const total = orders.reduce((n, o) => n + o.cents, 0);
  if (seen !== total) throw conflict('cambio_el_estimado', `El estimado cambió: ahora son $${(total / 100).toFixed(2)}. Recargue la página y confirme de nuevo.`);
  const key = await higgsfieldKey(env);
  const recipe = await prepare();

  const { id, chosen } = now.human;
  const orderId = crypto.randomUUID();
  const at = Date.now();
  const day = Math.floor(at / DAY);
  const results = await env.DB.batch([
    ...orders.map((o) => env.DB.prepare(
      `INSERT INTO human_photos (human_id, photo, state, at, order_id, cents, checked_at)
       SELECT id, ?2, 'pedida', ?3, ?4, ?5, ?3 FROM humans
       WHERE id = ?1 AND chosen IS ?6 AND (SELECT at FROM human_photos WHERE human_id = ?1 AND photo = 'base' AND state = 'lista') IS ?10 AND (?2 <> 'base' OR NOT ${IN_USE})
         AND spent_cents + ?7 <= ${FACE.centsEach} AND COALESCE((SELECT cents FROM human_spend WHERE day = ?8), 0) + ?7 <= ${FACE.centsDay}
       ON CONFLICT (human_id, photo) DO UPDATE SET state = 'pedida', at = excluded.at, order_id = excluded.order_id, cents = excluded.cents, checked_at = excluded.checked_at,
         problem = NULL, request_id = NULL, url = NULL
       WHERE human_photos.state IN ('fallo', 'lista') AND human_photos.at = ?9`,
    ).bind(id, o.photo, at, orderId, o.cents, chosen, total, day, atOf(now.photos, o.photo) ?? null, baseAt(now.photos))),
    env.DB.prepare('UPDATE humans SET spent_cents = spent_cents + (SELECT COALESCE(SUM(cents), 0) FROM human_photos WHERE human_id = ?1 AND order_id = ?2) WHERE id = ?1').bind(id, orderId),
    env.DB.prepare('INSERT INTO human_spend (day, cents) SELECT ?3, COALESCE(SUM(cents), 0) FROM human_photos WHERE human_id = ?1 AND order_id = ?2 ON CONFLICT (day) DO UPDATE SET cents = cents + excluded.cents').bind(id, orderId, day),
    env.DB.prepare(
      `INSERT INTO audit (at, actor, action, subject, detail)
       SELECT ?3, ?4, 'rostro.pedir', human_id, SUM(cents) || ' centavos: ' || group_concat(photo, ', ') FROM human_photos WHERE human_id = ?1 AND order_id = ?2 GROUP BY human_id`,
    ).bind(id, orderId, at, by),
  ]);
  const mine = orders.filter((_, i) => results[i]!.meta.changes === 1);
  if (mine.length === 0) throw await whyNot(env, id, total, day);

  let stopped: Refusal | null = null;
  await inTurns(mine, async ({ photo }) => {
    const answer = stopped ? { ...stopped, problem: stopped.free ? stopped.problem : 'Higgsfield no contestó a la anterior, así que esta no se pidió. Pídala otra vez.', free: true } : await order(key, recipe.path, recipe.input(photo), `${orderId}-${photo}`);
    if ('requestId' in answer) {
      // Vuelve a `pedida` aunque alguien la haya dado por perdida mientras Higgsfield contestaba.
      await insist(() => env.DB.prepare("UPDATE human_photos SET request_id = ?4, state = 'pedida', problem = NULL WHERE human_id = ?1 AND photo = ?2 AND order_id = ?3").bind(id, photo, orderId, answer.requestId).run());
    } else {
      if (answer.stop) stopped ??= answer;
      await insist(() => fail(env, id, { photo, order_id: orderId }, answer));
    }
  });
}

/** Sin el número del pedido se pierde una foto pagada. Solo para lo que da igual anotar dos veces. */
async function insist(write: () => Promise<unknown>): Promise<void> {
  for (const wait of [200, 1000]) {
    try {
      return void (await write());
    } catch {
      await new Promise((ok) => setTimeout(ok, wait));
    }
  }
  await write();
}

async function whyNot(env: Env, id: string, total: number, day: number): Promise<ApiError> {
  const { human } = await load(env, id);
  const today = (await env.DB.prepare('SELECT cents FROM human_spend WHERE day = ?1').bind(day).first<number>('cents')) ?? 0;
  if (human.spent_cents + total > FACE.centsEach) return new ApiError(429, 'tope_del_rostro', `Este rostro llegaría a más de $${FACE.centsEach / 100} en pedidos, que es el tope. Empiece uno nuevo.`);
  if (today + total > FACE.centsDay) return new ApiError(429, 'tope_del_dia', `Hoy ya se pidieron $${(today / 100).toFixed(2)} a Higgsfield y el tope diario es $${FACE.centsDay / 100}. Siga mañana.`);
  return onTheWay();
}

/**
 * De a cuatro: Higgsfield limita los pedidos por minuto y Cloudflare las conexiones a la vez. Si la base de datos
 * no deja anotar una, siguen las demás: esa queda pedida y sin número, y `followUp` avisa que hay que revisarla.
 */
async function inTurns<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) {
      await work(item).catch((e: unknown) => console.error('rostro: sin anotar', e instanceof Error ? e.message : ''));
    }
  }));
}

/** Un pedido abierto. `?1` a `?3` en `OPEN`. */
interface OpenOrder { photo: AnyPhoto; order_id: string }
const OPEN = "human_id = ?1 AND photo = ?2 AND order_id = ?3 AND state = 'pedida'";

/**
 * Si había una guardada se sigue usando, con el `problem` de aviso; si no, queda en `fallo`. El `at` siempre cambia: así
 * una pantalla que no se ha enterado no la paga otra vez. `?1` y `?2` son el rostro y la foto; `?4`, el porqué; `?5`, la hora.
 */
const FAILED = `state = CASE WHEN EXISTS (SELECT 1 FROM human_files WHERE human_id = ?1 AND name = ?2 || '.json') THEN 'lista' ELSE 'fallo' END,
  problem = ?4, at = MAX(?5, at + 1), url = NULL`;

/** La cuenta se devuelve en la misma transacción y solo si el pedido sigue abierto: dos a la vez no devuelven dos. */
async function fail(env: Env, id: string, o: OpenOrder, r: Refusal): Promise<void> {
  const key = [id, o.photo, o.order_id] as const;
  await env.DB.batch([
    ...(r.free ? [
      env.DB.prepare(`UPDATE humans SET spent_cents = spent_cents - COALESCE((SELECT cents FROM human_photos WHERE ${OPEN}), 0) WHERE id = ?1`).bind(...key),
      env.DB.prepare(`UPDATE human_spend SET cents = cents - (SELECT cents FROM human_photos WHERE ${OPEN}) WHERE day = (SELECT at / ${DAY} FROM human_photos WHERE ${OPEN})`).bind(...key),
    ] : []),
    env.DB.prepare(`UPDATE human_photos SET ${FAILED} WHERE ${OPEN}`).bind(...key, r.problem, Date.now()),
  ]);
}

/* ───────── cómo van ───────── */

interface Pending extends OpenOrder { request_id: string | null; at: number }

async function followUp(env: Env, id: string): Promise<void> {
  const now = Date.now();
  // Marcarlas al leerlas evita que dos consolas abiertas pregunten a la vez por lo mismo.
  const { results } = await env.DB.prepare(
    `UPDATE human_photos SET checked_at = ?2 WHERE human_id = ?1 AND state = 'pedida' AND checked_at <= ?2 - ${LIFE.followUpMs} RETURNING photo, order_id, request_id, at`,
  ).bind(id, now).all<Pending>();
  if (results.length === 0) return;
  const { key } = await findKey(env);
  const note = (o: Pending, problem: string | null) => env.DB.prepare(`UPDATE human_photos SET problem = ?4 WHERE ${OPEN} AND problem IS NOT ?4`).bind(id, o.photo, o.order_id, problem).run();

  await inTurns(results, async (o) => {
    if (!o.request_id) {
      // El servidor se detuvo sin anotar la respuesta. Mientras tanto puede ser otra consola que la está pidiendo.
      if (o.at < now - 6 * LIFE.orderMs) await fail(env, id, o, UNKNOWN);
      return;
    }
    const p = key ? await progress(key, o.request_id) : 'llave';
    if (p === 'llave') await note(o, BAD_KEY);
    else if (p === 'sigue' || p === 'silencio') {
      // Que no conteste no dice nada de la foto: puede estar hecha y pagada.
      if (o.at >= now - (p === 'sigue' ? LIFE.lostMs : LIFE.silentMs)) await note(o, null);
      else await fail(env, id, o, { problem: `Higgsfield lleva más de ${p === 'sigue' ? 'una hora sin terminarla' : 'un día sin decir cómo va'}. Revise en su cuenta de Higgsfield antes de pedirla otra vez.`, free: false });
    } else if ('problem' in p) await fail(env, id, o, p);
    else if (o.photo === PORTRAITS) await fetchPortraits(env, id, o, p.urls);
    else await env.DB.prepare(`UPDATE human_photos SET state = 'hecha', url = ?4, at = ?5, problem = NULL WHERE ${OPEN}`).bind(id, o.photo, o.order_id, p.urls[0], now).run();
  });
}

/* ───────── retratos ───────── */

/** Se guardan apenas están listos: no se sabe cuánto dura la dirección que da Higgsfield. */
async function fetchPortraits(env: Env, id: string, o: OpenOrder, urls: string[]): Promise<void> {
  const key = [id, o.photo, o.order_id] as const;
  // Bajarlos toma más que la pausa entre preguntas: mientras tanto, que nadie más los pida.
  await env.DB.prepare(`UPDATE human_photos SET checked_at = ?4 WHERE ${OPEN}`).bind(...key, Date.now() + LIFE.downloadMs).run();
  try {
    const tried = await Promise.allSettled(urls.slice(0, MODELS.portrait.batch).map(async (url) => {
      const { type, bytes } = await download(url);
      return storePortrait(env, id, type, bytes, url);
    }));
    // Con uno alcanza para escoger. Si no llegó ninguno, se atiende la primera falla.
    const stored = tried.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : []));
    if (stored.length === 0) throw (tried[0] as PromiseRejectedResult).reason;
    await env.DB.batch([
      ...stored.flatMap((file) => numbered(env, file, `EXISTS (SELECT 1 FROM human_photos WHERE ${OPEN})`, key)),
      env.DB.prepare(`UPDATE human_photos SET state = 'lista', at = ?4, problem = NULL WHERE ${OPEN}`).bind(...key, Date.now()),
    ]);
  } catch (e) {
    // Si solo falló la red, la próxima vez se intenta de nuevo.
    if (e instanceof ApiError && e.status !== 503) await fail(env, id, o, { problem: e.message, free: false });
    else console.error('rostro: retratos sin bajar', e instanceof Error ? e.name : '');
  }
}

/** Le pone el número que sigue, si `when` todavía se cumple. `?1` es siempre el rostro. */
const numbered = (env: Env, file: number, when: string, key: readonly unknown[]): D1PreparedStatement[] => [
  env.DB.prepare(`UPDATE humans SET portraits = portraits + 1 WHERE id = ?1 AND ${when}`).bind(...key),
  env.DB.prepare(`UPDATE human_files SET name = 'retrato/' || (SELECT portraits FROM humans WHERE id = ?1) WHERE id = ?${key.length + 1} AND ${when}`).bind(...key, file),
];

/** Escoge el retrato `n`; `null`, el último. La base que había salió de otro: se va, con lo que no se haya publicado. */
function choose(env: Env, id: string, n: number | null): D1PreparedStatement[] {
  const change = `id = ?1 AND COALESCE(?2, portraits) BETWEEN 1 AND portraits AND chosen IS NOT COALESCE(?2, portraits) AND NOT ${LOCKED}`;
  return [
    `DELETE FROM human_files WHERE human_id = ?1 AND name IN ('${BASE_IMAGE}', 'base.json') AND version IS NULL AND EXISTS (SELECT 1 FROM humans WHERE ${change})`,
    `DELETE FROM human_photos WHERE human_id = ?1 AND photo = 'base' AND EXISTS (SELECT 1 FROM humans WHERE ${change})`,
    `UPDATE humans SET chosen = COALESCE(?2, portraits) WHERE ${change}`,
  ].map((sql) => env.DB.prepare(sql).bind(id, n));
}

export async function choosePortrait(env: Env, id: string, n: unknown): Promise<HumanProject> {
  if (typeof n !== 'number' || !Number.isInteger(n)) throw bad('Diga cuál retrato escoge.');
  const changed = (await env.DB.batch(choose(env, id, n))).at(-1)!.meta.changes === 1;
  const { human, photos } = await load(env, id);
  if (n < 1 || n > human.portraits) throw notFound('Ese retrato no existe.');
  if (!changed && human.chosen !== n) throw whyLocked(photos);
  return show(env, id);
}

export async function ownPortrait(env: Env, id: string, req: Request): Promise<HumanProject> {
  const { human, photos } = await load(env, id);
  if (isLocked(photos)) throw whyLocked(photos);
  if (human.portraits >= FACE.portraits) throw tooManyPortraits(human.portraits);
  const bytes = new Uint8Array(await req.arrayBuffer());
  const type = sniff(bytes);
  if (!type?.startsWith('image/')) throw new ApiError(415, 'formato_no_valido', 'El retrato debe ser una imagen PNG, JPEG o WebP.');
  const file = await storePortrait(env, id, type, bytes, null);
  const results = await env.DB.batch([...numbered(env, file, `NOT ${LOCKED}`, [id]), ...choose(env, id, null)]);
  if (results.at(-1)!.meta.changes !== 1) throw onTheWay();
  return show(env, id);
}

const portraitRow = (env: Env, id: string, n: number): Promise<(FileRow & { url: string | null }) | null> =>
  env.DB.prepare('SELECT id, type, size, parts, url FROM human_files WHERE human_id = ?1 AND name = ?2').bind(id, `retrato/${n}`).first<FileRow & { url: string | null }>();

export async function portraitImage(env: Env, id: string, n: number): Promise<Response> {
  const f = await portraitRow(env, id, n);
  if (!f) throw notFound('Ese retrato no existe.');
  // Un número nunca cambia de imagen.
  return sendFile(env, f, { 'cache-control': 'private, max-age=86400' });
}

export async function baseImage(env: Env, id: string): Promise<Response> {
  const f = await env.DB.prepare('SELECT id, type, size, parts FROM human_files WHERE human_id = ?1 AND name = ?2 ORDER BY id DESC').bind(id, BASE_IMAGE).first<FileRow>();
  if (!f) throw notFound('Ese rostro todavía no tiene base.');
  return sendFile(env, f);
}

/* ───────── lo que ve Higgsfield ───────── */

/**
 * Tiene que poder abrir la imagen de la que parte. Si todavía está donde la entregó, sirve esa dirección; si no,
 * una de este servidor (`path`) que solo abre esa imagen, por un día.
 */
async function reachable(env: Env, here: string, path: string, url: string | null | undefined): Promise<string> {
  if (url && (await stillThere(url))) return url;
  if (!here.startsWith('https://')) throw conflict('sin_direccion', 'Higgsfield no puede ver la imagen en este servidor, porque no está publicado en internet.');
  const until = Date.now() + LIFE.linkMs;
  return `${here}/api/humanos/${path}?hasta=${until}&firma=${await sign(env, path, until)}`;
}
const sign = (env: Env, path: string, until: number): Promise<string> => hmac(pepperOf(env), `imagen:${path}:${until}`);

export async function isSigned(env: Env, path: string, until: string | undefined, signature: string | undefined): Promise<boolean> {
  const t = Number(until);
  return !!signature && t > Date.now() && (await sameSecret(signature, await sign(env, path, t)));
}

/* ───────── revisarlas y guardarlas ───────── */

/** La imagen pasa por aquí sin guardarse: el navegador del supervisor no puede leerla directo de Higgsfield. */
export async function rawPhoto(env: Env, id: string, photo: unknown): Promise<Response> {
  const url = isStillId(photo) ? await env.DB.prepare('SELECT url FROM human_photos WHERE human_id = ?1 AND photo = ?2').bind(id, photo).first<string>('url') : null;
  if (!url) throw notFound('Esa foto todavía no está hecha.');
  const { type, bytes } = await download(url).catch(async (e: unknown) => {
    // Ya no hay de dónde traerla: que se pueda pedir otra vez.
    if (e instanceof ApiError && e.status !== 503) await env.DB.prepare(`UPDATE human_photos SET ${FAILED} WHERE human_id = ?1 AND photo = ?2 AND state = 'hecha' AND url = ?3`).bind(id, photo, url, e.message, Date.now()).run();
    throw e;
  });
  return new Response(bytes, { headers: { 'content-type': type } });
}

/**
 * El navegador la revisó y no sirve: se movió la cabeza, no cerró los ojos. Higgsfield igual la cobró. `at` es el de
 * la que revisó: si otra consola ya la guardó, o ya es otra foto, no se toca.
 */
export async function rejectPhoto(env: Env, id: string, photo: unknown, problem: unknown, at: unknown): Promise<HumanProject> {
  if (!isStillId(photo)) throw notFound('Esa foto no existe.');
  const text = line(problem, 'qué le pasa a la foto', 300);
  const seen = typeof at === 'number' ? at : null;
  const r = await env.DB.prepare(`UPDATE human_photos SET ${FAILED} WHERE human_id = ?1 AND photo = ?2 AND state = 'hecha' AND at = ?3`).bind(id, photo, seen, text, Date.now()).run();
  if (r.meta.changes !== 1) {
    await load(env, id);
    throw conflict('sin_foto', 'Esa foto ya cambió. Recargue la página para ver cómo va.');
  }
  return show(env, id);
}

/**
 * Guarda una foto ya revisada con sus datos, o solo los datos si no trae `image`. Todo o nada, y solo si sigue como la
 * vio la consola: `at` es el de esa foto, y `from`, de dónde salió: el retrato escogido para la base, y el `at` de la
 * base para las demás. `own`: la trajo una persona, así que no es la que está en la dirección de Higgsfield.
 */
export async function savePhoto(env: Env, id: string, photo: unknown, form: FormData): Promise<HumanProject> {
  if (!isStillId(photo)) throw notFound('Esa foto no existe.');
  const isBase = photo === 'base';
  const read = async (field: string, name: string, type: string) => ({ name, type, bytes: new Uint8Array(await new Response(form.get(field)).arrayBuffer()) });
  const data = await read('data', `${photo}.json`, 'application/json');
  const image = form.has('image') ? await read('image', isBase ? BASE_IMAGE : `${photo}.webp`, 'image/webp') : null;
  const files = image ? [image, data] : [data];
  if (files.some((f) => sniff(f.bytes) !== f.type)) throw new ApiError(415, 'formato_no_valido', 'La foto debe ser una imagen WebP con sus datos.');
  if (files.some((f) => f.bytes.byteLength > SIZE.part)) throw new ApiError(413, 'muy_grande', 'Cada foto puede pesar hasta 1 MB.');
  const number = (name: string): number | null => (/^\d{1,15}$/.test(String(form.get(name))) ? Number(form.get(name)) : null);
  const [at, from] = [number('at'), number('from')];

  const mine = 'FROM human_photos WHERE human_id = ?1 AND photo = ?2';
  const same = image ? `(SELECT at ${mine}) IS ?3 AND NOT EXISTS (SELECT 1 ${mine} AND state = 'pedida')` : `EXISTS (SELECT 1 ${mine} AND state = 'lista' AND at = ?3)`;
  const origin = isBase ? `chosen IS ?4 AND NOT ${LOCKED}` : "(SELECT at FROM human_photos WHERE human_id = ?1 AND photo = 'base' AND state = 'lista') = ?4";
  // Con este número se sabe si la primera se anotó: si no, las que siguen no hacen nada.
  const token = crypto.randomUUID();
  const saved = 'EXISTS (SELECT 1 FROM human_photos WHERE human_id = ?1 AND order_id = ?2)';
  const [done] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO human_photos (human_id, photo, state, at, order_id) SELECT id, ?2, 'lista', ?5, ?6 FROM humans
       WHERE id = ?1 AND ${same} AND ${origin} AND (SELECT COALESCE(SUM(size), 0) FROM human_files WHERE human_id = ?1 AND name NOT LIKE 'retrato/%') + ?7 <= ${FACE.storedBytes}
       ON CONFLICT (human_id, photo) DO UPDATE SET state = 'lista', at = MAX(excluded.at, human_photos.at + 1), order_id = excluded.order_id, problem = NULL, url = CASE WHEN ?8 THEN NULL ELSE human_photos.url END`,
    ).bind(id, photo, at, from, Date.now(), token, files.reduce((n, f) => n + f.bytes.byteLength, 0), form.has('own') ? 1 : 0),
    ...files.flatMap(({ name, type, bytes }) => [
      // Reemplaza al que estaba sin publicar. El publicado no se toca.
      env.DB.prepare(`DELETE FROM human_files WHERE human_id = ?1 AND name = ?3 AND version IS NULL AND ${saved}`).bind(id, token, name),
      env.DB.prepare(`INSERT INTO human_files (human_id, name, type, size, parts, at) SELECT ?1, ?3, ?4, ?5, 1, ?6 WHERE ${saved}`).bind(id, token, name, type, bytes.byteLength, Date.now()),
      env.DB.prepare(`INSERT INTO human_parts (file_id, n, body) SELECT id, 1, ?4 FROM human_files WHERE human_id = ?1 AND name = ?3 AND version IS NULL AND ${saved}`).bind(id, token, name, bytes.toBase64()),
    ]),
  ]);
  if (done!.meta.changes === 1) return show(env, id);

  const { human, photos } = await load(env, id);
  const now = photos.find((p) => p.photo === photo);
  if (now?.state === 'pedida') throw conflict('foto_en_camino', 'Higgsfield todavía está haciendo esa foto. Espere a que termine.');
  // La respuesta se perdió y la consola lo mandó otra vez: ya está guardado.
  const there = env.DB.prepare('SELECT 1 AS n FROM human_files f JOIN human_parts p ON p.file_id = f.id WHERE f.human_id = ?1 AND f.name = ?2 AND p.body = ?3').bind(id, data.name, data.bytes.toBase64());
  if (now?.state === 'lista' && (await there.first())) return show(env, id);
  if (isBase && inUse(photos)) throw hasPhotos();
  if (!isBase && baseAt(photos) === null) throw noBase();
  if ((now?.at ?? null) !== at || (isBase ? human.chosen : baseAt(photos)) !== from || (!image && now?.state !== 'lista')) throw conflict('cambio_la_foto', 'Alguien más cambió esta foto mientras tanto. Véala antes de seguir.');
  throw new ApiError(413, 'muy_grande', 'Este rostro ya ocupa todo el espacio que puede. Borre alguno que no use, o empiece uno nuevo.');
}
