import { FILMING, filmingCents, isShotId, portraitInput, SHOTS, shotInput, shotOf, type HumanProject, type ShotId } from '@ventanilla/core';
import { pepperOf } from './auth.ts';
import { FACE, LIFE, SIZE } from './config.ts';
import { hmac, sameSecret } from './crypto.ts';
import { BAD_KEY, findFilmKey, openResult, order, PORTRAIT_CENTS, progress, stillThere, UNKNOWN, type FilmKey, type Refusal } from './higgsfield.ts';
import { ApiError, bad, line, notFound, within } from './http.ts';
import { readFile, sized, sniff, storePortrait, type FileRow, type Stored } from './human-files.ts';
import { conflict, load, PORTRAITS, show, type HumanRow, type Take, type TakeRow } from './humans.ts';

/** Filmar un rostro: los retratos y las tomas que se piden a Higgsfield. Aquí es donde se gasta. */

const DAY = 24 * 60 * 60_000;
/** Todas las tomas salen del mismo retrato: con una ya pedida o guardada, cambiarlo las dejaría disparejas. */
const FILMING_NOW = `EXISTS (SELECT 1 FROM human_takes WHERE human_id = ?1 AND shot <> '${PORTRAITS}' AND state <> 'fallo')`;
const isFilming = (takes: TakeRow[]): boolean => takes.some((t) => t.shot !== PORTRAITS && t.state !== 'fallo');
const alreadyFilming = (): ApiError => conflict('ya_se_filma', 'Ya hay tomas hechas con este retrato. Para usar otro, empiece un rostro nuevo.');

/** Antes de contestar pregunta por lo que Higgsfield todavía debe. */
export async function project(env: Env, id: string): Promise<HumanProject> {
  await followUp(env, id);
  return show(env, id);
}

/* ───────── pedir a Higgsfield ───────── */

async function filmKey(env: Env): Promise<FilmKey> {
  const { key, status } = await findFilmKey(env);
  if (!key) throw conflict('sin_llave', status.unreadable ? 'La llave de Higgsfield ya no abre. Escríbala otra vez en Administrar, Llaves.' : 'Primero guarde la llave de Higgsfield en Administrar, Llaves.');
  return key;
}

export async function orderPortraits(env: Env, by: string, id: string, cents: unknown): Promise<HumanProject> {
  const { human, persona, takes } = await load(env, id);
  if (isFilming(takes)) throw alreadyFilming();
  if (human.portraits + FILMING.portrait.batch > FACE.portraits) throw conflict('muchos_retratos', `Este rostro ya tiene ${human.portraits} retratos. Escoja uno, o empiece un rostro nuevo.`);
  if (takes.some((t) => t.shot === PORTRAITS && t.state === 'pedida')) throw onTheWay();
  await place(env, by, human, [{ take: PORTRAITS, cents: PORTRAIT_CENTS }], cents, takes.find((t) => t.shot === PORTRAITS)?.at ?? null, async () => ({ path: FILMING.portrait.path, input: () => portraitInput(persona) }));
  return show(env, id);
}

/** `again`: el `at` de la toma lista que la persona está viendo y quiere repetir. */
export async function orderShots(env: Env, by: string, id: string, raw: unknown, cents: unknown, again: unknown, here: string): Promise<HumanProject> {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SHOTS.length || !raw.every(isShotId)) throw bad('Escoja qué tomas filmar.');
  const shots = [...new Set(raw)];
  const { human, persona, takes } = await load(env, id);
  const { chosen } = human;
  if (chosen === null) throw conflict('sin_retrato', 'Primero escoja un retrato: todas las tomas empiezan y terminan en él.');
  const now = takes.filter((t) => shots.includes(t.shot as ShotId));
  if (now.some((t) => t.state === 'pedida' || t.state === 'filmada')) throw onTheWay();
  // Una pantalla sin recargar la muestra pendiente, o muestra una anterior: repetirla se pide aparte y a propósito.
  const done = now.find((t) => t.state === 'lista');
  if (done && (shots.length > 1 || done.at !== again)) throw conflict('ya_lista', `“${shotOf(done.shot as ShotId).title}” ya está lista. Véala antes de pedirla otra vez.`);

  // El estimado se redondea una vez, al final. Cada toma lleva su parte para que sumen lo que la persona vio.
  const orders = shots.map((s, i) => ({ take: s, cents: filmingCents(shots.slice(0, i + 1)) - filmingCents(shots.slice(0, i)) }));
  await place(env, by, human, orders, cents, done?.at ?? null, async () => {
    const portrait = await portraitUrl(env, id, chosen, here);
    return { path: FILMING.video.path, input: (s) => shotInput(persona, s as ShotId, portrait) };
  });
  return show(env, id);
}

