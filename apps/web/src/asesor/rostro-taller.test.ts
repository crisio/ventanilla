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
  close: () => { opened--; },
};
let opened: number;
vi.mock('../humano/process.ts', () => ({ Studio: { open: async () => { opened++; return studio; } }, assemble: (id: string, name: string, ref: typeof FACE, photos: HumanPack['photos']) => ({ id, name, points: ref.points, photos }) }));
let webp: boolean;
vi.mock('./rostro-imagen.ts', () => ({ savesWebp: async () => webp }));
// Se leen al cargar el módulo.
const storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
Object.assign(globalThis, { window: globalThis, location: new URL('http://x/asesor/'), localStorage: storage, sessionStorage: storage });
const { Taller } = await import('./rostro-taller.ts');

let photos: Partial<Record<StillId, TakeStatus>>;
let files: Map<string, Blob>;
let log: string[];
let orders: { photos: StillId[]; cents: number; seen: Partial<Record<StillId, number>> }[];
let chosen: number;
/** Lo que otra persona hace, o lo que falla, justo cuando el servidor atiende esa ruta. */
let meanwhile: Record<string, () => Response | void | Promise<Response | void>>;
let clock: number;
const project = (): HumanProject => ({ id: 'h1', name: 'Lucía', createdAt: 0, ready: false, active: false, persona: DEFAULT_PERSONA, spentCents: 0, portraits: { state: 'lista', count: 1, chosen }, photos: structuredClone(photos) });
const refuse = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });
const image = (text: string) => new Response(text, { headers: { 'content-type': 'image/png' } });

