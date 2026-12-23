import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACE_POINTS, MODELS, PHOTO_LIST, PHOTOS, PORTRAIT_CENTS, stillCents, type HumanPack, type HumanProject, type HumanSummary, type PhotoId, type StillId } from '@ventanilla/core';
import { cleanUp } from '../src/admin.ts';
import type { Login } from '../src/auth.ts';
import { FACE } from '../src/config.ts';
import type { HiggsfieldStatus } from '../src/higgsfield.ts';
import worker from '../src/index.ts';
import { audits, freshMinute, installSupervisor, newKiosk, newOperator, request, type Call, type PairedKiosk } from './kit.ts';

/** Higgsfield de mentira. Nada de esto sale a la red ni gasta. */
const API = 'https://api.higgsfield.ai/';
const CDN = 'https://cdn.higgsfield.prueba/';
const KEY = { id: 'llave-de-prueba-0042', secret: 'secreto-de-higgsfield-que-nadie-debe-ver-0123456789' };
type Answer = () => Response | Promise<Response>;
const hf = {
  orders: [] as { path: string; body: Record<string, unknown>; once: string | null }[],
  asked: [] as string[],
  /** Lo que contesta al siguiente pedido. Sin nada, lo recibe. */
  next: [] as Answer[],
  status: new Map<string, unknown>(),
  files: new Map<string, Answer>(),
  door: (() => new Response('{"detail":"no"}', { status: 404 })) as Answer,
  /** Lo que contesta cuando se le pregunta por un pedido y no puede decir cómo va. */
  silent: null as Answer | null,
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const text = (t: string): Uint8Array => new TextEncoder().encode(t);
const WEBP = text('RIFF1234WEBPVP8 de mentira');
const DATA = text('{"file":"a.webp"}');
const file = (bytes: Uint8Array, type: string): Answer => () => new Response(bytes, { headers: { 'content-type': type, 'content-length': String(bytes.byteLength) } });
/** Una imagen grande que no se parece a sí misma: si se cruzan dos partes, se nota. */
const long = (size: number, seed: number, start = WEBP): Uint8Array => {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i += 4) { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; b[i] = seed >>> 24; b[i + 1] = seed >>> 16; b[i + 2] = seed >>> 8; }
  b.set(start);
  return b;
};

let boss: Login;
let agent: Login;
let k: PairedKiosk;
const open: Env = { ...env, RL_ACCESO: { limit: async () => ({ success: true }) } as unknown as RateLimit };

async function raw(path: string, o: Call = {}, e: Env = open): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(request(path, { token: boss.token, ...o }), e, ctx);
  const bytes = new Uint8Array(await r.arrayBuffer());
  await waitOnExecutionContext(ctx);
  return { status: r.status, headers: r.headers, bytes };
}
async function call<T = HumanProject>(path: string, o: Call = {}, e: Env = open): Promise<{ status: number; data: T; error?: { code: string; message: string } }> {
  const r = await raw(path, o, e);
  const data = JSON.parse(new TextDecoder().decode(r.bytes)) as T & { error?: { code: string; message: string } };
  return { status: r.status, data, ...(data.error ? { error: data.error } : {}) };
}
const post = <T = HumanProject>(path: string, body: unknown = {}, o: Call = {}) => call<T>(path, { body, ...o });
/** Vuelve a preguntar, como si hubieran pasado unos segundos. */
async function look(id: string): Promise<HumanProject> {
  await env.DB.prepare('UPDATE human_photos SET checked_at = 0').run();
  return (await call(`/api/humanos/${id}`)).data;
}
const lastRequest = (n = 1): string => `pedido-${hf.orders.length - n + 1}`;

async function newHuman(name = 'Lucía'): Promise<string> {
  const r = await post('/api/humanos', { persona: { name } });
  expect(r.status).toBe(201);
  return r.data.id;
}
/** Un rostro con su retrato escogido, sin haber pedido nada. */
async function chosen(name?: string): Promise<string> {
  const id = await newHuman(name);
  expect((await own(id)).data.portraits).toEqual({ state: 'lista', count: 1, chosen: 1 });
  return id;
}
/** Y además con su base revisada: ya se le pueden pedir fotos. */
async function ready(name?: string): Promise<string> {
  const id = await chosen(name);
  await save(id, 'base');
  return id;
}
const own = (id: string) => call(`/api/humanos/${id}/retrato/propio`, { raw: PNG });
/** El `at` de cada foto y el retrato escogido, sin preguntarle nada a Higgsfield. */
async function now(id: string): Promise<{ chosen: number | null; at: Partial<Record<StillId, number>>; listas: string[] }> {
  const { results } = await env.DB.prepare('SELECT photo, state, at FROM human_photos WHERE human_id = ?1').bind(id).all<{ photo: StillId; state: string; at: number }>();
  const chosen = await env.DB.prepare('SELECT chosen FROM humans WHERE id = ?1').bind(id).first<number>('chosen');
  return { chosen, at: Object.fromEntries(results.map((p) => [p.photo, p.at])), listas: results.filter((p) => p.state === 'lista').map((p) => p.photo) };
}
/** Una pantalla al día. Repetir una que ya está lista se dice aparte, con su `at`. */
async function order(id: string, photos: StillId[], again?: number, e?: Env) {
  const { at, listas } = await now(id);
  for (const p of listas) delete at[p as StillId];
  return call(`/api/humanos/${id}/fotos`, { body: { photos, cents: stillCents(photos.length), seen: { ...at, ...(again === undefined ? {} : { [photos[0]!]: again }) } } }, e);
}
/** Otra tanda de retratos, con la pantalla al día. */
const portraits = async (id: string) => post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS, seen: (await now(id)).at['retratos' as StillId] });
/** Lo que manda la consola cuando revisó una foto y no sirve. */
const reject = (id: string, photo: StillId, at: unknown, problem: unknown = 'Movió la cabeza.') => post(`/api/humanos/${id}/fotos/${photo}/fallo`, { problem, at });
/** Lo que manda cuando sí sirve: la imagen, sus datos y lo que vio. Con `null`, ese campo no va. */
type Sent = Partial<Record<'image' | 'data' | 'own' | 'at' | 'from', Uint8Array | string | number | null | undefined>>;
async function put(id: string, photo: string, sent: Sent = {}, e?: Env) {
  const { at, chosen } = await now(id);
  const f = new FormData();
  for (const [k, v] of Object.entries({ image: WEBP, data: DATA, at: at[photo as StillId], from: photo === 'base' ? chosen : at.base, ...sent })) {
    if (v !== null && v !== undefined) f.append(k, v instanceof Uint8Array ? new Blob([v]) : String(v));
  }
  return call(`/api/humanos/${id}/fotos/${photo}`, { raw: f }, e);
}
async function save(id: string, photo: StillId, image = WEBP): Promise<HumanProject> {
  const r = await put(id, photo, { image });
  expect([r.status, r.data.photos?.[photo]?.state]).toEqual([200, 'lista']);
  return r.data;
}
const saved = async (id: string, name: string) => (await raw(`/api/humanos/${id}/archivos/${name}`)).bytes;
/** Higgsfield terminó el último pedido con esta imagen. */
function deliver(name: string, bytes: Uint8Array = PNG, request = lastRequest()): string {
  const url = `${CDN}${name}.png`;
  hf.files.set(url, file(bytes, 'image/png'));
  hf.status.set(request, { status: 'completed', images: [{ url }] });
  return url;
}
/** La base falla `times` veces con las consultas que digan eso. */
const flaky = (words: string, times: number): Env => ({ ...open, DB: new Proxy(env.DB, { get(db, name) {
  if (name === 'prepare') return (sql: string) => { if (sql.includes(words) && times-- > 0) throw new Error('D1_ERROR'); return db.prepare(sql); };
  return (Reflect.get(db, name) as (...a: unknown[]) => unknown).bind(db);
} }) });
const points = (n: number): number[] => Array.from({ length: FACE_POINTS * n }, (_, i) => i / 2);
const ESSENTIAL = PHOTO_LIST.filter((p) => p.essential).map((p) => p.id);
const packOf = (id: string, extra: PhotoId[] = []): HumanPack => ({
  v: 2, id, name: 'Lucía', width: 720, height: 1280, poster: 'retrato.webp', eyes: [360, 460], face: [250, 330, 220, 300], points: points(3), crop: [150, 200, 420, 560],
  photos: Object.fromEntries([...ESSENTIAL, ...extra].map((p) => [p, { file: `${p}.webp`, points: points(2) }])),
});
/** Con la pantalla al día, salvo que se diga qué vio. */
async function publish(id: string, pack: unknown = packOf(id), seen?: unknown) {
  const { at, listas } = await now(id);
  return post(`/api/humanos/${id}/publicar`, { pack, seen: seen ?? Object.fromEntries(listas.filter((p) => p !== 'retratos').map((p) => [p, at[p as StillId]])) });
}
async function published(name?: string): Promise<string> {
  const id = await newHuman(name);
  for (const p of ['base', ...ESSENTIAL] as const) await save(id, p);
  expect((await publish(id)).data).toMatchObject({ ready: true, active: false });
  return id;
}
const count = async (table: string): Promise<number> => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n'))!;