const onTheWay = (): ApiError => conflict('ya_pedida', 'Eso ya está pedido. Recargue la página para ver cómo va.');

interface Placed { take: Take; cents: number }
type Recipe = { path: string; input: (take: Take) => object };

/**
 * Anota el pedido y suma lo que cuesta antes de llamar a Higgsfield, todo en una transacción. Si otra
 * persona pidió lo mismo un instante antes, aquí ya no se anota y no se vuelve a pedir. Una que ya está
 * lista solo se repite si es la de `again`.
 */
async function place(env: Env, by: string, human: HumanRow, orders: Placed[], seen: unknown, again: number | null, prepare: () => Promise<Recipe>): Promise<void> {
  const total = orders.reduce((n, o) => n + o.cents, 0);
  if (seen !== total) throw conflict('cambio_el_estimado', `El estimado cambió: ahora son $${(total / 100).toFixed(2)}. Recargue la página y confirme de nuevo.`);
  const key = await filmKey(env);
  const recipe = await prepare();

  const { id } = human;
  const orderId = crypto.randomUUID();
  const now = Date.now();
  const day = Math.floor(now / DAY);
  const results = await env.DB.batch([
    ...orders.map((o) => env.DB.prepare(
      `INSERT INTO human_takes (human_id, shot, state, at, order_id, cents, checked_at)
       SELECT id, ?2, 'pedida', ?3, ?4, ?5, ?3 FROM humans
       WHERE id = ?1 AND chosen IS ?6 AND spent_cents + ?7 <= ${FACE.centsEach} AND COALESCE((SELECT cents FROM human_spend WHERE day = ?8), 0) + ?7 <= ${FACE.centsDay}
       ON CONFLICT (human_id, shot) DO UPDATE SET state = 'pedida', at = excluded.at, order_id = excluded.order_id, cents = excluded.cents, checked_at = excluded.checked_at,
         problem = NULL, request_id = NULL, url = NULL
       WHERE human_takes.state = 'fallo' OR (human_takes.state = 'lista' AND human_takes.at = ?9)`,
    ).bind(id, o.take, now, orderId, o.cents, human.chosen, total, day, again)),
    env.DB.prepare('UPDATE humans SET spent_cents = spent_cents + (SELECT COALESCE(SUM(cents), 0) FROM human_takes WHERE human_id = ?1 AND order_id = ?2) WHERE id = ?1').bind(id, orderId),
    env.DB.prepare('INSERT INTO human_spend (day, cents) SELECT ?3, COALESCE(SUM(cents), 0) FROM human_takes WHERE human_id = ?1 AND order_id = ?2 ON CONFLICT (day) DO UPDATE SET cents = cents + excluded.cents').bind(id, orderId, day),
    env.DB.prepare(
      `INSERT INTO audit (at, actor, action, subject, detail)
       SELECT ?3, ?4, 'rostro.pedir', human_id, SUM(cents) || ' centavos: ' || group_concat(shot, ', ') FROM human_takes WHERE human_id = ?1 AND order_id = ?2 GROUP BY human_id`,
    ).bind(id, orderId, now, by),
  ]);
  const mine = orders.filter((_, i) => results[i]!.meta.changes === 1);
  if (mine.length === 0) throw await whyNot(env, id, total, day);

  let stopped: Refusal | null = null;
  await inTurns(mine, async ({ take }) => {
    const answer = stopped ? { ...stopped, problem: stopped.free ? stopped.problem : 'Higgsfield no contestó a la anterior, así que esta no se pidió. Pídala otra vez.', free: true } : await order(key, recipe.path, recipe.input(take), `${orderId}-${take}`);
    if ('requestId' in answer) {
      // Vuelve a `pedida` aunque alguien la haya dado por perdida mientras Higgsfield contestaba.
      await insist(() => env.DB.prepare("UPDATE human_takes SET request_id = ?4, state = 'pedida', problem = NULL WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3").bind(id, take, orderId, answer.requestId).run());
    } else {
      if (answer.stop) stopped ??= answer;
      await insist(() => failTake(env, id, { shot: take, order_id: orderId }, answer));
    }
  });
}

