import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILMING, filmingCents, SHOTS, type HumanPack, type HumanProject, type HumanSummary, type ShotId } from '@ventanilla/core';
import { cleanUp } from '../src/admin.ts';
import type { Login } from '../src/auth.ts';
import { FACE } from '../src/config.ts';
import type { HiggsfieldStatus } from '../src/higgsfield.ts';
import worker from '../src/index.ts';
import { audits, installSupervisor, newKiosk, newOperator, request, type Call, type PairedKiosk } from './kit.ts';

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
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
const WEBP = new TextEncoder().encode('RIFF1234WEBPVP8 de mentira');
const file = (bytes: Uint8Array, type: string): Answer => () => new Response(bytes, { headers: { 'content-type': type, 'content-length': String(bytes.byteLength) } });
/** Un video de varios MB que no se parece a sí mismo: si se cruzan dos partes, se nota. */
const long = (size: number, seed: number): Uint8Array => {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i += 4) { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; b[i] = seed >>> 24; b[i + 1] = seed >>> 16; b[i + 2] = seed >>> 8; }
  b.set(WEBM);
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
  await env.DB.prepare('UPDATE human_takes SET checked_at = 0').run();
  return (await call(`/api/humanos/${id}`)).data;
}
const lastRequest = (n = 1): string => `pedido-${hf.orders.length - n + 1}`;

async function newHuman(name = 'Lucía'): Promise<string> {
  const r = await post('/api/humanos', { persona: { name } });
  expect(r.status).toBe(201);
  return r.data.id;
}
/** Un rostro con su retrato escogido, sin haber pedido nada. */
async function ready(name?: string): Promise<string> {
  const id = await newHuman(name);
  expect((await call(`/api/humanos/${id}/retrato/propio`, { raw: PNG })).data.portraits).toEqual({ state: 'lista', count: 1, chosen: 1 });
  return id;
}
const film = (id: string, shots: ShotId[], again?: number) => post(`/api/humanos/${id}/tomas`, { shots, cents: filmingCents(shots), again });
/** Lo que manda la consola cuando revisó una toma y no sirve. */
const reject = (id: string, shot: ShotId, at: unknown, problem: unknown = 'Movió la cabeza.') => post(`/api/humanos/${id}/tomas/${shot}/fallo`, { problem, at });
/** La base falla `times` veces con las consultas que digan eso. */
const flaky = (words: string, times: number): Env => ({ ...open, DB: new Proxy(env.DB, { get(db, name) {
  if (name === 'prepare') return (sql: string) => { if (sql.includes(words) && times-- > 0) throw new Error('D1_ERROR'); return db.prepare(sql); };
  return (Reflect.get(db, name) as (...a: unknown[]) => unknown).bind(db);
} }) });
const put = (id: string, name: string, bytes: Uint8Array, query = '', o: Call = {}) => call<{ ok: true }>(`/api/humanos/${id}/archivos/${name}${query}`, { raw: bytes, ...o });
const packOf = (id: string, clips: ShotId[] = ['reposo']): HumanPack => ({
  v: 1, id, name: 'Lucía', width: 720, height: 1280, fps: 30, poster: 'retrato.webp', eyes: [360, 460], face: [250, 330, 220, 300],
  clips: Object.fromEntries(clips.map((c) => [c, { file: `${c}.webm`, seconds: 5, head: [1, 0, 0, 1, 0, 0] }])), mouth: null,
});
const publish = (id: string, pack: unknown = packOf(id)) => post(`/api/humanos/${id}/publicar`, { pack });
async function published(name?: string): Promise<string> {
  const id = await newHuman(name);
  await put(id, 'retrato.webp', WEBP);
  await put(id, 'reposo.webm', WEBM, '?toma=reposo');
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
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(API)) return (hf.files.get(url) ?? (() => new Response('no', { status: 404 })))();
    expect(new Headers(init!.headers).get('authorization')).toBe(`Key ${KEY.id}:${KEY.secret}`);
    const path = url.slice(API.length);
    const asked = /^requests\/([\w-]+)\/status$/.exec(path)?.[1];
    if (asked) {
      hf.asked.push(asked);
      return asked.startsWith('0000') ? hf.door() : Response.json(hf.status.get(asked) ?? { status: 'queued', request_id: asked });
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
    expect(await film(id, ['reposo'])).toMatchObject({ status: 409, error: { code: 'sin_llave' } });
    expect(await post(`/api/humanos/${id}/retratos`, { cents: 3 })).toMatchObject({ status: 409, error: { code: 'sin_llave' } });
    expect(hf.orders).toEqual([]);
    expect((await call(`/api/humanos/${id}`)).data).toMatchObject({ spentCents: 0, shots: {} });
  });
});