beforeAll(async () => {
  boss = await installSupervisor();
  agent = await newOperator(boss, 'curioso');
  k = await newKiosk(boss);
});
beforeEach(async () => {
  hf.orders.length = hf.asked.length = hf.next.length = 0;
  hf.status.clear();
  hf.files.clear();
  hf.door = () => new Response('{"detail":"no"}', { status: 404 });
  hf.silent = null;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(API)) return (hf.files.get(url) ?? (() => new Response('no', { status: 404 })))();
    expect(new Headers(init!.headers).get('authorization')).toBe(`Key ${KEY.id}:${KEY.secret}`);
    const path = url.slice(API.length);
    const asked = /^requests\/([\w-]+)\/status$/.exec(path)?.[1];
    if (asked) {
      hf.asked.push(asked);
      return asked.startsWith('0000') ? hf.door() : hf.silent ? hf.silent() : Response.json(hf.status.get(asked) ?? { status: 'queued', request_id: asked });
    }
    hf.orders.push({ path, body: JSON.parse(init!.body as string) as Record<string, unknown>, once: new Headers(init!.headers).get('idempotency-key') });
    const answer = hf.next.shift();
    return answer ? answer() : Response.json({ status: 'queued', request_id: `pedido-${hf.orders.length}` });
  });
  if (!(await env.DB.prepare("SELECT 1 AS n FROM vault WHERE name = 'higgsfield'").first())) expect((await post('/api/boveda/higgsfield', KEY)).status).toBe(200);
  hf.asked.length = 0;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.batch(['DELETE FROM humans', 'DELETE FROM human_spend'].map((q) => env.DB.prepare(q)));
});

describe('llave de Higgsfield', () => {
  const status = async () => (await call<{ higgsfield: HiggsfieldStatus }>('/api/boveda')).data.higgsfield;

  it('se comprueba sin gastar, se guarda cifrada y no vuelve a salir', async () => {
    const r = await raw('/api/boveda/higgsfield', { body: { id: ` ${KEY.id}`, secret: `${KEY.secret}\n` } });
    expect(JSON.parse(new TextDecoder().decode(r.bytes))).toEqual({ higgsfield: { source: 'boveda', hint: '0042', savedAt: expect.any(Number), savedBy: 'Ana Prueba' } });
    expect(hf.asked).toEqual(['00000000-0000-0000-0000-000000000000']);
    expect(hf.orders).toEqual([]);
    const dump = JSON.stringify((await env.DB.batch([env.DB.prepare('SELECT * FROM vault'), env.DB.prepare('SELECT * FROM audit')])).map((x) => x.results));
    for (const where of [dump, JSON.stringify(await status()), new TextDecoder().decode(r.bytes)]) {
      expect(where).not.toContain(KEY.id);
      expect(where).not.toContain(KEY.secret);
    }
  });

  it('una que Higgsfield no acepta, o que no se pudo comprobar, no reemplaza a la que sirve', async () => {
    const attempt = (door: Answer) => { hf.door = door; return post('/api/boveda/higgsfield', KEY); };
    expect(await attempt(() => new Response('{}', { status: 401 }))).toMatchObject({ status: 400, error: { code: 'llave_rechazada' } });
    for (const door of [() => Promise.reject(new Error('sin red')), () => new Response('', { status: 502 }), () => new Response('', { status: 429 }), () => Response.redirect('https://otra.parte/')]) {
      expect(await attempt(door)).toMatchObject({ status: 503, error: { code: 'sin_respuesta' } });
    }
    for (const code of [200, 400, 403, 404, 422]) expect((await attempt(() => new Response('{}', { status: code }))).status).toBe(200);
    hf.asked.length = 0;
    for (const body of [{}, { id: KEY.id }, { id: '../otra/cosa', secret: KEY.secret }, { id: KEY.id, secret: 'con espacio en medio de todo' }, { id: [KEY.id], secret: KEY.secret }]) expect((await post('/api/boveda/higgsfield', body)).status).toBe(400);
    expect(hf.asked).toEqual([]);
    expect(await status()).toMatchObject({ source: 'boveda', hint: '0042' });
  });

  it('se prueba, se borra y sin ella no se pide nada', async () => {
    expect((await post('/api/boveda/higgsfield/probar')).status).toBe(200);
    const id = await ready();
    expect((await call<{ higgsfield: HiggsfieldStatus }>('/api/boveda/higgsfield', { method: 'DELETE' })).data.higgsfield).toEqual({ source: 'ninguna' });
    expect((await call('/api/boveda/higgsfield', { method: 'DELETE' })).status).toBe(404);
    expect((await post('/api/boveda/higgsfield/probar')).status).toBe(404);
    expect(await order(id, ['a'])).toMatchObject({ status: 409, error: { code: 'sin_llave' } });
    expect(await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS })).toMatchObject({ status: 409, error: { code: 'sin_llave' } });
    expect(hf.orders).toEqual([]);
    expect((await call(`/api/humanos/${id}`)).data).toMatchObject({ spentCents: 0, photos: { base: { state: 'lista' } } });
  });
});

describe('retratos', () => {
  it('se piden, se guardan apenas están y se escoge uno', async () => {
    const id = await newHuman('Marta');
    expect(await post(`/api/humanos/${id}/retratos`, { cents: 2 })).toMatchObject({ status: 409, error: { code: 'cambio_el_estimado' } });
    expect(hf.orders).toEqual([]);
    const ordered = await post(`/api/humanos/${id}/retratos`, { cents: 3 });
    expect(ordered.data).toMatchObject({ name: 'Marta', spentCents: 3, portraits: { state: 'pedida', count: 0, chosen: null } });
    expect(hf.orders).toEqual([{ path: MODELS.portrait.path, once: expect.any(String), body: expect.objectContaining({ batch_size: 4, aspect_ratio: '9:16', prompt: expect.stringContaining('fictional 34-year-old woman') }) }]);
    expect(await post(`/api/humanos/${id}/retratos`, { cents: 3 })).toMatchObject({ status: 409, error: { code: 'ya_pedida' } });

    hf.status.set('pedido-1', { status: 'in_progress' });
    expect((await look(id)).portraits.state).toBe('pedida');
    // Una ocupa dos filas, y otra llegó mal.
    const big = long(1_300_001, 7, PNG);
    hf.files.set(`${CDN}1.png`, file(big, 'image/png'));
    hf.files.set(`${CDN}2.png`, file(PNG, 'binary/octet-stream'));
    hf.files.set(`${CDN}3.png`, file(text('<html>no era una imagen</html>'), 'image/png'));
    hf.files.set(`${CDN}4.png`, () => Response.redirect(`${CDN}2.png`));
    hf.status.set('pedido-1', { status: 'completed', images: [1, 2, 3, 4].map((n) => ({ url: `${CDN}${n}.png` })) });
    expect((await look(id)).portraits).toEqual({ state: 'lista', at: expect.any(Number), count: 3, chosen: null });
    const images = await Promise.all([1, 2, 3].map((n) => raw(`/api/humanos/${id}/retratos/${n}`)));
    expect(images.map((r) => r.headers.get('content-type'))).toEqual(['image/png', 'image/png', 'image/png']);
    expect(images.map((r) => r.bytes.byteLength).sort((a, b) => a - b)).toEqual([PNG.length, PNG.length, big.length]);
    expect(images.find((r) => r.bytes.byteLength === big.length)!.bytes).toEqual(big);
    expect(images[0]!.headers.get('x-content-type-options')).toBe('nosniff');

    for (const n of [0, 4, 1.5, '1', null]) expect((await post(`/api/humanos/${id}/retrato`, { n })).status).toBeGreaterThanOrEqual(400);
    expect((await post(`/api/humanos/${id}/retrato`, { n: 2 })).data.portraits.chosen).toBe(2);
    // Una segunda tanda se suma: la que ya se escogió no cambia de número.
    expect((await portraits(id)).status).toBe(200);
    hf.status.set('pedido-2', { status: 'completed', images: [{ url: `${CDN}2.png` }] });
    expect(await look(id)).toMatchObject({ spentCents: 6, portraits: { state: 'lista', count: 4, chosen: 2 } });
    for (const n of ['0', '5', 'x', '1.5']) expect((await raw(`/api/humanos/${id}/retratos/${n}`)).status).toBe(404);
  });

  it('si la red falla se vuelve a intentar; si lo entregado no sirve, lo dice', async () => {
    const id = await newHuman();
    await post(`/api/humanos/${id}/retratos`, { cents: 3 });
    hf.status.set('pedido-1', { status: 'completed', images: [{ url: `${CDN}1.png` }] });
    hf.files.set(`${CDN}1.png`, () => new Response('', { status: 503 }));
    expect((await look(id)).portraits.state).toBe('pedida');
    hf.files.set(`${CDN}1.png`, file(PNG, 'text/html'));
    expect((await look(id)).portraits).toMatchObject({ state: 'fallo', problem: expect.stringContaining('no es una imagen'), count: 0 });
  });

  it('uno hecho afuera queda escogido, si de verdad es una imagen y cabe', async () => {
    const id = await chosen();
    for (const [bytes, status] of [[text('<svg xmlns="http://www.w3.org/2000/svg"/>'), 415], [DATA, 415], [new Uint8Array(0), 415], [new Uint8Array(1.5 * 1024 * 1024 + 1), 413]] as const) {
      expect((await call(`/api/humanos/${id}/retrato/propio`, { raw: bytes, headers: { 'content-type': 'image/png' } })).status).toBe(status);
    }
    expect((await call(`/api/humanos/${id}`)).data.portraits).toMatchObject({ count: 1, chosen: 1 });
    expect((await raw(`/api/humanos/${id}/retratos/1`)).bytes).toEqual(PNG);
  });

  it('dice qué dato de la persona no sirve, y hay un máximo de rostros', async () => {
    expect((await post('/api/humanos', { persona: { age: 12, look: '' } })).error?.message).toContain('cómo se ve, la edad');
    for (let i = 0; i < FACE.max; i++) await newHuman(`Rostro ${i}`);
    expect(await post('/api/humanos', { persona: {} })).toMatchObject({ status: 409, error: { code: 'muchos_rostros' } });
    expect((await call<{ humanos: HumanSummary[] }>('/api/humanos')).data.humanos).toHaveLength(FACE.max);
  });
});