async function server(input: unknown, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://x');
  const path = url.pathname.split('/api/humanos/h1')[1]!;
  const post = init?.method === 'POST' || init?.body !== undefined;
  if (post) log.push(path + url.search);
  const act = meanwhile[path];
  delete meanwhile[path];
  const instead = await act?.();
  init?.signal?.throwIfAborted();
  if (instead) return instead;
  if (path === '') return Response.json(project());
  if (path === '/publicar') {
    const { seen } = JSON.parse(init!.body as string) as { seen: Record<string, number> };
    const ready = Object.entries(photos).filter(([, p]) => p.state === 'lista').map(([id, p]) => [id, p.at]);
    return JSON.stringify(ready.sort()) === JSON.stringify(Object.entries(seen).sort()) ? Response.json(project()) : refuse(409, 'cambio_una_foto');
  }
  if (path.startsWith('/retratos/')) return image('retrato');
  if (path === '/fotos') {
    const order = JSON.parse(init!.body as string) as (typeof orders)[number];
    orders.push(order);
    if (order.photos.includes('base') ? order.photos.length > 1 : photos.base?.state !== 'lista') return refuse(409, 'sin_base');
    if (order.photos.some((id) => photos[id]?.at !== order.seen[id])) return refuse(409, 'ya_pedida');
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
  if (path.startsWith('/fotos/')) return post ? receive(path.slice('/fotos/'.length) as StillId, init!.body as FormData) : image(`foto de ${path}`);
  const name = path.slice('/archivos/'.length);
  return files.has(name) ? new Response(files.get(name)) : refuse(404, 'no_encontrado');
}
/** Una foto con sus datos: todo o nada, y solo si sigue como la vio la consola. */
async function receive(id: StillId, form: FormData): Promise<Response> {
  const [now, data] = [photos[id], String(form.get('data'))];
  const at = (v: number | undefined) => (v === undefined ? null : String(v));
  if (now?.state === 'pedida') return refuse(409, 'foto_en_camino');
  if (now?.state === 'lista' && (await files.get(`${id}.json`)?.text()) === data) return Response.json(project());
  if (at(now?.at) !== form.get('at') || (id === 'base' ? String(chosen) : at(photos.base?.at)) !== form.get('from')) return refuse(409, 'cambio_la_foto');
  if (form.has('image')) files.set(id === 'base' ? 'retrato.webp' : `${id}.webp`, form.get('image') as Blob);
  files.set(`${id}.json`, new Blob([data]));
  photos[id] = { state: 'lista', at: ++clock };
  sent.push({ id, own: form.has('own'), image: form.has('image') });
  return Response.json(project());
}
let sent: { id: StillId; own: boolean; image: boolean }[];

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
  [photos, files, log, orders, sent, looked, meanwhile, clock, chosen, webp, opened] = [{}, new Map(), [], [], [], [], {}, 100, 1, true, 0];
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
  expect(orders).toEqual([{ photos: ['base'], cents: stillCents(1), seen: {} }]);
  expect(t.rest.value).toEqual(PHOTOS);
  photos.base = { state: 'hecha', at: 7 };
  await t.refresh();
  await vi.waitFor(() => expect(orders).toHaveLength(2));
  expect(orders[1]).toEqual({ photos: [...PHOTOS], cents: stillCents(PHOTOS.length), seen: {} });
  expect([log, sent]).toEqual([['/fotos', '/fotos/base', '/fotos'], [{ id: 'base', own: false, image: true }]]);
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

it('otra base en vez de la que entregó Higgsfield va marcada como propia', async () => {
  verdicts.base = 'Este navegador no puede revisarla.';
  photos.base = { state: 'hecha', at: 5 };
  open();
  await vi.waitFor(() => expect(t.skipped.value.get('base')).toBe(5));
  await idle();
  delete verdicts.base;
  t.bring('base', png());
  await vi.waitFor(() => expect(t.kept.value.base).toBeDefined());
  // Si no, las demás saldrían de la imagen que nadie quiso.
  expect(sent).toEqual([{ id: 'base', own: true, image: true }]);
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
  // Esta consola todavía no se ha enterado: lo dice el servidor.
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_foto' });
  // Al volver a verla ya se puede, pero no con el paquete de antes.
  save('a', { ...t.kept.value.a, photo: { file: 'a.webp', points: [9, 9] } });
  await t.refresh();
  await vi.waitFor(() => expect(t.kept.value.a?.photo?.points).toEqual([9, 9]));
  expect(t.current(pack)).toBe(false);
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_foto' });
  await t.publish(await t.pack());
  expect(log.at(-1)).toBe('/publicar');
  // Una expresión que quedó lista mientras conversaba tampoco se queda por fuera sin avisar.
  const short = await t.pack();
  t.bring('sonrisa', png());
  expect(t.current(short)).toBe(true);
  await vi.waitFor(() => expect(t.kept.value.sonrisa).toBeDefined());
  expect(t.current(short)).toBe(false);
  await expect(t.publish(short)).rejects.toMatchObject({ code: 'cambio_una_foto' });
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

/** Listas desde otra visita: la base y estas. */
async function savedAll(...ids: PhotoId[]) {
  await savedBase();
  for (const id of ids) {
    photos[id] = { state: 'lista', at: 2 };
    files.set(`${id}.webp`, new Blob([id]));
    save(id, { v: 1, sha: await sha(id), problems: [], photo: { file: `${id}.webp`, points: [1] } });
  }
}
/** Lo que tarda una petición, hasta que se diga. */
const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((ok) => { open = ok; });
  return { open, wait };
};
const later = () => new Promise((r) => setTimeout(r, 30));

it('un rostro terminado se arma apenas se abre, y con todas sus fotos', async () => {
  await savedAll(...PHOTOS);
  const slow = gate();
  meanwhile['/archivos/sonrisa.json'] = () => slow.wait;
  open();
  const pack = t.pack();
  await later();
  slow.open();
  expect(Object.keys((await pack).photos).sort()).toEqual([...PHOTOS].sort());
  expect([t.trouble.value, t.stuck.value]).toEqual([{}, null]);
});

it('si una foto lista no baja, no se arma sin ella: lo dice', async () => {
  await savedAll(...PHOTOS);
  const cut = (): never => { meanwhile['/archivos/sonrisa.json'] = cut; throw new TypeError('sin red'); };
  meanwhile['/archivos/sonrisa.json'] = cut;
  open();
  await expect(t.pack()).rejects.toThrow('Todavía se están trayendo sus fotos');
  delete meanwhile['/archivos/sonrisa.json'];
  expect(Object.keys((await t.pack()).photos)).toHaveLength(PHOTOS.length);
});

it('la que se trae a mano mientras se hace la base no se paga', async () => {
  open();
  await t.order(STILLS);
  t.bring('sonrisa', png());
  expect(t.rest.value).not.toContain('sonrisa');
  photos.base = { state: 'hecha', at: 7 };
  await t.refresh();
  await vi.waitFor(() => expect(t.kept.value.sonrisa).toBeDefined());
  await vi.waitFor(() => expect(orders).toHaveLength(2));
  expect(orders[1]!.photos).toEqual(PHOTOS.filter((id) => id !== 'sonrisa'));
  expect(sent.at(-1)).toEqual({ id: 'sonrisa', own: true, image: true });
});

it('si otra persona pidió la misma, la traída a mano espera y al final queda ella', async () => {
  await savedBase();
  photos.a = { state: 'pedida', at: 2 };
  open();
  t.bring('a', png());
  await later();
  expect([looked, t.local.value.size]).toEqual([[], 1]);
  photos.a = { state: 'hecha', at: 3 };
  await t.refresh();
  await idle();
  expect(sent).toEqual([{ id: 'a', own: true, image: true }]);
});

it('pide diciendo qué estaba viendo: una pantalla vieja no paga otra vez', async () => {
  await savedAll('a');
  photos.e = { state: 'fallo', at: 5, problem: 'No supimos si Higgsfield recibió el pedido.' };
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  photos.e = { ...photos.e, at: 6 };
  await expect(t.order(['e'])).rejects.toMatchObject({ code: 'ya_pedida' });
  expect(orders).toEqual([{ photos: ['e'], cents: stillCents(1), seen: { e: 5 } }]);
  await t.refresh();
  await t.order(['e']);
  await t.order(['a']);
  expect(orders.slice(1).map((o) => o.seen)).toEqual([{ e: 6 }, { a: 2 }]);
});

it('con un navegador que no guarda WebP lo dice antes de gastar, y no abre el revisor', async () => {
  webp = false;
  open();
  t.warm();
  await vi.waitFor(() => expect(t.stuck.value).toContain('con Chrome o Edge'));
  // «Seguir» no lo arregla: el aviso vuelve.
  t.retry();
  await vi.waitFor(() => expect(t.stuck.value).toContain('con Chrome o Edge'));
  expect(opened).toBe(0);
});

it('tampoco ofrece repetir en un rostro completo, y con un navegador bueno no abre el revisor por gusto', async () => {
  await savedAll(...PHOTOS);
  webp = false;
  open();
  t.warm();
  await vi.waitFor(() => expect(t.stuck.value).toContain('con Chrome o Edge'));
  webp = true;
  t.retry();
  await t.refresh();
  expect([t.stuck.value, opened]).toEqual([null, 0]);
});

it('un guardado que se corta no cambia nada, y al volver la red se manda completo', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await savedAll('a');
    open();
    await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
    const pack = await t.pack();
    let cuts = 0;
    meanwhile['/fotos/a'] = () => { cuts++; return Promise.reject(new TypeError('sin red')); };
    t.bring('a', png());
    await vi.waitFor(() => expect(cuts).toBe(1));
    expect([await files.get('a.webp')!.text(), photos.a]).toEqual(['a', { state: 'lista', at: 2 }]);
    await vi.advanceTimersByTimeAsync(5000);
    await idle();
    expect([await files.get('a.webp')!.text(), JSON.parse(await files.get('a.json')!.text()).sha]).toEqual(['a revisada', await sha('a revisada')]);
    await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_foto' });
  } finally {
    vi.useRealTimers();
  }
});