describe('retratos', () => {
  it('se piden, se guardan apenas están y se escoge uno', async () => {
    const id = await newHuman('Marta');
    expect(await post(`/api/humanos/${id}/retratos`, { cents: 2 })).toMatchObject({ status: 409, error: { code: 'cambio_el_estimado' } });
    expect(hf.orders).toEqual([]);
    const ordered = await post(`/api/humanos/${id}/retratos`, { cents: 3 });
    expect(ordered.data).toMatchObject({ name: 'Marta', spentCents: 3, portraits: { state: 'pedida', count: 0, chosen: null } });
    expect(hf.orders).toEqual([{ path: FILMING.portrait.path, once: expect.any(String), body: expect.objectContaining({ batch_size: 4, aspect_ratio: '9:16', prompt: expect.stringContaining('fictional 34-year-old woman') }) }]);
    expect(await post(`/api/humanos/${id}/retratos`, { cents: 3 })).toMatchObject({ status: 409, error: { code: 'ya_pedida' } });

    hf.status.set('pedido-1', { status: 'in_progress' });
    expect((await look(id)).portraits.state).toBe('pedida');
    // Pesa más de una parte, y una de las cuatro llegó mal.
    const big = new Uint8Array(1_300_000).fill(7);
    big.set(PNG);
    hf.files.set(`${CDN}1.png`, file(big, 'image/png'));
    hf.files.set(`${CDN}2.png`, file(PNG, 'binary/octet-stream'));
    hf.files.set(`${CDN}3.png`, file(new TextEncoder().encode('<html>no era una imagen</html>'), 'image/png'));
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
    await post(`/api/humanos/${id}/retratos`, { cents: 3 });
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
    const id = await ready();
    for (const [bytes, status] of [[new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 415], [WEBM, 415], [new Uint8Array(0), 415], [new Uint8Array(1.5 * 1024 * 1024 + 1), 413]] as const) {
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

describe('tomas', () => {
  it('se piden con el retrato al inicio y al final, y suman lo que la persona vio', async () => {
    const id = await newHuman();
    expect(await film(id, ['reposo'])).toMatchObject({ status: 409, error: { code: 'sin_retrato' } });
    await call(`/api/humanos/${id}/retrato/propio`, { raw: PNG });
    const shots = [...SHOTS];
    for (const body of [{ shots: [], cents: 0 }, { shots: ['otra'], cents: 0 }, { shots: 'reposo', cents: 36 }]) expect((await post(`/api/humanos/${id}/tomas`, body)).status).toBe(400);
    expect(await post(`/api/humanos/${id}/tomas`, { shots, cents: 600 })).toMatchObject({ status: 409, error: { code: 'cambio_el_estimado' } });
    expect(hf.orders).toEqual([]);

    const r = await film(id, shots);
    expect(r.data.spentCents).toBe(filmingCents(shots));
    expect(await env.DB.prepare("SELECT detail FROM audit WHERE action = 'rostro.pedir' ORDER BY id DESC").first<string>('detail')).toMatch(/^607 centavos: .*habla-preocupada/);
    expect(shots.every((s) => r.data.shots[s]!.state === 'pedida')).toBe(true);
    expect(hf.orders).toHaveLength(17);
    expect(new Set(hf.orders.map((o) => o.once)).size).toBe(17);
    const mouth = hf.orders.find((o) => o.body.duration === 10)!;
    expect(mouth.path).toBe(FILMING.video.path);
    expect(mouth.body).toMatchObject({ sound: 'off', image_url: mouth.body.last_image_url });

    // Este retrato no salió de Higgsfield: la dirección es del servidor y abre solo ese, sin sesión.
    const link = new URL(mouth.body.image_url as string);
    expect(link.origin).toBe('https://api.prueba');
    const visit = (path: string) => raw(path, { token: '', origin: null });
    expect((await visit(link.pathname + link.search)).bytes).toEqual(PNG);
    expect((await visit(link.pathname)).status).toBe(401);
    expect((await visit((link.pathname + link.search).replace('retratos/1', 'retratos/2'))).status).toBe(401);
    const late = new URLSearchParams(link.search);
    late.set('hasta', String(Number(late.get('hasta')) + 1));
    expect((await visit(`${link.pathname}?${late}`)).status).toBe(401);
    vi.spyOn(Date, 'now').mockReturnValue(Number(link.searchParams.get('hasta')) + 1);
    expect((await visit(link.pathname + link.search)).status).toBe(401);
  });

  it('usa la dirección de Higgsfield mientras el retrato siga ahí', async () => {
    const id = await newHuman();
    await post(`/api/humanos/${id}/retratos`, { cents: 3 });
    hf.files.set(`${CDN}1.png`, file(PNG, 'image/png'));
    hf.status.set('pedido-1', { status: 'completed', images: [{ url: `${CDN}1.png` }] });
    await look(id);
    await post(`/api/humanos/${id}/retrato`, { n: 1 });
    await film(id, ['reposo']);
    expect(hf.orders[1]!.body.image_url).toBe(`${CDN}1.png`);
    hf.files.clear();
    await film(id, ['asiente']);
    expect(hf.orders[2]!.body.image_url).toMatch(/^https:\/\/api\.prueba\//);
  });

  it('dos clics, un reintento o dos supervisores a la vez pagan una sola vez', async () => {
    const id = await ready();
    const release = Promise.withResolvers<void>();
    hf.next.push(async () => { await release.promise; return Response.json({ request_id: 'lento' }); });
    const all = [film(id, ['reposo']), film(id, ['reposo']), film(id, ['reposo', 'habla']), film(id, ['reposo'])];
    await vi.waitFor(() => expect(hf.orders.length).toBeGreaterThan(0));
    release.resolve();
    const results = await Promise.all(all);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.status !== 200).every((r) => r.error!.code === 'ya_pedida')).toBe(true);
    const about = (await env.DB.prepare('SELECT shot FROM human_takes WHERE human_id = ?1').bind(id).all<{ shot: ShotId }>()).results.map((r) => r.shot);
    expect(hf.orders).toHaveLength(about.length);
    const { data } = await call(`/api/humanos/${id}`);
    expect(data.spentCents).toBe(36 * about.length);
    expect(await env.DB.prepare('SELECT SUM(cents) AS n FROM human_spend').first<number>('n')).toBe(data.spentCents);
    // Ya filmada, tampoco: sería pagar otra por la que nadie ha revisado.
    hf.status.set('lento', { status: 'completed', video: { url: `${CDN}reposo.mp4` } });
    expect((await look(id)).shots.reposo!.state).toBe('filmada');
    expect((await film(id, ['reposo'])).error?.code).toBe('ya_pedida');
  });

  it('una pantalla vieja no repite lo que ya está listo; a propósito, sí, y una vez', async () => {
    const id = await ready();
    await put(id, 'reposo.webm', WEBM, '?toma=reposo');
    const { at } = (await call(`/api/humanos/${id}`)).data.shots.reposo!;
    for (const [shots, again] of [[['reposo', 'habla']], [['reposo']], [['reposo'], at! - 1], [['reposo', 'habla'], at]] as [ShotId[], number?][]) {
      expect((await film(id, shots, again)).error).toMatchObject({ code: 'ya_lista', message: expect.stringContaining('En reposo') });
    }
    expect(hf.orders).toEqual([]);
    expect((await film(id, ['reposo'], at)).data.shots.reposo!.state).toBe('pedida');

    // Otra persona la repitió y ya quedó: la pantalla de esta todavía muestra la primera.
    hf.status.set('pedido-1', { status: 'completed', video: { url: `${CDN}reposo.webm` } });
    await look(id);
    await put(id, 'reposo.webm', WEBM, '?toma=reposo');
    await env.DB.prepare('UPDATE human_takes SET at = at + 5').run();
    expect((await film(id, ['reposo'], at)).error?.code).toBe('ya_lista');
    expect(hf.orders).toHaveLength(1);
  });

  it('con una toma pedida o guardada ya no se cambia el retrato; si falló, sí', async () => {
    const id = await ready();
    await call(`/api/humanos/${id}/retrato/propio`, { raw: PNG });
    await film(id, ['reposo']);
    for (const r of [await post(`/api/humanos/${id}/retrato`, { n: 1 }), await call(`/api/humanos/${id}/retrato/propio`, { raw: PNG }), await post(`/api/humanos/${id}/retratos`, { cents: 3 })]) expect(r).toMatchObject({ status: 409, error: { code: 'ya_se_filma' } });
    hf.status.set('pedido-1', { status: 'nsfw' });
    await look(id);
    expect((await post(`/api/humanos/${id}/retrato`, { n: 1 })).data.portraits.chosen).toBe(1);
  });

  it('dice qué pasó en cada caso, y solo devuelve lo que es seguro que no se cobró', async () => {
    const id = await ready();
    const later: [unknown, string, boolean][] = [
      [{ status: 'nsfw' }, 'moderación', true],
      [{ status: 'failed' }, 'no pudo hacerla', true],
      [{ status: 'canceled' }, 'Se canceló', false],
      [{ status: 'completed', video: { url: 'http://cdn.higgsfield.prueba/a.mp4' } }, 'no entregó nada', false],
      [{ status: 'completed', video: { url: 'https://10.0.0.1/a.mp4' } }, 'no entregó nada', false],
    ];
    let spent = 0;
    for (const [status, words, free] of later) {
      await film(id, ['reposo']);
      hf.status.set(lastRequest(), status);
      const p = await look(id);
      if (!free) spent += 36;
      expect(p.shots.reposo).toMatchObject({ state: 'fallo', problem: expect.stringContaining(words) });
      expect(p.spentCents).toBe(spent);
    }
    const now: [Answer, string, boolean][] = [
      [() => new Response('{}', { status: 403 }), 'créditos', true],
      [() => new Response('{}', { status: 402 }), 'créditos', true],
      [() => new Response('{}', { status: 401 }), 'Administrar, Llaves', true],
      [() => new Response('{}', { status: 429 }), 'Espere un minuto', true],
      [() => Response.json({ detail: [{ loc: ['body', 'duration'], msg: 'Input should be 5 or 10' }] }, { status: 422 }), 'Dijo: “Input should be 5 or 10”', true],
      [() => Response.json({ detail: 'bad image' }, { status: 400 }), 'bad image', true],
      [() => new Response('', { status: 502 }), 'No supimos', false],
      [() => Promise.reject(new DOMException('tarde', 'TimeoutError')), 'No supimos', false],
      [() => Response.json({ status: 'queued' }), 'No supimos', false],
    ];
    for (const [answer, words, free] of now) {
      hf.next.push(answer);
      const { data } = await film(id, ['reposo']);
      if (!free) spent += 36;
      expect(data.shots.reposo).toMatchObject({ state: 'fallo', problem: expect.stringContaining(words) });
      expect(data.spentCents).toBe(spent);
      expect(JSON.stringify(data)).not.toContain(KEY.secret);
    }
    expect(await env.DB.prepare('SELECT SUM(cents) AS n FROM human_spend').first<number>('n')).toBe(spent);
  });

  it('sin créditos no insiste con las demás', async () => {
    const id = await ready();
    hf.next.push(...Array.from({ length: 17 }, () => () => new Response('{}', { status: 403 })));
    const { data } = await film(id, [...SHOTS]);
    expect(hf.orders.length).toBeLessThanOrEqual(4);
    expect(Object.values(data.shots).every((t) => t.state === 'fallo' && t.problem!.includes('créditos'))).toBe(true);
    expect(data.spentCents).toBe(0);
  });

  it('si la base falla al anotar una, lo intenta otra vez; si no se deja, las demás siguen y esa no se pide sola', async () => {
    const id = await ready();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const shots: ShotId[] = ['reposo', 'escucha', 'habla', 'calida', 'piensa', 'alegre'];
    const lost = () => env.DB.prepare('SELECT COUNT(*) AS n FROM human_takes WHERE request_id IS NULL').first<number>('n');
    const order = (list: ShotId[], e: Env) => call(`/api/humanos/${id}/tomas`, { body: { shots: list, cents: filmingCents(list) } }, e);
    expect((await order(['boca'], flaky('SET request_id', 1))).status).toBe(200);
    expect(await lost()).toBe(0);
    hf.orders.length = 0;
    // Las cuatro primeras van a la vez: así una de ellas no logra anotarse nunca.
    expect((await order(shots, flaky('SET request_id', 9))).status).toBe(200);
    expect(hf.orders).toHaveLength(shots.length);
    expect(await lost()).toBeGreaterThan(0);
    expect(Object.values((await look(id)).shots).every((t) => t.state === 'pedida')).toBe(true);
    expect((await film(id, shots)).error?.code).toBe('ya_pedida');
  });

  it('si la base falla en cualquier paso del pedido, no se paga dos veces ni sin anotarlo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const shots: ShotId[] = ['reposo', 'habla'];
    const cents = filmingCents(shots);
    // `despues`: la base sí lo guardó, pero se perdió su respuesta.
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
      await call(`/api/humanos/${id}/tomas`, { body: { shots, cents } }, { ...open, DB });
      hit = left < 0;
      const paid = hf.orders.length;
      const noted = (await call(`/api/humanos/${id}`)).data.spentCents;
      expect(noted, `${when} ${n}`).toBeGreaterThanOrEqual(paid === 0 ? 0 : cents);
      await film(id, shots);
      expect(hf.orders.length, `${when} ${n}`).toBeLessThanOrEqual(shots.length);
      await call(`/api/humanos/${id}`, { method: 'DELETE' });
    }
  });

  it('lo que Higgsfield contesta se repite sin la llave', async () => {
    const id = await ready();
    hf.next.push(() => Response.json({ detail: `Bad header: Key ${KEY.id}:${KEY.secret}` }, { status: 400 }));
    const { data } = await film(id, ['reposo']);
    expect(data.shots.reposo!.problem).toContain('Bad header');
    expect(JSON.stringify(data)).not.toContain(KEY.secret);
    expect(JSON.stringify(data)).not.toContain(KEY.id);
  });

  it('si no es seguro que no cobró, no devuelve la cuenta', async () => {
    const id = await ready();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const status of [408, 409]) {
      hf.next.push(() => new Response('{}', { status }));
      expect((await film(id, ['reposo'])).data.shots.reposo).toMatchObject({ state: 'fallo', problem: expect.stringContaining('No supimos') });
    }
    expect((await call(`/api/humanos/${id}`)).data.spentCents).toBe(2 * filmingCents(['reposo']));
  });

  it('si junto al video viene una imagen, la toma es el video', async () => {
    const id = await ready();
    await film(id, ['reposo', 'habla']);
    hf.status.set('pedido-1', { status: 'completed', images: [{ url: `${CDN}vista.png` }], video: { url: `${CDN}reposo.webm` } });
    hf.status.set('pedido-2', { status: 'completed', images: [{ url: `${CDN}vista.png` }] });
    hf.files.set(`${CDN}reposo.webm`, file(WEBM, 'video/webm'));
    const { shots } = await look(id);
    expect([shots.reposo!.state, shots.habla!.state].sort()).toEqual(['fallo', 'filmada']);
    const shot = shots.reposo!.state === 'filmada' ? 'reposo' : 'habla';
    expect((await raw(`/api/humanos/${id}/tomas/${shot}`)).status).toBe(200);
  });

  it('un pedido que quedó sin respuesta, o que nunca termina, no se queda pedido para siempre', async () => {
    const id = await ready();
    await film(id, ['reposo', 'habla']);
    await env.DB.prepare("UPDATE human_takes SET request_id = NULL WHERE shot = 'reposo'").run();
    expect((await look(id)).shots.reposo!.state).toBe('pedida');
    const t = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(t + 25 * 60 * 60_000);
    await env.DB.prepare('UPDATE operator_sessions SET expires_at = expires_at + 864000000').run();
    const { shots, spentCents } = await look(id);
    expect(shots.reposo).toMatchObject({ state: 'fallo', problem: expect.stringContaining('No supimos') });
    expect(shots.habla).toMatchObject({ state: 'fallo', problem: expect.stringContaining('más de un día') });
    expect(spentCents).toBe(filmingCents(['reposo', 'habla']));
  });

  it('pregunta cada pocos segundos, no en cada visita, y avisa si la llave dejó de servir', async () => {
    const id = await ready();
    await film(id, ['reposo']);
    await call(`/api/humanos/${id}`);
    expect(hf.asked).toEqual([]);
    await env.DB.prepare('UPDATE human_takes SET checked_at = 0').run();
    await Promise.all([call(`/api/humanos/${id}`), call(`/api/humanos/${id}`)]);
    expect(hf.asked).toEqual(['pedido-1']);
    await call('/api/boveda/higgsfield', { method: 'DELETE' });
    expect((await look(id)).shots.reposo).toMatchObject({ state: 'pedida', problem: expect.stringContaining('Llaves') });
    await post('/api/boveda/higgsfield', KEY);
    expect((await look(id)).shots.reposo!.problem).toBeUndefined();
  });

  it('hay un tope por rostro y otro por día, y borrar no devuelve cupo', async () => {
    const id = await ready();
    await env.DB.prepare('UPDATE humans SET spent_cents = ?2 WHERE id = ?1').bind(id, FACE.centsEach - 35).run();
    expect(await film(id, ['reposo'])).toMatchObject({ status: 429, error: { code: 'tope_del_rostro' } });
    const other = await ready();
    await film(other, ['reposo']);
    await env.DB.prepare('UPDATE human_spend SET cents = ?1').bind(FACE.centsDay - 35).run();
    await call(`/api/humanos/${other}`, { method: 'DELETE' });
    expect(await film(await ready(), ['reposo'])).toMatchObject({ status: 429, error: { code: 'tope_del_dia' } });
    expect(hf.orders).toHaveLength(1);
  });

  it('el video pasa por el servidor, y solo si es un video', async () => {
    const id = await ready();
    const get = () => raw(`/api/humanos/${id}/tomas/reposo`);
    expect((await get()).status).toBe(404);
    expect((await raw(`/api/humanos/${id}/tomas/otra`)).status).toBe(404);
    await film(id, ['reposo']);
    const video = long(300_001, 5);
    const url = `${CDN}reposo.webm`;
    hf.status.set('pedido-1', { status: 'completed', video: { url } });
    hf.files.set(url, file(video, 'video/webm'));
    expect((await look(id)).shots.reposo!.state).toBe('filmada');
    const r = await get();
    expect([r.status, r.headers.get('content-type'), r.headers.get('content-length')]).toEqual([200, 'video/webm', '300001']);
    expect(r.bytes).toEqual(video);
    // Sin tamaño anunciado también.
    hf.files.set(url, () => new Response(new Response(video).body, { headers: { 'content-type': 'video/webm' } }));
    expect((await get()).bytes).toEqual(video);

    hf.files.set(url, () => new Response('', { status: 500 }));
    expect((await get()).status).toBe(503);
    expect((await call(`/api/humanos/${id}`)).data.shots.reposo!.state).toBe('filmada');
    for (const bad of [
      () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
      () => new Response(video, { headers: { 'content-type': 'video/webm', 'content-length': String(900 * 1024 * 1024) } }),
      () => Response.redirect('http://cdn.higgsfield.prueba/otro.webm'),
      () => Response.redirect('https://169.254.169.254/latest'),
      () => Response.redirect(url),
      () => new Response('', { status: 403 }),
    ]) {
      await env.DB.prepare("UPDATE human_takes SET state = 'filmada'").run();
      hf.files.set(url, bad);
      expect((await get()).status).toBeGreaterThanOrEqual(404);
      expect((await call(`/api/humanos/${id}`)).data.shots.reposo!.state).toBe('fallo');
    }
  });

  it('la consola puede decir que una toma no sirve, pero solo la que revisó', async () => {
    const id = await ready();
    expect((await reject(id, 'reposo', 1)).status).toBe(409);
    await film(id, ['reposo']);
    hf.status.set('pedido-1', { status: 'completed', video: { url: `${CDN}reposo.webm` } });
    const { at } = (await look(id)).shots.reposo!;
    expect((await reject(id, 'reposo', at, '')).status).toBe(400);
    for (const other of [undefined, at! - 1, String(at)]) expect((await reject(id, 'reposo', other)).status).toBe(409);
    expect((await reject(id, 'reposo', at, 'Movió la\u0000 cabeza.')).data.shots.reposo).toMatchObject({ state: 'fallo', problem: 'Movió la cabeza.' });
  });

  it('una consola que la descarta tarde no daña la que otra ya guardó', async () => {
    const id = await ready();
    await film(id, ['reposo']);
    hf.status.set('pedido-1', { status: 'completed', video: { url: `${CDN}reposo.webm` } });
    const { at } = (await look(id)).shots.reposo!;
    await put(id, 'reposo.webm', WEBM, '?toma=reposo');
    expect((await reject(id, 'reposo', at)).error?.code).toBe('sin_toma');
    expect((await call(`/api/humanos/${id}`)).data.shots.reposo!.state).toBe('lista');
  });
});

describe('archivos', () => {
  const MB = 1024 * 1024;
  const parts = (b: Uint8Array): Uint8Array[] => Array.from({ length: Math.ceil(b.length / MB) }, (_, i) => b.slice(i * MB, (i + 1) * MB));
  const read = async (id: string, name = 'reposo.webm') => (await raw(`/api/humanos/${id}/archivos/${name}`)).bytes;

  it('llega por partes, en cualquier orden, y la toma queda lista con la última', async () => {
    const id = await newHuman();
    const video = long(3 * MB + 17, 1);
    const [a, b, c, d] = parts(video) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    const send = (n: number, x: Uint8Array) => put(id, 'reposo.webm', x, `?parte=${n}&de=4&toma=reposo`);
    await Promise.all([send(3, c), send(1, a)]);
    await send(3, c);
    await send(4, d);
    expect((await call(`/api/humanos/${id}`)).data.shots).toEqual({});
    expect((await raw(`/api/humanos/${id}/archivos/reposo.webm`)).status).toBe(404);
    expect(await publish(id)).toMatchObject({ status: 409, error: { code: 'faltan_archivos' } });
    expect((await send(2, b)).data).toEqual({ ok: true });
    expect((await call(`/api/humanos/${id}`)).data.shots.reposo).toEqual({ state: 'lista', at: expect.any(Number) });
    const r = await raw(`/api/humanos/${id}/archivos/reposo.webm`);
    expect([r.headers.get('content-type'), r.headers.get('content-length')]).toEqual(['video/webm', String(video.length)]);
    expect(r.bytes).toEqual(video);
  });

  it('repetir la última parte no contamina la subida siguiente', async () => {
    const id = await newHuman();
    const send = async (video: Uint8Array, only?: number) => { for (const [i, p] of parts(video).entries()) if (only === undefined || only === i + 1) expect((await put(id, 'reposo.webm', p, `?parte=${i + 1}&de=3`)).status).toBe(200); };
    const [one, two] = [long(2 * MB + 50, 1), long(2 * MB + 50, 2)];
    await send(one);
    await send(one, 3);
    expect(await count('human_files')).toBe(1);
    await send(two);
    expect(await read(id)).toEqual(two);
    expect(await count('human_files')).toBe(1);
    expect(await count('human_parts')).toBe(3);
  });

  it('la última parte repetida mientras la primera todavía se guarda tampoco', async () => {
    const id = await newHuman();
    const a = long(1_200_000, 1);
    await put(id, 'reposo.webm', a.slice(0, 1 << 20), '?parte=1&de=2&toma=reposo');
    const last = () => put(id, 'reposo.webm', a.slice(1 << 20), '?parte=2&de=2&toma=reposo');
    expect((await Promise.all([last(), last(), last()])).map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM human_files WHERE size IS NULL').first<number>('n')).toBe(0);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM human_files').first<number>('n')).toBe(1);
    const b = long(1_200_000, 2);
    await put(id, 'reposo.webm', b.slice(0, 1 << 20), '?parte=1&de=2&toma=reposo');
    expect((await raw(`/api/humanos/${id}/archivos/reposo.webm`)).bytes).toEqual(a);
  });

  it('dos consolas a la vez, o un intento viejo a medias, no se mezclan', async () => {
    const id = await newHuman();
    const login = await call<Login>('/api/asesores', { body: { user: 'otra', name: 'Otra', title: 'Supervisora', role: 'supervisor', key: 'a'.repeat(64) } });
    expect(login.status).toBe(201);
    const other = (await call<Login>('/api/sesion', { token: '', body: { user: 'otra', key: 'a'.repeat(64) } })).data.token;
    const [one, two] = [parts(long(MB + 9, 1)), parts(long(MB + 9, 2))];
    await put(id, 'reposo.webm', one[0]!, '?parte=1&de=2');
    await put(id, 'reposo.webm', two[0]!, '?parte=1&de=2', { token: other });
    await put(id, 'reposo.webm', one[1]!, '?parte=2&de=2');
    expect(await read(id)).toEqual(long(MB + 9, 1));
    await put(id, 'reposo.webm', two[1]!, '?parte=2&de=2', { token: other });
    expect(await read(id)).toEqual(long(MB + 9, 2));
    expect(await count('human_files')).toBe(1);

    await put(id, 'habla.webm', one[1]!, '?parte=3&de=3');
    await env.DB.prepare("UPDATE human_files SET touched_at = touched_at - 3600000 WHERE name = 'habla.webm'").run();
    const three = long(2 * MB + 9, 3);
    for (const [i, p] of parts(three).entries()) await put(id, 'habla.webm', p, `?parte=${i + 1}&de=3`);
    expect(await read(id, 'habla.webm')).toEqual(three);
  });

  it('no acepta nombres raros, partes imposibles, archivos enormes ni otra cosa con ese nombre', async () => {
    const id = await newHuman();
    const cases: [string, Uint8Array, string, number][] = [
      ['reposo.html', WEBM, '', 400], ['..%2Freposo.webm', WEBM, '', 400], ['retrato%2F1', PNG, '', 400], ['REPOSO.webm', WEBM, '', 400],
      ['reposo.webm', WEBM, '?parte=0&de=1', 400], ['reposo.webm', WEBM, '?parte=3&de=2', 400], ['reposo.webm', WEBM, '?parte=x&de=2', 400], ['reposo.webm', WEBM, '?parte=1.5&de=2', 400],
      ['reposo.webm', WEBM, '?toma=otra', 400], ['reposo.webm', new Uint8Array(0), '', 400],
      ['reposo.webm', WEBM, '?parte=1&de=13', 413], ['reposo.webm', new Uint8Array(MB + 1), '', 413],
      ['reposo.webm', new TextEncoder().encode('<html><script>'), '', 415], ['reposo.webm', WEBP, '', 415], ['retrato.webp', PNG, '', 415], ['reposo.mp4', WEBM, '', 415], ['reposo.json', WEBM, '', 415],
    ];
    for (const [name, bytes, query, status] of cases) expect([name + query, (await put(id, name, bytes, query)).status]).toEqual([name + query, status]);
    expect(await count('human_files')).toBe(0);
    expect((await put('no-existe', 'reposo.webm', WEBM)).status).toBe(404);
    expect((await put(id, 'reposo.json', new TextEncoder().encode('{"v":1}'))).status).toBe(200);
    await env.DB.prepare('UPDATE human_parts SET size = ?1').bind(FACE.storedBytes).run();
    expect((await put(id, 'habla.webm', WEBM)).status).toBe(413);
  });

  it('no pisa una toma que Higgsfield está filmando', async () => {
    const id = await ready();
    await film(id, ['reposo']);
    expect(await put(id, 'reposo.webm', WEBM, '?toma=reposo')).toMatchObject({ status: 409, error: { code: 'toma_en_camino' } });
  });
});