describe('fotos', () => {
  const visit = (path: string) => raw(path, { token: '', origin: null });

  it('la base sale del retrato; las demás, de la base, y suman lo que la persona vio', async () => {
    const id = await newHuman();
    expect(await order(id, ['base'])).toMatchObject({ status: 409, error: { code: 'sin_retrato' } });
    await own(id);
    expect(await order(id, ['a'])).toMatchObject({ status: 409, error: { code: 'sin_base' } });
    for (const body of [{ photos: [], cents: 0 }, { photos: ['otra'], cents: 2 }, { photos: ['retratos'], cents: 2 }, { photos: 'base', cents: 2 }, { photos: ['base', 'a'], cents: 4 }]) expect((await post(`/api/humanos/${id}/fotos`, body)).status).toBe(400);
    expect(await post(`/api/humanos/${id}/fotos`, { photos: ['base'], cents: 1 })).toMatchObject({ status: 409, error: { code: 'cambio_el_estimado' } });
    expect(hf.orders).toEqual([]);

    expect((await order(id, ['base'])).data).toMatchObject({ spentCents: stillCents(1), photos: { base: { state: 'pedida' } } });
    expect(hf.orders).toEqual([{ path: MODELS.edit.path, once: expect.any(String), body: expect.objectContaining({ prompt: expect.stringContaining('plain, smooth'), aspect_ratio: '9:16', image_urls: [expect.stringContaining('/retratos/1?')] }) }]);
    // Una que todavía no se ha revisado tampoco sirve de base.
    expect((await order(id, ['a'])).error?.code).toBe('sin_base');
    deliver('base');
    expect((await look(id)).photos.base!.state).toBe('hecha');
    expect((await order(id, ['a'])).error?.code).toBe('sin_base');
    await save(id, 'base');

    const all = await order(id, [...PHOTOS]);
    expect(all.data.spentCents).toBe(stillCents(1) + stillCents(12));
    expect(await env.DB.prepare("SELECT detail FROM audit WHERE action = 'rostro.pedir' ORDER BY id DESC").first<string>('detail')).toMatch(/^24 centavos: .*cerrados/);
    expect(PHOTOS.every((p) => all.data.photos[p]!.state === 'pedida')).toBe(true);
    expect(hf.orders).toHaveLength(13);
    expect(new Set(hf.orders.map((o) => o.once)).size).toBe(13);
    expect(hf.orders.slice(1).every((o) => o.path === MODELS.edit.path && String(o.body.image_urls) === `${CDN}base.png`)).toBe(true);
  });

  it('usa la dirección de Higgsfield mientras la imagen siga ahí; si no, una firmada que solo abre esa, por un día', async () => {
    const id = await newHuman();
    await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS });
    const portrait = deliver('1');
    await look(id);
    await post(`/api/humanos/${id}/retrato`, { n: 1 });
    await order(id, ['base']);
    deliver('base');
    await look(id);
    await save(id, 'base');
    await order(id, ['a']);
    expect(hf.orders.slice(1).map((o) => o.body.image_urls)).toEqual([[portrait], [`${CDN}base.png`]]);
    hf.files.clear();
    await order(id, ['e']);
    const base = new URL((hf.orders[3]!.body.image_urls as string[])[0]!);
    const other = await chosen();
    await order(other, ['base']);
    const own = new URL((hf.orders[4]!.body.image_urls as string[])[0]!);
    expect([base.origin, base.pathname, own.origin, own.pathname]).toEqual(['https://api.prueba', `/api/humanos/${id}/base`, 'https://api.prueba', `/api/humanos/${other}/retratos/1`]);

    const seen = await visit(base.pathname + base.search);
    expect([seen.bytes, seen.headers.get('content-type'), seen.headers.get('cache-control')]).toEqual([WEBP, 'image/webp', 'no-store']);
    expect((await visit(own.pathname + own.search)).bytes).toEqual(PNG);
    for (const [link, status] of [[base, 403], [own, 401]] as const) {
      const late = new URLSearchParams(link.search);
      late.set('hasta', String(Number(late.get('hasta')) + 1));
      for (const path of [link.pathname, `${link.pathname}?${late}`, `${link.pathname}${(link === base ? own : base).search}`]) expect((await visit(path)).status).toBe(status);
    }
    expect((await visit(`${own.pathname.replace('/1', '/2')}${own.search}`)).status).toBe(401);
    expect((await visit(base.pathname.replace(id, other) + base.search)).status).toBe(403);
    // Sin firma, ni un supervisor: es solo para Higgsfield.
    expect((await raw(base.pathname)).status).toBe(403);
    vi.spyOn(Date, 'now').mockReturnValue(Number(own.searchParams.get('hasta')) + 1);
    expect([(await visit(base.pathname + base.search)).status, (await visit(own.pathname + own.search)).status]).toEqual([403, 401]);
  });

  it('una base subida a mano no se confunde con la que entregó Higgsfield antes', async () => {
    const id = await chosen();
    await order(id, ['base']);
    deliver('base');
    const { at } = (await look(id)).photos.base!;
    await put(id, 'base', { at, own: '1' });
    await order(id, ['a']);
    expect(hf.orders[1]!.body.image_urls).toEqual([expect.stringContaining(`https://api.prueba/api/humanos/${id}/base?`)]);
  });

  it('dos clics, un reintento o dos supervisores a la vez pagan una sola vez', async () => {
    const id = await ready();
    const release = Promise.withResolvers<void>();
    hf.next.push(async () => { await release.promise; return Response.json({ request_id: 'lento' }); });
    const all = [order(id, ['a']), order(id, ['a']), order(id, ['a', 'e']), order(id, ['a'])];
    await vi.waitFor(() => expect(hf.orders.length).toBeGreaterThan(0));
    release.resolve();
    const results = await Promise.all(all);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.status !== 200).every((r) => r.error!.code === 'ya_pedida')).toBe(true);
    const about = (await env.DB.prepare("SELECT photo FROM human_photos WHERE human_id = ?1 AND state = 'pedida'").bind(id).all<{ photo: StillId }>()).results.map((r) => r.photo);
    expect(hf.orders).toHaveLength(about.length);
    const { data } = await call(`/api/humanos/${id}`);
    expect(data.spentCents).toBe(stillCents(1) * about.length);
    expect(await env.DB.prepare('SELECT SUM(cents) AS n FROM human_spend').first<number>('n')).toBe(data.spentCents);
    // Ya hecha, tampoco: sería pagar otra por la que nadie ha revisado.
    deliver('a', PNG, 'lento');
    expect((await look(id)).photos.a!.state).toBe('hecha');
    expect((await order(id, ['a'])).error?.code).toBe('ya_pedida');
  });

  it('una pantalla vieja no repite lo que ya está listo; a propósito, sí, y una vez', async () => {
    const id = await ready();
    await save(id, 'a');
    const { at } = (await call(`/api/humanos/${id}`)).data.photos.a!;
    for (const [photos, again] of [[['a', 'e']], [['a']], [['a'], at! - 1], [['a', 'e'], at]] as [StillId[], number?][]) {
      expect((await order(id, photos, again)).error).toMatchObject({ code: 'ya_lista', message: expect.stringContaining('Boca de «a»') });
    }
    expect(hf.orders).toEqual([]);
    expect((await order(id, ['a'], at)).data.photos.a!.state).toBe('pedida');

    // Otra persona la repitió y ya quedó: la pantalla de esta todavía muestra la primera.
    deliver('a');
    await look(id);
    await save(id, 'a');
    await env.DB.prepare('UPDATE human_photos SET at = at + 5').run();
    expect((await order(id, ['a'], at)).error?.code).toBe('ya_lista');
    expect(hf.orders).toHaveLength(1);
  });

  it('no se paga otra vez sin haber visto que la anterior quizás se cobró', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await ready();
    const blind = (photos: StillId[], seen: unknown = {}) => post(`/api/humanos/${id}/fotos`, { photos, cents: stillCents(photos.length), seen });
    hf.next.push(() => new Response('', { status: 502 }));
    // La consola perdió la respuesta y la persona vuelve a tocar «Sí, pedirlo».
    expect((await blind(['a'])).data.photos.a!.problem).toContain('No supimos');
    for (const seen of [{}, undefined, null, 'a', { a: 1 }]) expect((await blind(['a'], seen)).error?.code).toBe('ya_pedida');
    expect((await blind(['a', 'e'])).error?.code).toBe('ya_pedida');
    hf.next.push(() => new Response('', { status: 502 }));
    expect((await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS })).data.portraits.problem).toContain('No supimos');
    expect((await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS })).error?.code).toBe('ya_pedida');
    expect(hf.orders).toHaveLength(2);
    const { a } = (await order(id, ['a'])).data.photos;
    expect(a!.state).toBe('pedida');
    // Quien la vio pedida todavía no sabe que falló, aunque pase en el mismo instante.
    vi.spyOn(Date, 'now').mockReturnValue(a!.at! + 1);
    hf.status.set(lastRequest(), { status: 'failed' });
    expect((await look(id)).photos.a!.state).toBe('fallo');
    expect((await blind(['a'], { a: a!.at })).error?.code).toBe('ya_pedida');
  });

  it('repetir una que servía y que no salga deja en uso la anterior, con el aviso', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await published();
    const image = long(3000, 4);
    await save(id, 'a', image);
    let { at } = (await call(`/api/humanos/${id}`)).data.photos.a!;
    const url = deliver('a');
    const ways: [string, () => Promise<unknown>][] = [
      ['créditos', async () => { hf.next.push(() => new Response('{}', { status: 403 })); await order(id, ['a'], at); }],
      ['No supimos', async () => { hf.next.push(() => new Response('', { status: 502 })); await order(id, ['a'], at); }],
      ['moderación', async () => { await order(id, ['a'], at); hf.status.set(lastRequest(), { status: 'nsfw' }); }],
      ['Movió la cabeza', async () => { await order(id, ['a'], at); deliver('a'); await reject(id, 'a', (await look(id)).photos.a!.at); }],
      ['ya no tiene esa imagen', async () => { await order(id, ['a'], at); deliver('a'); await look(id); hf.files.delete(url); await raw(`/api/humanos/${id}/fotos/a`); }],
    ];
    for (const [words, way] of ways) {
      await way();
      const { a } = (await look(id)).photos;
      expect(a, words).toEqual({ state: 'lista', at: expect.any(Number), problem: expect.stringContaining(words) });
      expect(await saved(id, 'a.webp')).toEqual(image);
      expect((await publish(id)).status).toBe(200);
      // Con lo que veía antes no se repite sin ver el aviso.
      expect((await order(id, ['a'], at)).error?.code).toBe('ya_lista');
      ({ at } = a!);
    }
    await save(id, 'a');
    expect((await call(`/api/humanos/${id}`)).data.photos.a).toEqual({ state: 'lista', at: expect.any(Number) });
  });

  it('si la base se repite y la nueva no sirve, las demás salen de la que quedó y no de esa', async () => {
    const id = await ready();
    await order(id, ['base'], (await now(id)).at.base);
    deliver('base');
    const { at } = (await look(id)).photos.base!;
    expect((await reject(id, 'base', at)).data.photos.base!.state).toBe('lista');
    await order(id, ['a']);
    expect(hf.orders.at(-1)!.body.image_urls).toEqual([expect.stringContaining(`https://api.prueba/api/humanos/${id}/base?`)]);
  });

  it('con una foto pedida, hecha o lista ya no se cambia el retrato ni se repite la base; si falló, sí', async () => {
    const id = await ready();
    await own(id);
    await save(id, 'base');
    // Escoger el que ya está no cambia nada.
    const { at } = (await post(`/api/humanos/${id}/retrato`, { n: 2 })).data.photos.base!;
    const locked = async () => {
      const tries = [await post(`/api/humanos/${id}/retrato`, { n: 1 }), await own(id), await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS }), await order(id, ['base'], at), await put(id, 'base', { data: '{"otra":1}' }), await put(id, 'base', { image: null, data: '{"otra":1}' })];
      for (const r of tries) expect(r).toMatchObject({ status: 409, error: { code: 'ya_hay_fotos' } });
      // Una pantalla sin recargar pide todo desde cero: lo que hay que decirle es que la base ya está.
      expect((await order(id, ['base'])).error?.code).toBe('ya_lista');
      expect((await call(`/api/humanos/${id}`)).data).toMatchObject({ portraits: { chosen: 2, count: 2 }, photos: { base: { state: 'lista', at } } });
    };
    await order(id, ['a']);
    await locked();
    deliver('a');
    const made = (await look(id)).photos.a!;
    await locked();
    await save(id, 'a');
    await locked();
    expect((await post(`/api/humanos/${id}/retrato`, { n: 2 })).data.photos).toMatchObject({ base: { state: 'lista' }, a: { state: 'lista' } });
    // Como si nunca se hubiera guardado.
    await env.DB.batch([env.DB.prepare("DELETE FROM human_files WHERE name LIKE 'a.%'"), env.DB.prepare("UPDATE human_photos SET state = 'hecha', at = ?1 WHERE photo = 'a'").bind(made.at)]);
    expect((await reject(id, 'a', made.at)).data.photos.a!.state).toBe('fallo');
    expect((await order(id, ['base'], at)).data.photos.base!.state).toBe('pedida');
    // Y con la base en camino, tampoco.
    for (const r of [await post(`/api/humanos/${id}/retrato`, { n: 1 }), await own(id), await post(`/api/humanos/${id}/retratos`, { cents: PORTRAIT_CENTS })]) expect(r).toMatchObject({ status: 409, error: { code: 'ya_pedida' } });
    hf.status.set(lastRequest(), { status: 'nsfw' });
    expect((await look(id)).photos.base).toMatchObject({ state: 'lista', problem: expect.stringContaining('moderación') });
    expect((await post(`/api/humanos/${id}/retrato`, { n: 1 })).data).toMatchObject({ portraits: { chosen: 1 }, photos: { a: { state: 'fallo' } } });
  });

  it('cambiar de retrato borra la base que salió del otro, y lo publicado se queda', async () => {
    const id = await published();
    await env.DB.prepare("UPDATE human_photos SET state = 'fallo' WHERE photo <> 'base'").run();
    await save(id, 'base', long(5000, 3));
    const names = async () => (await env.DB.prepare("SELECT name, version IS NOT NULL AS live FROM human_files WHERE name IN ('retrato.webp', 'base.json', 'retrato/1') ORDER BY name, live").all<{ name: string; live: number }>()).results.map((f) => `${f.name} ${f.live}`);
    expect(await names()).toEqual(['base.json 0', 'retrato.webp 0', 'retrato.webp 1']);
    expect((await own(id)).data).toMatchObject({ ready: true, portraits: { chosen: 1 }, photos: { a: { state: 'fallo' } } });
    expect((await call(`/api/humanos/${id}`)).data.photos.base).toBeUndefined();
    expect(await names()).toEqual(['retrato.webp 1', 'retrato/1 0']);
    expect((await raw(`/api/humanos/${id}/archivos/retrato.webp`)).bytes).toEqual(WEBP);
  });

  it('si algo cambia justo mientras se pide, no se paga por lo anterior', async () => {
    /** Hace `change` un instante antes de anotar el pedido. */
    const meanwhile = (change: () => Promise<unknown>): Env => {
      let left = 1;
      return { ...open, DB: new Proxy(env.DB, { get(db, name) {
        const real = (Reflect.get(db, name) as (...a: unknown[]) => unknown).bind(db);
        if (name !== 'batch') return real;
        return async (list: D1PreparedStatement[]) => {
          if (list.length > 2 && left-- > 0) { await new Promise((ok) => setTimeout(ok, 5)); await change(); }
          return real(list);
        };
      } }) };
    };
    const at = async (id: string, photo: StillId) => (await call(`/api/humanos/${id}`)).data.photos[photo]!.at;
    const id = await chosen();
    const again = () => save(id, 'base', long(5000, 3));
    expect((await order(id, ['base'], undefined, meanwhile(() => own(id)))).error?.code).toBe('ya_pedida');
    await save(id, 'base');
    expect((await order(id, ['a'], undefined, meanwhile(again))).error?.code).toBe('ya_pedida');
    expect((await order(id, ['base'], await at(id, 'base'), meanwhile(again))).error?.code).toBe('ya_pedida');
    expect((await order(id, ['a'], undefined, meanwhile(() => own(id)))).error?.code).toBe('ya_pedida');
    await save(id, 'base');
    expect((await order(id, ['base'], await at(id, 'base'), meanwhile(() => save(id, 'a')))).error?.code).toBe('ya_pedida');
    expect((await order(id, ['a'], await at(id, 'a'), meanwhile(() => save(id, 'a')))).error?.code).toBe('ya_pedida');
    expect(hf.orders).toEqual([]);
    expect((await call(`/api/humanos/${id}`)).data).toMatchObject({ spentCents: 0, photos: { base: { state: 'lista' }, a: { state: 'lista' } } });
  });

  it('dice qué pasó en cada caso, y solo devuelve lo que es seguro que no se cobró', async () => {
    const id = await ready();
    const later: [unknown, string, boolean][] = [
      [{ status: 'nsfw' }, 'moderación', true],
      [{ status: 'failed' }, 'no pudo hacerla', true],
      [{ status: 'canceled' }, 'Se canceló', false],
      [{ status: 'completed' }, 'no entregó nada', false],
      [{ status: 'completed', images: [{ url: 'http://cdn.higgsfield.prueba/a.png' }] }, 'no entregó nada', false],
      [{ status: 'completed', images: [{ url: 'https://10.0.0.1/a.png' }] }, 'no entregó nada', false],
    ];
    let spent = 0;
    for (const [status, words, free] of later) {
      await order(id, ['a']);
      hf.status.set(lastRequest(), status);
      const p = await look(id);
      if (!free) spent += stillCents(1);
      expect(p.photos.a).toMatchObject({ state: 'fallo', problem: expect.stringContaining(words) });
      expect(p.spentCents).toBe(spent);
    }
    const now: [Answer, string, boolean][] = [
      [() => new Response('{}', { status: 403 }), 'créditos', true],
      [() => new Response('{}', { status: 402 }), 'créditos', true],
      [() => new Response('{}', { status: 401 }), 'Administrar, Llaves', true],
      [() => new Response('{}', { status: 429 }), 'Espere un minuto', true],
      [() => Response.json({ detail: [{ loc: ['body', 'quality'], msg: 'Input should be low or high' }] }, { status: 422 }), 'Dijo: “Input should be low or high”', true],
      [() => Response.json({ detail: 'bad image' }, { status: 400 }), 'bad image', true],
      // Pudo haberlo recibido.
      [() => new Response('{}', { status: 408 }), 'No supimos', false],
      [() => new Response('{}', { status: 409 }), 'No supimos', false],
      [() => new Response('', { status: 502 }), 'No supimos', false],
      [() => Promise.reject(new DOMException('tarde', 'TimeoutError')), 'No supimos', false],
      [() => Response.json({ status: 'queued' }), 'No supimos', false],
    ];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [answer, words, free] of now) {
      hf.next.push(answer);
      const { data } = await order(id, ['a']);
      if (!free) spent += stillCents(1);
      expect(data.photos.a).toMatchObject({ state: 'fallo', problem: expect.stringContaining(words) });
      expect(data.spentCents).toBe(spent);
      expect(JSON.stringify(data)).not.toContain(KEY.secret);
    }
    expect(await env.DB.prepare('SELECT SUM(cents) AS n FROM human_spend').first<number>('n')).toBe(spent);
  });

  it('sin créditos no insiste con las demás', async () => {
    const id = await ready();
    hf.next.push(...PHOTOS.map(() => () => new Response('{}', { status: 403 })));
    const { data } = await order(id, [...PHOTOS]);
    expect(hf.orders.length).toBeLessThanOrEqual(4);
    expect(PHOTOS.every((p) => data.photos[p]!.state === 'fallo' && data.photos[p]!.problem!.includes('créditos'))).toBe(true);
    expect(data.spentCents).toBe(0);
  });

  it('si D1 falla al anotar una, lo intenta otra vez; si no se deja, las demás siguen y esa no se pide sola', async () => {
    const id = await ready();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const photos: StillId[] = ['e', 'o', 'u', 'f', 's', 'cerrados'];
    const lost = () => env.DB.prepare("SELECT COUNT(*) AS n FROM human_photos WHERE state = 'pedida' AND request_id IS NULL").first<number>('n');
    expect((await order(id, ['a'], undefined, flaky('SET request_id', 1))).status).toBe(200);
    expect(await lost()).toBe(0);
    hf.orders.length = 0;
    // Las cuatro primeras van a la vez: así una de ellas no logra anotarse nunca.
    expect((await order(id, photos, undefined, flaky('SET request_id', 9))).status).toBe(200);
    expect(hf.orders).toHaveLength(photos.length);
    expect(await lost()).toBeGreaterThan(0);
    const now = (await look(id)).photos;
    expect(photos.every((p) => now[p]!.state === 'pedida')).toBe(true);
    expect((await order(id, photos)).error?.code).toBe('ya_pedida');
  });

  it('si D1 falla en cualquier paso del pedido, no se paga dos veces ni sin anotarlo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const photos: StillId[] = ['a', 'e'];
    // `despues`: D1 sí lo guardó, pero se perdió su respuesta.
    for (const when of ['antes', 'despues']) for (let n = 0, hit = true; hit; n++) {
      const id = await ready();
      hf.orders.length = 0;
      let left = n;
      const DB = new Proxy(env.DB, { get(db, name) {
        const real = (Reflect.get(db, name) as (...a: unknown[]) => unknown).bind(db);
        if (name !== (when === 'antes' ? 'prepare' : 'batch')) return real;
        return (...a: unknown[]) => {
          if (left-- !== 0) return real(...a);
          if (when === 'antes') throw new Error('D1_ERROR');
          return (real(...a) as Promise<unknown>).then(() => { throw new Error('D1_ERROR'); });
        };
      } });
      await order(id, photos, undefined, { ...open, DB });
      hit = left < 0;
      const paid = hf.orders.length;
      const noted = (await call(`/api/humanos/${id}`)).data.spentCents;
      expect(noted, `${when} ${n}`).toBeGreaterThanOrEqual(paid === 0 ? 0 : stillCents(2));
      await order(id, photos);
      expect(hf.orders.length, `${when} ${n}`).toBeLessThanOrEqual(photos.length);
      await call(`/api/humanos/${id}`, { method: 'DELETE' });
    }
  });

  it('lo que Higgsfield contesta se repite sin la llave', async () => {
    const id = await ready();
    hf.next.push(() => Response.json({ detail: `Bad header: Key ${KEY.id}:${KEY.secret}` }, { status: 400 }));
    const { data } = await order(id, ['a']);
    expect(data.photos.a!.problem).toContain('Bad header');
    expect(JSON.stringify(data)).not.toContain(KEY.secret);
    expect(JSON.stringify(data)).not.toContain(KEY.id);
  });

  it('un pedido que quedó sin respuesta, o que en una hora no termina, no se queda pedido para siempre', async () => {
    const id = await ready();
    await order(id, ['a', 'e', 'o']);
    await env.DB.prepare("UPDATE human_photos SET request_id = NULL WHERE photo = 'a'").run();
    const t = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t + 55 * 60_000);
    const soon = (await look(id)).photos;
    expect(soon.a).toMatchObject({ state: 'fallo', problem: expect.stringContaining('No supimos') });
    expect(soon.e!.state).toBe('pedida');
    clock.mockReturnValue(t + 61 * 60_000);
    // Si terminó tarde y nadie había preguntado, sirve igual.
    deliver('o', PNG, (await env.DB.prepare("SELECT request_id FROM human_photos WHERE photo = 'o'").first<string>('request_id'))!);
    const { photos, spentCents } = await look(id);
    expect(photos.e).toMatchObject({ state: 'fallo', problem: expect.stringContaining('más de una hora') });
    expect(photos.o!.state).toBe('hecha');
    expect(spentCents).toBe(stillCents(3));
  });

  it('que Higgsfield no conteste no da por perdida una foto pagada: se le sigue preguntando hasta un día', async () => {
    const id = await ready();
    await order(id, ['a']);
    const t = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(t + 61 * 60_000);
    const mute: Answer[] = [() => Promise.reject(new Error('sin red')), () => new Response('', { status: 503 }), () => new Response('', { status: 429 }), () => new Response('{}', { status: 404 }), () => new Response('<html>'), () => Response.json({ status: 'algo nuevo' })];
    for (const answer of mute) {
      hf.silent = answer;
      expect((await look(id)).photos.a).toEqual({ state: 'pedida', at: expect.any(Number) });
    }
    expect(hf.asked).toHaveLength(mute.length);
    hf.silent = null;
    deliver('a');
    expect((await look(id)).photos.a!.state).toBe('hecha');

    clock.mockRestore();
    await order(id, ['e']);
    hf.silent = mute[3]!;
    await env.DB.prepare("UPDATE human_photos SET at = at - ?1 WHERE photo = 'e'").bind(24 * 60 * 60_000 + 1).run();
    const { photos, spentCents } = await look(id);
    expect(photos.e).toMatchObject({ state: 'fallo', problem: expect.stringContaining('más de un día') });
    expect(spentCents).toBe(stillCents(2));
  });

  it('pregunta cada pocos segundos, no en cada visita, y avisa si la llave dejó de servir', async () => {
    const id = await ready();
    await order(id, ['a']);
    await call(`/api/humanos/${id}`);
    expect(hf.asked).toEqual([]);
    await env.DB.prepare('UPDATE human_photos SET checked_at = 0').run();
    await Promise.all([call(`/api/humanos/${id}`), call(`/api/humanos/${id}`)]);
    expect(hf.asked).toEqual(['pedido-1']);
    await call('/api/boveda/higgsfield', { method: 'DELETE' });
    expect((await look(id)).photos.a).toMatchObject({ state: 'pedida', problem: expect.stringContaining('Llaves') });
    await post('/api/boveda/higgsfield', KEY);
    expect((await look(id)).photos.a!.problem).toBeUndefined();
  });

  it('hay un tope por rostro y otro por día, y borrar no devuelve cupo', async () => {
    const id = await ready();
    await env.DB.prepare('UPDATE humans SET spent_cents = ?2 WHERE id = ?1').bind(id, FACE.centsEach - stillCents(1) + 1).run();
    expect(await order(id, ['a'])).toMatchObject({ status: 429, error: { code: 'tope_del_rostro' } });
    const other = await ready();
    await order(other, ['a']);
    await env.DB.prepare('UPDATE human_spend SET cents = ?1').bind(FACE.centsDay - stillCents(1) + 1).run();
    await call(`/api/humanos/${other}`, { method: 'DELETE' });
    expect(await order(await ready(), ['a'])).toMatchObject({ status: 429, error: { code: 'tope_del_dia' } });
    expect(hf.orders).toHaveLength(1);
  });

  it('la imagen pasa por el servidor, y solo si es una imagen', async () => {
    const id = await ready();
    const get = () => raw(`/api/humanos/${id}/fotos/a`);
    expect((await get()).status).toBe(404);
    for (const other of ['otra', 'retratos']) expect((await raw(`/api/humanos/${id}/fotos/${other}`)).status).toBe(404);
    await order(id, ['a']);
    const image = long(300_001, 5, PNG);
    const url = deliver('a', image);
    expect((await look(id)).photos.a!.state).toBe('hecha');
    const r = await get();
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')]).toEqual([200, 'image/png', 'no-store', 'nosniff']);
    expect(r.bytes).toEqual(image);
    // Sin tamaño anunciado también.
    hf.files.set(url, () => new Response(new Response(image).body, { headers: { 'content-type': 'binary/octet-stream' } }));
    expect((await get()).bytes).toEqual(image);
    expect(await count('human_files')).toBe(3);

    const broken = () => { let n = 0; return new Response(new ReadableStream({ pull(c) { if (n++) c.error(new Error('se cortó')); else c.enqueue(PNG); } })); };
    for (const bad of [() => new Response('', { status: 500 }), () => new Response('', { status: 429 }), () => Promise.reject(new Error('sin red')), broken]) {
      hf.files.set(url, bad);
      expect((await get()).status).toBe(503);
      expect((await call(`/api/humanos/${id}`)).data.photos.a!.state).toBe('hecha');
    }
    // Si siguiera la redirección, aquí encontraría una imagen.
    for (const inside of ['http://cdn.higgsfield.prueba/otra.png', 'https://169.254.169.254/latest']) hf.files.set(inside, file(PNG, 'image/png'));
    for (const bad of [
      () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
      file(PNG, 'text/html'),
      file(DATA, 'image/png'),
      () => new Response(image, { headers: { 'content-type': 'image/png', 'content-length': String(900 * 1024 * 1024) } }),
      // Pesa más de lo que se acepta y no lo dice.
      () => new Response(new Response(long(8 * 1024 * 1024 + 1, 1, PNG)).body, { headers: { 'content-type': 'image/png' } }),
      () => Response.redirect('http://cdn.higgsfield.prueba/otra.png'),
      () => Response.redirect('https://169.254.169.254/latest'),
      () => Response.redirect(url),
      () => new Response('', { status: 403 }),
    ]) {
      await env.DB.prepare("UPDATE human_photos SET state = 'hecha', url = ?1 WHERE photo = 'a'").bind(url).run();
      hf.files.set(url, bad);
      expect((await get()).status).toBeGreaterThanOrEqual(404);
      expect((await call(`/api/humanos/${id}`)).data.photos.a!.state).toBe('fallo');
    }
  });

  it('la consola puede decir que una foto no sirve, pero solo la que revisó', async () => {
    const id = await ready();
    expect((await reject(id, 'a', 1)).status).toBe(409);
    await order(id, ['a']);
    deliver('a');
    const { at } = (await look(id)).photos.a!;
    expect((await reject(id, 'a', at, '')).status).toBe(400);
    for (const other of [undefined, at! - 1, String(at)]) expect((await reject(id, 'a', other)).error?.code).toBe('sin_foto');
    expect((await reject(id, 'a', at, 'Movió la\u0000 cabeza.')).data.photos.a).toMatchObject({ state: 'fallo', problem: 'Movió la cabeza.' });
  });

  it('una consola que la descarta tarde no daña la que otra ya guardó', async () => {
    const id = await ready();
    await order(id, ['a']);
    deliver('a');
    const { at } = (await look(id)).photos.a!;
    await save(id, 'a');
    expect((await reject(id, 'a', at)).error?.code).toBe('sin_foto');
    expect((await call(`/api/humanos/${id}`)).data.photos.a!.state).toBe('lista');
  });
});