it('si se pierde la respuesta de un guardado, mandarlo otra vez no lo da por cambiado', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await savedBase();
    photos.a = { state: 'hecha', at: 2 };
    meanwhile['/fotos/a/fallo'] = () => { throw new Error('no debía descartarla'); };
    // Se baja la imagen, y solo el guardado pierde la respuesta.
    const real = server;
    let lost = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
      const r = await real(input, init);
      if (String(input).endsWith('/fotos/a') && init?.method === 'POST' && !lost++) throw new TypeError('sin red');
      return r;
    }));
    open();
    await vi.waitFor(() => expect(lost).toBe(1));
    await vi.advanceTimersByTimeAsync(5000);
    await idle();
    expect([lost, sent.length, t.stuck.value, t.trouble.value, t.kept.value.a?.sha]).toEqual([2, 1, null, {}, await sha('a revisada')]);
  } finally {
    vi.useRealTimers();
  }
});

it('quitar una expresión que otra persona ya repitió no pisa sus datos', async () => {
  await savedAll('sonrisa');
  open();
  await vi.waitFor(() => expect(t.kept.value.sonrisa).toBeDefined());
  photos.sonrisa = { state: 'lista', at: 50 };
  save('sonrisa', { v: 1, sha: 'nueva', problems: [], photo: { file: 'sonrisa.webp', points: [9] } });
  await expect(t.setOff('sonrisa', true)).rejects.toMatchObject({ code: 'cambio_la_foto' });
  await t.refresh();
  await vi.waitFor(() => expect(t.kept.value.sonrisa?.sha).toBe('nueva'));
});

