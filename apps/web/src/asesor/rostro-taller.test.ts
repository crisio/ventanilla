import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_PERSONA, PHOTOS, stillCents, STILLS, type HumanPack, type HumanProject, type PhotoId, type StillId, type TakeStatus } from '@ventanilla/core';

/** Un servidor y un revisor de mentira: aquí se prueba qué se pide, qué se paga y qué pasa con lo que ya se pagó. */
const verdicts: Partial<Record<StillId, string>> = {};
let looked: string[];
const FACE = { points: [[1, 2, 3]], eyes: [1, 1], face: [1, 1, 1, 1], crop: [0, 0, 9, 9], scale: 1, skin: [[1, 1, 1]] };
const studio = {
  portrait: async () => {
    looked.push('base');
    if (verdicts.base) throw new Error(verdicts.base);
    return { ...FACE, poster: new Blob(['base revisada'], { type: 'image/webp' }) };
  },
  photo: async (ref: typeof FACE, id: PhotoId) => {
    looked.push(id);
    expect(ref.points).toEqual(FACE.points);
    if (verdicts[id]) throw new Error(verdicts[id]);
    return { blob: new Blob([`${id} revisada`], { type: 'image/webp' }), problems: [], photo: { file: `${id}.webp`, points: [1, 2] } };
  },
  close: () => undefined,
};
vi.mock('../humano/process.ts', () => ({ Studio: { open: async () => studio }, assemble: (id: string, name: string, ref: typeof FACE, photos: HumanPack['photos']) => ({ id, name, points: ref.points, photos }) }));
// Se leen al cargar el módulo.
const storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
Object.assign(globalThis, { window: globalThis, location: new URL('http://x/asesor/'), localStorage: storage, sessionStorage: storage });
const { Taller } = await import('./rostro-taller.ts');

let photos: Partial<Record<StillId, TakeStatus>>;
let files: Map<string, Blob>;
let log: string[];
let orders: { photos: StillId[]; cents: number; again?: number }[];
/** Lo que otra persona hace, o lo que falla, justo cuando el servidor atiende esa ruta. */
let meanwhile: Record<string, () => Response | void>;
let clock: number;
const project = (): HumanProject => ({ id: 'h1', name: 'Lucía', createdAt: 0, ready: false, active: false, persona: DEFAULT_PERSONA, spentCents: 0, portraits: { state: 'lista', count: 1, chosen: 1 }, photos: structuredClone(photos) });
const refuse = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });
const image = (text: string) => new Response(text, { headers: { 'content-type': 'image/png' } });

async function server(input: unknown, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://x');
  const path = url.pathname.split('/api/humanos/h1')[1]!;
  const post = init?.method === 'POST' || init?.body !== undefined;
  if (post) log.push(path + url.search);
  const instead = meanwhile[path]?.();
  delete meanwhile[path];
  if (instead) return instead;
  if (path === '' || path === '/publicar') return Response.json(project());
  if (path.startsWith('/retratos/')) return image('retrato');
  if (path === '/fotos') {
    const order = JSON.parse(init!.body as string) as (typeof orders)[number];
    orders.push(order);
    if (order.photos.includes('base') ? order.photos.length > 1 : photos.base?.state !== 'lista') return refuse(409, 'sin_base');
    for (const id of order.photos) photos[id] = { state: 'pedida', at: ++clock };
    return Response.json(project());
  }
  const bad = /^\/fotos\/(.+)\/fallo$/.exec(path)?.[1] as StillId | undefined;
  if (bad) {
    const { at, problem } = JSON.parse(init!.body as string) as { at: number; problem: string };
    if (photos[bad]?.state !== 'hecha' || photos[bad].at !== at) return refuse(409, 'sin_foto');
    photos[bad] = { state: 'fallo', at: ++clock, problem };
    return Response.json(project());
  }
  if (path.startsWith('/fotos/')) return image(`foto de ${path}`);
  const name = path.slice('/archivos/'.length);
  if (!post) return files.has(name) ? new Response(files.get(name)) : refuse(404, 'no_encontrado');
  files.set(name, init!.body as Blob);
  const id = url.searchParams.get('foto') as StillId | null;
  if (id) photos[id] = { state: 'lista', at: ++clock };
  return Response.json({ ok: true });
}

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((x) => x.toString(16).padStart(2, '0')).join('');
const save = (id: StillId, kept: object) => files.set(`${id}.json`, new Blob([JSON.stringify(kept)]));
/** La base como quedó guardada en otra visita. */
async function savedBase() {
  photos.base = { state: 'lista', at: 1 };
  files.set('retrato.webp', new Blob(['base']));
  save('base', { v: 1, sha: await sha('base'), problems: [], portrait: FACE });
}
const png = (text = 'mía') => new Blob([text], { type: 'image/png' });