describe('guardar una foto revisada', () => {
  const MB = 1024 * 1024;
  const names = async (id: string) => (await env.DB.prepare("SELECT name FROM human_files WHERE human_id = ?1 AND name NOT LIKE 'retrato/%' ORDER BY name").bind(id).all<{ name: string }>()).results.map((f) => f.name);
  const A = { image: long(3000, 11), data: '{"de":"A"}' };
  const B = { image: long(3000, 22), data: '{"de":"B"}' };
  const has = async (id: string, photo: StillId, x: typeof A) => expect([await saved(id, photo === 'base' ? 'retrato.webp' : `${photo}.webp`), new TextDecoder().decode(await saved(id, `${photo}.json`))]).toEqual([x.image, x.data]);
  const isStale = { status: 409, error: { code: 'cambio_la_foto' } };

  it('imagen y datos llegan juntos y la dejan lista; sin imagen, cambian solo los datos', async () => {
    const id = await ready();
    const image = long(MB, 1);
    const { photos } = await save(id, 'a', image);
    expect(photos.a).toEqual({ state: 'lista', at: expect.any(Number) });
    const r = await raw(`/api/humanos/${id}/archivos/a.webp`);
    expect([r.headers.get('content-type'), r.headers.get('content-length')]).toEqual(['image/webp', String(MB)]);
    expect(r.bytes).toEqual(image);
    expect(await saved(id, 'a.json')).toEqual(DATA);

    // El `at` siempre cambia, aunque el reloj no: con eso se entera la consola que iba a publicar lo de antes.
    vi.spyOn(Date, 'now').mockReturnValue(photos.a!.at!);
    const off = await put(id, 'a', { image: null, data: '{"off":true}' });
    expect(off.data.photos.a!.at).toBeGreaterThan(photos.a!.at!);
    expect([await saved(id, 'a.webp'), new TextDecoder().decode(await saved(id, 'a.json'))]).toEqual([image, '{"off":true}']);
    expect(await put(id, 'e', { image: null })).toMatchObject(isStale);
    expect(await names(id)).toEqual(['a.json', 'a.webp', 'base.json', 'retrato.webp']);
    expect([await count('human_files'), await count('human_parts')]).toEqual([5, 5]);
  });

  it('dos consolas que guardan la misma: queda entera la de la primera, y la otra se entera', async () => {
    const id = await chosen();
    await order(id, ['base']);
    deliver('base');
    const { at } = (await look(id)).photos.base!;
    const both = await Promise.all([put(id, 'base', { ...A, at }), put(id, 'base', { ...B, at })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)!.error!.code).toBe('cambio_la_foto');
    await has(id, 'base', both[0]!.status === 200 ? A : B);
    // Con las demás ya pedidas, la que llega tarde tampoco la toca.
    await order(id, [...PHOTOS]);
    expect((await put(id, 'base', { ...B, data: '{"de":"C"}', at })).error?.code).toBe('ya_hay_fotos');
    await has(id, 'base', both[0]!.status === 200 ? A : B);
  });

  it('si la respuesta se perdió, mandarla otra vez no es un error ni la cambia', async () => {
    const id = await ready();
    const first = await put(id, 'a', A);
    expect(await put(id, 'a', { ...A, at: null })).toEqual(first);
    // Pero si mientras tanto se pidió otra, sí.
    await order(id, ['a'], first.data.photos.a!.at);
    expect((await put(id, 'a', { ...A, at: null })).error?.code).toBe('foto_en_camino');
  });

  it('con otro retrato, con otra base o con otra foto de las que se vieron, no cambia nada', async () => {
    const id = await chosen();
    await order(id, ['base']);
    deliver('base');
    const { at } = (await look(id)).photos.base!;
    await own(id);
    expect(await put(id, 'base', { ...A, at, from: 1 })).toMatchObject(isStale);
    expect(await put(id, 'base', { ...A, from: 1 })).toMatchObject(isStale);
    expect([(await now(id)).at, await names(id)]).toEqual([{}, []]);

    const before = (await save(id, 'base', B.image)).photos.base!.at;
    await save(id, 'base', A.image);
    expect(await put(id, 'a', { ...A, from: before })).toMatchObject(isStale);
    expect((await now(id)).at.a).toBeUndefined();

    const seen = (await put(id, 'a', A)).data.photos.a!.at!;
    for (const old of [null, seen - 1, 'hoy']) for (const image of [B.image, null]) expect(await put(id, 'a', { ...B, image, at: old })).toMatchObject(isStale);
    await has(id, 'a', A);
    expect((await now(id)).at.a).toBe(seen);
  });

  it('si D1 falla a medio guardar, no queda nada a medias ni la foto lista', async () => {
    const id = await ready();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const e = { ...open, DB: new Proxy(env.DB, { get(db, name) {
      if (name === 'batch') return (list: D1PreparedStatement[]) => db.batch([...list, db.prepare('INSERT INTO human_spend (day, cents) VALUES (NULL, NULL)')]);
      return (Reflect.get(db, name) as (...a: unknown[]) => unknown).bind(db);
    } }) };
    expect((await put(id, 'a', A, e)).status).toBe(500);
    expect((await call(`/api/humanos/${id}`)).data.photos.a).toBeUndefined();
    expect(await names(id)).toEqual(['base.json', 'retrato.webp']);
  });

  it('no acepta fotos que no existen, archivos enormes ni otra cosa en su lugar', async () => {
    const id = await ready();
    const cases: [string, Sent, number][] = [
      ['otra', {}, 404], ['retratos', {}, 404], ['..%2Fa', {}, 404], ['A', {}, 404],
      ['a', { image: new Uint8Array(0) }, 415], ['a', { image: PNG }, 415], ['a', { image: text('<html><script>') }, 415], ['a', { image: 'RIFF' }, 415], ['a', { data: null }, 415], ['a', { data: WEBP }, 415], ['a', { data: '' }, 415],
      ['a', { image: long(MB + 1, 1) }, 413], ['a', { image: long(2 * MB, 1) }, 413],
    ];
    for (const [photo, sent, status] of cases) expect([photo, (await put(id, photo, sent)).status]).toEqual([photo, status]);
    expect((await post(`/api/humanos/${id}/fotos/a`, { image: 'x' })).status).toBe(400);
    expect(await names(id)).toEqual(['base.json', 'retrato.webp']);
    for (const photo of ['base', 'a']) expect((await put('no-existe', photo)).status).toBe(404);
    await env.DB.prepare("UPDATE human_files SET size = ?1 WHERE name = 'base.json'").bind(FACE.storedBytes - WEBP.length).run();
    expect(await put(id, 'a')).toMatchObject({ status: 413, error: { code: 'muy_grande' } });
  });

  it('no pisa una foto que Higgsfield está haciendo, ni acepta una sin base', async () => {
    const id = await chosen();
    expect(await put(id, 'a')).toMatchObject({ status: 409, error: { code: 'sin_base' } });
    await order(id, ['base']);
    expect(await put(id, 'base')).toMatchObject({ status: 409, error: { code: 'foto_en_camino' } });
    deliver('base');
    await look(id);
    await save(id, 'base');
    await order(id, ['a']);
    for (const image of [WEBP, null]) expect(await put(id, 'a', { image })).toMatchObject({ status: 409, error: { code: 'foto_en_camino' } });
    expect((await call(`/api/humanos/${id}`)).data.photos.a!.state).toBe('pedida');
  });
});