it('si la base cambia mientras se revisa una foto, se vuelve a medir con la nueva', async () => {
  await savedBase();
  photos.a = { state: 'hecha', at: 2 };
  meanwhile['/fotos/a'] = () => {
    // Es la primera vez que se pide: la imagen. Otra persona guarda otra base.
    photos.base = { state: 'lista', at: 9 };
  };
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  expect([looked, sent.map((x) => x.id), t.trouble.value]).toEqual([['a', 'a'], ['a'], {}]);
});

it('la imagen que ya no es la de sus datos se vuelve a traer sola, sin invitar a pagarla', async () => {
  await savedAll('a');
  open();
  await vi.waitFor(() => expect(t.kept.value.a).toBeDefined());
  photos.a = { state: 'lista', at: 60 };
  files.set('a.webp', new Blob(['otra']));
  save('a', { v: 1, sha: await sha('otra'), problems: [], photo: { file: 'a.webp', points: [2] } });
  await expect(t.file('a')).rejects.toThrow(/^(?!.*(pídala|repít)).*Recargue/i);
  await vi.waitFor(() => expect(t.kept.value.a?.photo?.points).toEqual([2]));
  expect([await (await t.file('a')).text(), t.trouble.value]).toEqual(['otra', {}]);
});

it('cerrada la página no se pide, no se paga ni se abre nada más', async () => {
  open();
  await t.order(STILLS);
  photos.base = { state: 'hecha', at: 7 };
  // Se cierra justo cuando la base queda guardada.
  let left = 0;
  const real = server;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const { signal: _, ...rest } = init ?? {};
    const r = await real(input, rest);
    if (String(input).endsWith('/fotos/base') && init?.method === 'POST') { left++; t.dispose(); }
    return r;
  }));
  await t.refresh();
  await vi.waitFor(() => expect(left).toBe(1));
  await later();
  expect([orders.length, opened]).toEqual([1, 0]);

  // Y si se cierra mientras pregunta por una pendiente, el revisor ni se abre.
  vi.stubGlobal('fetch', vi.fn(server));
  photos.a = { state: 'hecha', at: 8 };
  const slow = gate();
  meanwhile[''] = () => slow.wait;
  open();
  await later();
  t.dispose();
  slow.open();
  await later();
  expect([looked, opened]).toEqual([['base'], 0]);
});