/** Sin el número del pedido se pierde una toma pagada. Solo para lo que da igual anotar dos veces. */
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
 * De a cuatro: Higgsfield limita los pedidos por minuto y Cloudflare las conexiones a la vez. Si la base no
 * deja anotar una, siguen las demás: esa queda pedida y sin número, y `followUp` avisa que hay que revisarla.
 */
async function inTurns<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) {
      await work(item).catch((e: unknown) => console.error('rostro: sin anotar', e instanceof Error ? e.message : ''));
    }
  }));
}

interface Ordered { shot: Take; order_id: string }

/** La cuenta se devuelve en la misma transacción y solo si el pedido sigue abierto: dos a la vez no devuelven dos. */
async function failTake(env: Env, id: string, t: Ordered, r: Refusal): Promise<void> {
  const open = "human_id = ?1 AND shot = ?2 AND order_id = ?3 AND state = 'pedida'";
  const key = [id, t.shot, t.order_id] as const;
  await env.DB.batch([
    ...(r.free ? [
      env.DB.prepare(`UPDATE humans SET spent_cents = spent_cents - COALESCE((SELECT cents FROM human_takes WHERE ${open}), 0) WHERE id = ?1`).bind(...key),
      env.DB.prepare(`UPDATE human_spend SET cents = cents - (SELECT cents FROM human_takes WHERE ${open}) WHERE day = (SELECT at / ${DAY} FROM human_takes WHERE ${open})`).bind(...key),
    ] : []),
    env.DB.prepare(`UPDATE human_takes SET state = 'fallo', problem = ?4, at = ?5 WHERE ${open}`).bind(...key, r.problem, Date.now()),
  ]);
}

/* ───────── cómo van ───────── */

interface Pending extends Ordered { request_id: string | null; at: number }

async function followUp(env: Env, id: string): Promise<void> {
  const now = Date.now();
  // Marcarlas al leerlas evita que dos consolas abiertas pregunten a la vez por lo mismo.
  const { results } = await env.DB.prepare(
    `UPDATE human_takes SET checked_at = ?2 WHERE human_id = ?1 AND state = 'pedida' AND checked_at <= ?2 - ${LIFE.followUpMs} RETURNING shot, order_id, request_id, at`,
  ).bind(id, now).all<Pending>();
  if (results.length === 0) return;
  const { key } = await findFilmKey(env);
  const note = (t: Pending, problem: string | null) =>
    env.DB.prepare("UPDATE human_takes SET problem = ?4 WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3 AND state = 'pedida' AND problem IS NOT ?4").bind(id, t.shot, t.order_id, problem).run();

  await inTurns(results, async (t) => {
    if (!t.request_id) {
      // El servidor se detuvo sin anotar la respuesta. Mientras tanto puede ser otra consola que la está pidiendo.
      if (t.at < now - 6 * LIFE.orderMs) await failTake(env, id, t, UNKNOWN);
      return;
    }
    const p = key ? await progress(key, t.request_id, t.shot === PORTRAITS ? 'image' : 'video') : 'llave';
    if (p === 'llave') await note(t, BAD_KEY);
    else if (p === 'sigue') {
      if (t.at < now - LIFE.takeMs) await failTake(env, id, t, { problem: 'Higgsfield lleva más de un día sin terminarla. Revise en su cuenta de Higgsfield antes de pedirla otra vez.', free: false });
      else await note(t, null);
    } else if ('problem' in p) await failTake(env, id, t, p);
    else if (t.shot === PORTRAITS) await fetchPortraits(env, id, t, p.urls);
    else await env.DB.prepare("UPDATE human_takes SET state = 'filmada', url = ?4, at = ?5, problem = NULL WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3 AND state = 'pedida'").bind(id, t.shot, t.order_id, p.urls[0], now).run();
  });
}

/* ───────── retratos ───────── */