let t: InstanceType<typeof Taller>;
const open = () => { t = new Taller('ficha', project()); };
const idle = () => vi.waitFor(() => { expect(t.work.value).toBeNull(); expect(t.local.value.size).toBe(0); });
beforeEach(() => {
  for (const k of Object.keys(verdicts)) delete verdicts[k as StillId];
  [photos, files, log, orders, looked, meanwhile, clock] = [{}, new Map(), [], [], [], {}, 100];
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  for (const f of ['addEventListener', 'removeEventListener']) vi.stubGlobal(f, () => undefined);
  vi.stubGlobal('fetch', vi.fn(server));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  t.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('confirmadas las 13, pide la base y, ya guardada, las otras 12 una sola vez', async () => {
  open();
  await t.order(STILLS);
  expect(orders).toEqual([{ photos: ['base'], cents: stillCents(1) }]);
  expect(t.rest.value).toEqual(PHOTOS);
  photos.base = { state: 'hecha', at: 7 };
  await t.refresh();
  await vi.waitFor(() => expect(orders).toHaveLength(2));
  expect(orders[1]).toEqual({ photos: [...PHOTOS], cents: stillCents(PHOTOS.length) });
  // Primero la imagen y luego sus medidas: solo esta segunda la deja lista.
  expect(log.filter((l) => l.startsWith('/archivos'))).toEqual(['/archivos/retrato.webp', '/archivos/base.json?foto=base']);
  await t.refresh();
  await idle();
  expect([orders.length, t.rest.value]).toEqual([2, []]);
});

it('si la base no sirve o el segundo pedido falla, no se vuelve a pagar solo', async () => {
  open();
  await t.order(STILLS);
  verdicts.base = 'En el retrato la boca está abierta: los labios deben estar juntos.';
  photos.base = { state: 'hecha', at: 7 };
  await t.refresh();
  await vi.waitFor(() => expect(photos.base).toMatchObject({ state: 'fallo', problem: verdicts.base }));
  await vi.waitFor(() => expect(t.rest.value).toEqual([]));
  expect(orders).toHaveLength(1);

  delete verdicts.base;
  await t.order(STILLS);
  photos.base = { state: 'hecha', at: 8 };
  let cut = 0;
  meanwhile['/fotos'] = () => { cut++; return refuse(502, 'higgsfield'); };
  await t.refresh();
  await vi.waitFor(() => expect(t.stuck.value).toBeTruthy());
  t.retry();
  await t.refresh();
  expect([cut, orders.length, t.rest.value]).toEqual([1, 2, []]);
});

it('al volver otro día no pide nada solo, y la base se arma sin buscarle la cara otra vez', async () => {
  await savedBase();
  photos.a = { state: 'hecha', at: 2 };
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  await idle();
  expect([looked, orders]).toEqual([['a'], []]);
  expect(await t.pack()).toMatchObject({ points: FACE.points, photos: { a: { file: 'a.webp' } } });
});

it('la que este navegador no puede revisar no se descarta ni detiene a las demás', async () => {
  await savedBase();
  Object.assign(photos, { alegre: { state: 'hecha', at: 1 }, a: { state: 'hecha', at: 2 }, e: { state: 'hecha', at: 3 } });
  verdicts.alegre = 'Este navegador no guarda imágenes WebP: use Chrome.';
  open();
  await vi.waitFor(() => expect([photos.a?.state, photos.e?.state]).toEqual(['lista', 'lista']));
  await vi.waitFor(() => expect(t.trouble.value.alegre).toBe(verdicts.alegre));
  await idle();
  expect([photos.alegre, t.stuck.value]).toEqual([{ state: 'hecha', at: 1 }, null]);
  // «Revisarla otra vez».
  delete verdicts.alegre;
  t.retry();
  await vi.waitFor(() => expect(t.kept.value.alegre).toBeDefined());
  expect(t.trouble.value.alegre).toBeUndefined();
});

it('una mala se descarta; si otra consola ya la guardó, vale la de ella', async () => {
  await savedBase();
  Object.assign(photos, { a: { state: 'hecha', at: 2 }, e: { state: 'hecha', at: 3 } });
  verdicts.a = verdicts.e = 'No se ve ninguna cara.';
  save('e', { v: 1, sha: 'x', problems: [], photo: { file: 'e.webp', points: [] } });
  meanwhile['/fotos/e/fallo'] = () => { photos.e = { state: 'lista', at: 50 }; };
  open();
  await vi.waitFor(() => expect(t.kept.value.e).toBeDefined());
  expect(photos.a).toMatchObject({ state: 'fallo', problem: verdicts.a });
  expect([photos.e?.state, t.stuck.value]).toEqual(['lista', null]);
});

it('a mano, las que llegan antes que la base la esperan', async () => {
  open();
  t.bring('a', png());
  await new Promise((r) => setTimeout(r, 20));
  expect([looked, [...t.local.value.keys()]]).toEqual([[], ['a']]);
  await t.asIs();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  expect([looked, orders]).toEqual([['base', 'a'], []]);
  // Ya hay una que salió de ella.
  t.bring('base', png('otra'));
  expect(t.trouble.value.base).toContain('ya no se cambia');
  expect(looked).toEqual(['base', 'a']);
});

it('otra base en vez de la que entregó Higgsfield: primero se descarta aquella', async () => {
  verdicts.base = 'Este navegador no puede revisarla.';
  photos.base = { state: 'hecha', at: 5 };
  open();
  await vi.waitFor(() => expect(t.skipped.value.get('base')).toBe(5));
  await idle();
  delete verdicts.base;
  t.bring('base', png());
  await vi.waitFor(() => expect(t.kept.value.base).toBeDefined());
  // Si no, las demás saldrían de la imagen que nadie quiso.
  expect(log).toEqual(['/fotos/base/fallo', '/archivos/retrato.webp', '/archivos/base.json?foto=base']);
});

it('una traída de afuera que no sirve no toca la que ya había', async () => {
  await savedBase();
  photos.a = { state: 'lista', at: 2 };
  save('a', { v: 1, sha: 'x', problems: [], photo: { file: 'a.webp', points: [] } });
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  verdicts.a = 'Hay más de una cara.';
  t.bring('a', png());
  await vi.waitFor(() => expect(t.trouble.value.a).toBe(verdicts.a));
  await idle();
  expect([t.kept.value.a?.sha, photos.a, log]).toEqual(['x', { state: 'lista', at: 2 }, []]);
});

it('no publica con las medidas de una foto que otra persona ya cambió', async () => {
  await savedBase();
  photos.a = { state: 'hecha', at: 3 };
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  await idle();
  const pack = await t.pack();
  photos.a = { state: 'lista', at: 900 };
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_foto' });
  expect(log).not.toContain('/publicar');
  // Al volver a verla ya se puede, pero no con el paquete de antes.
  save('a', { ...t.kept.value.a, photo: { file: 'a.webp', points: [9, 9] } });
  await t.refresh();
  await vi.waitFor(() => expect(t.kept.value.a?.photo?.points).toEqual([9, 9]));
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_foto' });
  await t.publish(await t.pack());
  expect(log.at(-1)).toBe('/publicar');
});

it('la que la persona no quiere usar no va en el paquete, y se puede devolver', async () => {
  await savedBase();
  photos.sonrisa = { state: 'hecha', at: 3 };
  open();
  await vi.waitFor(() => expect(t.kept.value.sonrisa).toBeDefined());
  await idle();
  await t.setOff('sonrisa', true);
  expect((await t.pack()).photos).toEqual({});
  await t.setOff('sonrisa', false);
  expect(Object.keys((await t.pack()).photos)).toEqual(['sonrisa']);
});