describe('publicar y usar', () => {
  type Active = { pack: HumanPack | null; version: number };
  const active = (o: Call = {}) => raw('/api/humanos/activo', { token: k.token, ...o });
  const seen = async (): Promise<Active> => JSON.parse(new TextDecoder().decode((await active()).bytes)) as Active;
  const download = (id: string, name: string, query = '', o: Call = {}) => raw(`/api/humanos/${id}/archivos/${name}${query}`, { token: k.token, ...o });

  it('revisa el paquete y que cada archivo esté completo', async () => {
    const id = await newHuman();
    await put(id, 'reposo.webm', WEBM);
    expect((await publish(id)).error).toMatchObject({ code: 'faltan_archivos', message: expect.stringContaining('retrato.webp') });
    await put(id, 'retrato.webp', WEBP);
    for (const pack of [null, {}, { ...packOf(id), id: 'otro' }, { ...packOf(id), clips: {} }, { ...packOf(id), poster: '../otro.webp' }, { ...packOf(id), v: 2 }]) expect((await publish(id, pack)).status).toBe(400);
    expect((await post(`/api/humanos/${id}/usar`)).error?.code).toBe('sin_publicar');
    await env.DB.prepare('UPDATE human_files SET size = ?1').bind(FACE.packBytes).run();
    expect((await publish(id)).status).toBe(413);
    await env.DB.prepare('UPDATE human_files SET size = 14').run();
    expect((await publish(id, { ...packOf(id), sobra: 'algo' })).data).toMatchObject({ ready: true, active: false });
    expect(await env.DB.prepare('SELECT pack FROM humans').first<string>('pack')).not.toContain('sobra');
  });

  it('el tótem ve el que está en uso, y solo ese', async () => {
    expect(await seen()).toEqual({ pack: null, version: 0 });
    const [one, two] = [await published('Marta'), await published('Rosa')];
    expect((await download(one, 'reposo.webm')).status).toBe(404);
    const used = await post<{ humanos: HumanSummary[] }>(`/api/humanos/${one}/usar`);
    expect(used.data.humanos.map((h) => [h.name, h.active])).toEqual([['Rosa', false], ['Marta', true]]);
    expect(await seen()).toEqual({ pack: packOf(one), version: 1 });
    const r = await download(one, 'reposo.webm', '?v=1');
    expect([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')]).toEqual([200, 'video/webm', 'private, max-age=31536000, immutable', 'nosniff']);
    expect(r.bytes).toEqual(WEBM);
    const again = await download(one, 'reposo.webm', '?v=1', { headers: { 'if-none-match': r.headers.get('etag')! } });
    expect([again.status, again.bytes.length]).toEqual([304, 0]);
    expect((await download(two, 'reposo.webm', '?v=1')).status).toBe(404);
    expect((await download(two, 'reposo.webm', '?v=1', { token: agent.token })).status).toBe(404);
    expect((await download(two, 'reposo.webm', '?v=1', { token: boss.token })).status).toBe(200);
    expect((await download(one, 'reposo.webm', '?v=1', { token: agent.token })).status).toBe(200);
    expect((await download(one, 'otro.webm', '?v=1')).status).toBe(404);

    await post(`/api/humanos/${two}/usar`);
    expect((await seen()).pack!.id).toBe(two);
    expect((await download(one, 'reposo.webm', '?v=1')).status).toBe(404);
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
    await put(id, 'reposo.webm', next);
    expect((await download(id, 'reposo.webm', '?v=1')).bytes).toEqual(WEBM);
    const draft = await raw(`/api/humanos/${id}/archivos/reposo.webm?v=a1b2c3`);
    expect(draft.bytes).toEqual(next);
    expect(draft.headers.get('cache-control')).toBe('private, no-cache');
    // Una versión que todavía no existe tampoco: el equipo la guardaría para siempre.
    expect((await download(id, 'reposo.webm', '?v=2')).status).toBe(409);
    await publish(id);
    expect((await seen()).version).toBe(2);
    const old = await call(`/api/humanos/${id}/archivos/reposo.webm?v=1`, { token: k.token });
    expect(old).toMatchObject({ status: 409, error: { code: 'cambio_el_rostro' } });
    expect((await download(id, 'reposo.webm', '?v=2')).bytes).toEqual(next);
    // Lo que no cambió sigue sirviendo con la versión anterior.
    expect((await download(id, 'retrato.webp', '?v=1')).status).toBe(200);
    expect(await count('human_files')).toBe(2);
  });

  it('una toma que se quita del paquete se puede volver a poner', async () => {
    const id = await published();
    await post(`/api/humanos/${id}/usar`);
    await put(id, 'saluda.webm', WEBM, '?toma=saluda');
    expect((await publish(id, packOf(id, ['reposo', 'saluda']))).status).toBe(200);
    expect((await publish(id)).status).toBe(200);
    expect((await download(id, 'saluda.webm', '?v=3')).status).toBe(404);
    expect((await publish(id, packOf(id, ['reposo', 'saluda']))).status).toBe(200);
    expect((await download(id, 'saluda.webm', '?v=4')).bytes).toEqual(WEBM);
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
        ['/tomas', { body: { shots: ['reposo'], cents: 36 } }], ['/tomas/reposo', {}], ['/tomas/reposo/fallo', { body: { problem: 'no' } }],
        ['/archivos/reposo.webm', { raw: WEBM }], ['/publicar', { body: { pack: packOf(id) } }], ['/usar', { method: 'POST' }],
      ] as [string, Call][]).map(([p, o]): [string, Call] => [`/api/humanos/${id}${p}`, o]),
    ];
    const before = await call(`/api/humanos/${id}`);
    for (const [path, o] of supervisorOnly) {
      for (const [who, token, status] of [['visita', '', 401], ['tótem', k.token, 403], ['asesor', agent.token, 403]] as const) {
        expect([who, o.method ?? '', path, (await raw(path, { ...o, token })).status]).toEqual([who, o.method ?? '', path, status]);
      }
    }
    for (const [path, status] of [['/api/humanos/activo', 200], [`/api/humanos/${id}/archivos/reposo.webm`, 404]] as const) {
      expect((await raw(path, { token: '' })).status).toBe(401);
      for (const token of [k.token, agent.token]) expect((await raw(path, { token })).status).toBe(status);
    }
    expect(await call(`/api/humanos/${id}`)).toEqual(before);
    expect(hf.orders).toEqual([]);
    expect(await call(`/api/humanos/no-existe`)).toMatchObject({ status: 404 });
  });

  it('pedir tiene freno por minuto', async () => {
    const id = await newHuman();
    const codes = [];
    for (let i = 0; i < 25; i++) codes.push((await post(`/api/humanos/${id}/retratos`, { cents: 1 }, {})).status);
    expect(codes).not.toContain(429);
    for (let i = 0; i < 25; i++) codes.push((await call(`/api/humanos/${id}/retratos`, { body: { cents: 1 } }, env)).status);
    expect(codes).toContain(429);
  });

  it('borrar un rostro se lleva todo lo suyo', async () => {
    const id = await ready();
    await film(id, ['habla']);
    await put(id, 'reposo.webm', WEBM, '?toma=reposo');
    await put(id, 'a-medias.webm', WEBM, '?parte=1&de=2');
    expect((await call(`/api/humanos/${id}`, { method: 'DELETE' })).status).toBe(200);
    for (const t of ['humans', 'human_takes', 'human_files', 'human_parts']) expect([t, await count(t)]).toEqual([t, 0]);
    expect((await call(`/api/humanos/${id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('de madrugada se van las subidas a medias, no lo terminado', async () => {
    const id = await published();
    await put(id, 'habla.webm', WEBM, '?parte=1&de=2');
    await put(id, 'escucha.webm', WEBM, '?toma=escucha');
    await film((await ready()), ['habla']);
    await env.DB.prepare("UPDATE human_takes SET state = 'filmada', url = ?1").bind(`${CDN}a.mp4`).run();
    await env.DB.prepare("UPDATE human_takes SET state = 'lista' WHERE shot = 'escucha'").run();
    await cleanUp(env, Date.now() + 40 * 24 * 60 * 60_000);
    expect((await env.DB.prepare('SELECT name FROM human_files WHERE human_id = ?1 ORDER BY name').bind(id).all<{ name: string }>()).results.map((f) => f.name)).toEqual(['escucha.webm', 'reposo.webm', 'retrato.webp']);
    expect((await env.DB.prepare('SELECT shot, url IS NULL AS clean FROM human_takes ORDER BY shot').all<{ shot: string; clean: number }>()).results).toEqual([{ shot: 'escucha', clean: 1 }, { shot: 'habla', clean: 0 }, { shot: 'reposo', clean: 0 }]);
  });
});