/** Se guardan apenas están listos: no se sabe cuánto dura la dirección que da Higgsfield. */
async function fetchPortraits(env: Env, id: string, t: Ordered, urls: string[]): Promise<void> {
  // Bajarlos toma más que la pausa entre preguntas: mientras tanto, que nadie más los pida.
  await env.DB.prepare('UPDATE human_takes SET checked_at = ?4 WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3').bind(id, t.shot, t.order_id, Date.now() + LIFE.portraitsMs).run();
  try {
    const tried = await within(Promise.allSettled(urls.slice(0, FILMING.portrait.batch).map(async (url) => {
      const r = await openResult(url, 'image', SIZE.portrait);
      return storePortrait(env, id, r.type, url, r.chunks);
    })), LIFE.portraitsMs);
    // Con uno alcanza para escoger. Si no llegó ninguno, se atiende la primera falla.
    const stored = tried.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : []));
    if (stored.length === 0) throw (tried[0] as PromiseRejectedResult).reason;
    const open = "EXISTS (SELECT 1 FROM human_takes WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3 AND state = 'pedida')";
    const key = [id, t.shot, t.order_id] as const;
    await env.DB.batch([
      ...numbered(env, stored, id, open, key),
      env.DB.prepare("UPDATE human_takes SET state = 'lista', at = ?4, problem = NULL WHERE human_id = ?1 AND shot = ?2 AND order_id = ?3 AND state = 'pedida'").bind(...key, Date.now()),
    ]);
  } catch (e) {
    // Si solo falló la red, la próxima vez se intenta de nuevo.
    if (e instanceof ApiError && e.status !== 503) await failTake(env, id, t, { problem: e.message, free: false });
    else console.error('rostro: retratos sin bajar', e instanceof Error ? e.name : '');
  }
}

/** Les pone el número que sigue y los da por completos, si `when` todavía se cumple. `?1` es siempre el rostro. */
const numbered = (env: Env, files: Stored[], id: string, when: string, key: readonly unknown[] = [id]): D1PreparedStatement[] => files.flatMap((f) => [
  env.DB.prepare(`UPDATE humans SET portraits = portraits + 1 WHERE id = ?1 AND ${when}`).bind(...key),
  env.DB.prepare(`UPDATE human_files SET name = 'retrato/' || (SELECT portraits FROM humans WHERE id = ?1), size = ?${key.length + 2}, parts = ?${key.length + 3} WHERE id = ?${key.length + 1} AND ${when}`).bind(...key, f.id, f.size, f.parts),
]);

export async function choosePortrait(env: Env, id: string, n: unknown): Promise<HumanProject> {
  if (typeof n !== 'number' || !Number.isInteger(n)) throw bad('Diga cuál retrato escoge.');
  const r = await env.DB.prepare(`UPDATE humans SET chosen = ?2 WHERE id = ?1 AND ?2 BETWEEN 1 AND portraits AND NOT ${FILMING_NOW}`).bind(id, n).run();
  if (r.meta.changes === 1) return show(env, id);
  const { human } = await load(env, id);
  throw n < 1 || n > human.portraits ? notFound('Ese retrato no existe.') : alreadyFilming();
}

export async function ownPortrait(env: Env, id: string, req: Request): Promise<HumanProject> {
  const { human, takes } = await load(env, id);
  if (isFilming(takes)) throw alreadyFilming();
  if (human.portraits >= FACE.portraits) throw conflict('muchos_retratos', `Este rostro ya tiene ${human.portraits} retratos. Escoja uno, o empiece un rostro nuevo.`);
  const bytes = new Uint8Array(await req.arrayBuffer());
  const type = sniff(bytes);
  if (!type?.startsWith('image/')) throw new ApiError(415, 'formato_no_valido', 'El retrato debe ser una imagen PNG, JPEG o WebP.');
  const stored = await storePortrait(env, id, type, null, [bytes]);
  const results = await env.DB.batch([
    ...numbered(env, [stored], id, `NOT ${FILMING_NOW}`),
    env.DB.prepare(`UPDATE humans SET chosen = portraits WHERE id = ?1 AND NOT ${FILMING_NOW}`).bind(id),
  ]);
  if (results[2]!.meta.changes !== 1) throw alreadyFilming();
  return show(env, id);
}