describe('publicar y usar', () => {
  type Active = { pack: HumanPack | null; version: number };
  const active = (o: Call = {}) => raw('/api/humanos/activo', { token: k.token, ...o });
  const seen = async (): Promise<Active> => JSON.parse(new TextDecoder().decode((await active()).bytes)) as Active;
  const download = (id: string, name: string, query = '', o: Call = {}) => raw(`/api/humanos/${id}/archivos/${name}${query}`, { token: k.token, ...o });

  it('revisa el paquete y que cada archivo esté', async () => {
    const id = await newHuman();
    await save(id, 'base');
    expect((await publish(id, packOf(id), Object.fromEntries(['base', ...ESSENTIAL].map((p) => [p, 1])))).error).toMatchObject({ code: 'faltan_archivos', message: expect.stringContaining('cerrados.webp') });
    for (const p of ESSENTIAL) await save(id, p);
    const { cerrados: _, ...blind } = packOf(id).photos;
    for (const pack of [null, {}, { ...packOf(id), id: 'otro' }, { ...packOf(id), photos: {} }, { ...packOf(id), photos: blind }, { ...packOf(id), poster: '../otro.webp' }, { ...packOf(id), v: 1 }]) expect((await publish(id, pack)).status).toBe(400);
    expect((await post(`/api/humanos/${id}/usar`)).error?.code).toBe('sin_publicar');
    await env.DB.prepare("UPDATE human_files SET size = ?1 WHERE name = 'a.webp'").bind(FACE.packBytes).run();
    expect((await publish(id)).status).toBe(413);
    await env.DB.prepare("UPDATE human_files SET size = ?1 WHERE name = 'a.webp'").bind(WEBP.length).run();
    expect((await publish(id, { ...packOf(id), sobra: 'algo' })).data).toMatchObject({ ready: true, active: false });
    expect(await env.DB.prepare('SELECT pack FROM humans').first<string>('pack')).not.toContain('sobra');
  });

  it('el tótem ve el que está en uso, y solo ese', async () => {
    expect(await seen()).toEqual({ pack: null, version: 0 });
    const [one, two] = [await published('Marta'), await published('Rosa')];
    expect((await download(one, 'a.webp')).status).toBe(404);
    const used = await post<{ humanos: HumanSummary[] }>(`/api/humanos/${one}/usar`);
    expect(used.data.humanos.map((h) => [h.name, h.active])).toEqual([['Rosa', false], ['Marta', true]]);
    expect(await seen()).toEqual({ pack: packOf(one), version: 1 });
    const r = await download(one, 'a.webp', '?v=1');
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')]).toEqual([200, 'image/webp', 'private, max-age=31536000, immutable', 'nosniff']);
    expect(r.bytes).toEqual(WEBP);
    const again = await download(one, 'a.webp', '?v=1', { headers: { 'if-none-match': r.headers.get('etag')! } });
    expect([again.status, again.bytes.length]).toEqual([304, 0]);
    expect((await download(two, 'a.webp', '?v=1')).status).toBe(404);
    expect((await download(two, 'a.webp', '?v=1', { token: agent.token })).status).toBe(404);
    expect((await download(two, 'a.webp', '?v=1', { token: boss.token })).status).toBe(200);
    expect((await download(one, 'a.webp', '?v=1', { token: agent.token })).status).toBe(200);
    expect((await download(one, 'otro.webp', '?v=1')).status).toBe(404);

    await post(`/api/humanos/${two}/usar`);
    expect((await seen()).pack!.id).toBe(two);
    expect((await download(one, 'a.webp', '?v=1')).status).toBe(404);
    expect(await call(`/api/humanos/${two}`, { method: 'DELETE' })).toMatchObject({ status: 409, error: { code: 'en_uso' } });
    expect((await post<{ humanos: HumanSummary[] }>('/api/humanos/usar-3d')).data.humanos.some((h) => h.active)).toBe(false);
    expect(await seen()).toEqual({ pack: null, version: 0 });
    expect((await call(`/api/humanos/${two}`, { method: 'DELETE' })).data).toEqual({ ok: true });
    expect(await audits()).toEqual(expect.arrayContaining(['rostro.crear', 'rostro.publicar', 'rostro.usar', 'rostro.borrar']));
  });

  it('preguntar por el activo no vuelve a mandarlo si no cambió', async () => {
    const id = await published();
    await post(`/api/humanos/${id}/usar`);
    const etag = (await active()).headers.get('etag')!;
    expect((await active({ headers: { 'if-none-match': etag } })).status).toBe(304);
    await publish(id);
    expect((await active({ headers: { 'if-none-match': etag } })).status).toBe(200);
  });

  it('lo que se sube no se ve hasta publicarlo, y una dirección vieja nunca entrega otro archivo', async () => {
    const id = await published();
    await post(`/api/humanos/${id}/usar`);
    const next = long(5000, 9);
    await put(id, 'a', { image: next });
    expect((await download(id, 'a.webp', '?v=1')).bytes).toEqual(WEBP);
    const draft = await raw(`/api/humanos/${id}/archivos/a.webp?v=a1b2c3`);
    expect(draft.bytes).toEqual(next);
    expect(draft.headers.get('cache-control')).toBe('private, no-cache');
    // Una versión que todavía no existe tampoco: el equipo la guardaría para siempre.
    expect((await download(id, 'a.webp', '?v=2')).status).toBe(409);
    await publish(id);
    expect((await seen()).version).toBe(2);
    const old = await call(`/api/humanos/${id}/archivos/a.webp?v=1`, { token: k.token });
    expect(old).toMatchObject({ status: 409, error: { code: 'cambio_el_rostro' } });
    expect((await download(id, 'a.webp', '?v=2')).bytes).toEqual(next);
    // Lo que no cambió sigue sirviendo con la versión anterior.
    expect((await download(id, 'retrato.webp', '?v=1')).status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM human_files WHERE name = 'a.webp'").first<number>('n')).toBe(1);
  });

  it('una foto que se quita del paquete se puede volver a poner', async () => {
    const id = await published();
    await post(`/api/humanos/${id}/usar`);
    await save(id, 'alegre');
    expect((await publish(id, packOf(id, ['alegre']))).status).toBe(200);
    expect((await publish(id)).status).toBe(200);
    expect((await download(id, 'alegre.webp', '?v=3')).status).toBe(404);
    expect((await publish(id, packOf(id, ['alegre']))).status).toBe(200);
    expect((await download(id, 'alegre.webp', '?v=4')).bytes).toEqual(WEBP);
  });

  it('con los retratos pedidos a Higgsfield también se publica: no son una foto del rostro', async () => {
    const id = await newHuman();
    await portraits(id);
    deliver('retrato');
    expect((await look(id)).portraits.state).toBe('lista');
    await post(`/api/humanos/${id}/retrato`, { n: 1 });
    for (const p of ['base', ...ESSENTIAL] as const) await save(id, p);
    expect((await publish(id)).data).toMatchObject({ ready: true });
  });

  it('no publica si una foto cambió, llegó o se repitió después de verla', async () => {
    const id = await published();
    const { at } = await now(id);
    const packed = await saved(id, 'a.webp');
    for (const seen of [null, {}, { ...at, a: 'x' }, { ...at, a: undefined }]) expect((await publish(id, packOf(id), seen ?? {})).status).toBe(400);
    await save(id, 'a', new Uint8Array([...WEBP, 7]));
    expect((await publish(id, packOf(id), at)).error?.code).toBe('cambio_una_foto');
    const seen = (await now(id)).at;
    await save(id, 'alegre');
    expect((await publish(id, packOf(id), seen)).error?.code).toBe('cambio_una_foto');
    // Lo de los tótems sigue igual, hasta que se publica viendo lo último.
    expect(await env.DB.prepare('SELECT version FROM humans').first<number>('version')).toBe(1);
    await post(`/api/humanos/${id}/usar`);
    expect((await download(id, 'a.webp', '?v=1')).bytes).toEqual(packed);
    expect((await publish(id)).status).toBe(200);
  });

  it('dos que publican a la vez: gana una y la otra se entera', async () => {
    const id = await published();
    const results = await Promise.all([publish(id), publish(id), publish(id)]);
    const won = results.filter((r) => r.status === 200).length;
    expect(won).toBeGreaterThan(0);
    expect(results.filter((r) => r.status !== 200).every((r) => r.error!.code === 'otra_publicacion')).toBe(true);
    expect(await env.DB.prepare('SELECT version FROM humans').first<number>('version')).toBe(1 + won);
  });
});

describe('permisos y limpieza', () => {
  it('cada ruta, con cada quien', async () => {
    const id = await published();
    const supervisorOnly: [string, Call][] = [
      ['/api/boveda', {}], ['/api/boveda/higgsfield', { body: KEY }], ['/api/boveda/higgsfield', { method: 'DELETE' }], ['/api/boveda/higgsfield/probar', { method: 'POST' }],
      ['/api/humanos', {}], ['/api/humanos', { body: { persona: {} } }], ['/api/humanos/usar-3d', { method: 'POST' }],
      ...([
        ['', {}], ['', { method: 'DELETE' }], ['/retratos', { body: { cents: 3 } }], ['/retratos/1', {}], ['/retratos/1?hasta=99999999999999&firma=abc', {}], ['/retrato', { body: { n: 1 } }], ['/retrato/propio', { raw: PNG }],
        ['/fotos', { body: { photos: ['base'], cents: stillCents(1) } }], ['/fotos/a', {}], ['/fotos/a/fallo', { body: { problem: 'no' } }],
        ['/fotos/a', { raw: new FormData() }], ['/publicar', { body: { pack: packOf(id) } }], ['/usar', { method: 'POST' }],
      ] as [string, Call][]).map(([p, o]): [string, Call] => [`/api/humanos/${id}${p}`, o]),
    ];
    const before = await call(`/api/humanos/${id}`);
    for (const [path, o] of supervisorOnly) {
      for (const [who, token, status] of [['visita', '', 401], ['tótem', k.token, 403], ['asesor', agent.token, 403]] as const) {
        expect([who, o.method ?? '', path, (await raw(path, { ...o, token })).status]).toEqual([who, o.method ?? '', path, status]);
      }
    }
    for (const [path, status] of [['/api/humanos/activo', 200], [`/api/humanos/${id}/archivos/a.webp`, 404]] as const) {
      expect((await raw(path, { token: '' })).status).toBe(401);
      for (const token of [k.token, agent.token]) expect((await raw(path, { token })).status).toBe(status);
    }
    // La base se abre solo con firma: con sesión tampoco.
    for (const token of ['', k.token, agent.token, boss.token]) for (const query of ['', '?hasta=99999999999999&firma=abc']) expect((await raw(`/api/humanos/${id}/base${query}`, { token })).status).toBe(403);
    expect(await call(`/api/humanos/${id}`)).toEqual(before);
    expect(hf.orders).toEqual([]);
    expect(await call(`/api/humanos/no-existe`)).toMatchObject({ status: 404 });
  });

  it('pedir tiene freno por minuto', async () => {
    const id = await newHuman();
    const codes = [];
    await freshMinute();
    for (let i = 0; i < 25; i++) codes.push((await post(`/api/humanos/${id}/retratos`, { cents: 1 }, {})).status);
    expect(codes).not.toContain(429);
    for (let i = 0; i < 25; i++) codes.push((await call(`/api/humanos/${id}/retratos`, { body: { cents: 1 } }, env)).status);
    expect(codes).toContain(429);
  });

  it('borrar un rostro se lleva todo lo suyo', async () => {
    const id = await ready();
    await order(id, ['a']);
    await save(id, 'e');
    expect((await call(`/api/humanos/${id}`, { method: 'DELETE' })).status).toBe(200);
    for (const t of ['humans', 'human_photos', 'human_files', 'human_parts']) expect([t, await count(t)]).toEqual([t, 0]);
    expect((await call(`/api/humanos/${id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('de madrugada se van los retratos a medias y las direcciones viejas, no lo terminado', async () => {
    const id = await chosen();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call(`/api/humanos/${id}/retrato/propio`, { raw: PNG }, flaky('INSERT INTO human_parts', 1))).status).toBe(500);
    expect((await call(`/api/humanos/${id}`)).data.portraits).toMatchObject({ count: 1, chosen: 1 });
    expect((await raw(`/api/humanos/${id}/archivos/retrato`)).status).toBe(404);
    await order(id, ['base']);
    deliver('base');
    await look(id);
    await save(id, 'base');
    await order(id, ['a']);
    deliver('a');
    await look(id);
    expect(await count('human_files')).toBe(4);
    await cleanUp(env, Date.now() + 40 * 24 * 60 * 60_000);
    expect((await env.DB.prepare('SELECT name FROM human_files ORDER BY name').all<{ name: string }>()).results.map((f) => f.name)).toEqual(['base.json', 'retrato.webp', 'retrato/1']);
    expect((await env.DB.prepare('SELECT photo, url FROM human_photos ORDER BY photo').all()).results).toEqual([{ photo: 'a', url: `${CDN}a.png` }, { photo: 'base', url: null }]);
  });
});