const portraitRow = (env: Env, id: string, n: number): Promise<(FileRow & { url: string | null }) | null> =>
  env.DB.prepare('SELECT id, type, size, parts, version, url FROM human_files WHERE human_id = ?1 AND name = ?2 AND size IS NOT NULL').bind(id, `retrato/${n}`).first<FileRow & { url: string | null }>();

export async function portraitImage(env: Env, id: string, n: number): Promise<Response> {
  const f = await portraitRow(env, id, n);
  if (!f) throw notFound('Ese retrato no existe.');
  // Un número nunca cambia de imagen.
  return new Response(readFile(env, f), { headers: { 'content-type': f.type, 'content-length': String(f.size), 'cache-control': 'private, max-age=86400' } });
}

/**
 * Higgsfield tiene que poder ver el retrato para filmar a partir de él. Si todavía está donde lo entregó, sirve
 * esa dirección; si no, una de este servidor que solo abre ese retrato, por un día.
 */
async function portraitUrl(env: Env, id: string, n: number, here: string): Promise<string> {
  const f = await portraitRow(env, id, n);
  if (!f) throw notFound('Ese retrato no existe.');
  if (f.url && (await stillThere(f.url))) return f.url;
  if (!here.startsWith('https://')) throw conflict('sin_direccion', 'Higgsfield no puede ver el retrato en este servidor, porque no está publicado en internet.');
  const until = Date.now() + LIFE.portraitLinkMs;
  return `${here}/api/humanos/${id}/retratos/${n}?hasta=${until}&firma=${await portraitSignature(env, id, n, until)}`;
}
const portraitSignature = (env: Env, id: string, n: number, until: number): Promise<string> => hmac(pepperOf(env), `retrato:${id}:${n}:${until}`);

export async function isSigned(env: Env, id: string, n: number, until: string | undefined, signature: string): Promise<boolean> {
  const t = Number(until);
  return t > Date.now() && (await sameSecret(signature, await portraitSignature(env, id, n, t)));
}

/* ───────── tomas ───────── */

/** El video pasa por aquí sin guardarse: el navegador del supervisor no puede leerlo directo de Higgsfield. */
export async function rawTake(env: Env, id: string, shot: unknown): Promise<Response> {
  const url = isShotId(shot) ? await env.DB.prepare('SELECT url FROM human_takes WHERE human_id = ?1 AND shot = ?2').bind(id, shot).first<string>('url') : null;
  if (!url) throw notFound('Esa toma todavía no está filmada.');
  const r = await openResult(url, 'video', SIZE.take).catch(async (e: unknown) => {
    // Ya no hay de dónde traerla: que se pueda pedir otra vez.
    if (e instanceof ApiError && e.status !== 503) await env.DB.prepare("UPDATE human_takes SET state = 'fallo', problem = ?3, at = ?4 WHERE human_id = ?1 AND shot = ?2 AND state = 'filmada' AND url = ?5").bind(id, shot, e.message, Date.now(), url).run();
    throw e;
  });
  return new Response(sized(r.chunks, r.size), { headers: { 'content-type': r.type, ...(r.size === null ? {} : { 'content-length': String(r.size) }) } });
}

/**
 * El navegador la revisó y no sirve: se movió la cabeza, abrió la boca. Higgsfield igual la cobró. `at` es el de
 * la que revisó: si otra consola ya la guardó, o ya es otra toma, no se toca.
 */
export async function rejectTake(env: Env, id: string, shot: unknown, problem: unknown, at: unknown): Promise<HumanProject> {
  if (!isShotId(shot)) throw notFound('Esa toma no existe.');
  const text = line(problem, 'qué le pasa a la toma', 300);
  const seen = typeof at === 'number' ? at : null;
  const r = await env.DB.prepare("UPDATE human_takes SET state = 'fallo', problem = ?3, at = ?4 WHERE human_id = ?1 AND shot = ?2 AND state = 'filmada' AND at = ?5").bind(id, shot, text, Date.now(), seen).run();
  if (r.meta.changes !== 1) {
    await load(env, id);
    throw conflict('sin_toma', 'Esa toma ya cambió. Recargue la página para ver cómo va.');
  }
  return show(env, id);
}
