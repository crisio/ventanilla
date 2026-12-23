import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_PERSONA, type HumanProject, type ShotId, type TakeStatus } from '@ventanilla/core';

/** Un servidor y un revisor de mentira: aquí se prueba qué hace la consola con una toma que ya se pagó. */
const verdicts: Partial<Record<ShotId, string>> = {};
const studio = {
  reference: async () => ({ poster: new Blob(['retrato'], { type: 'image/webp' }), eyes: [1, 1], face: [1, 1, 1, 1] }),
  clip: async (_: unknown, id: ShotId, video: Blob) => {
    if (verdicts[id]) throw new Error(verdicts[id]);
    return { blob: video, problems: [], clip: { file: `${id}.webm`, seconds: 5, head: [1, 0, 0, 1, 0, 0] } };
  },
  close: () => undefined,
};
vi.mock('../humano/process.ts', () => ({ Studio: { open: async () => studio }, assemble: (id: string, name: string, _: unknown, clips: object, mouth: unknown) => ({ id, name, clips, mouth }) }));
// Se leen al cargar el módulo.
const storage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
Object.assign(globalThis, { window: globalThis, location: new URL('http://x/asesor/'), localStorage: storage, sessionStorage: storage });
const { Taller } = await import('./rostro-taller.ts');

/** Un `<video>` que no abre nada: la miniatura queda vacía y sigue. */
class NoVideo extends EventTarget {
  canPlayType = () => 'probably';
  removeAttribute = () => undefined;
  set src(_: string) { queueMicrotask(() => this.dispatchEvent(new Event('error'))); }
}

let shots: Partial<Record<ShotId, TakeStatus>>;
let files: Map<string, Blob>;
let log: string[];
/** Lo que otra persona hace justo antes de que el servidor atienda esa ruta. */
let meanwhile: Record<string, () => void>;
let clock: number;
const project = (): HumanProject => ({ id: 'h1', name: 'Lucía', createdAt: 0, ready: false, active: false, persona: DEFAULT_PERSONA, spentCents: 0, portraits: { state: 'lista', count: 1, chosen: 1 }, shots: structuredClone(shots) });
const refuse = (status: number, code: string) => Response.json({ error: { code, message: code } }, { status });

async function server(input: unknown, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://x');
  const path = url.pathname.split('/api/humanos/h1')[1]!;
  const post = init?.method === 'POST' || init?.body !== undefined;
  if (post) log.push(path);
  meanwhile[path]?.();
  delete meanwhile[path];
  if (path === '') return Response.json(project());
  if (path === '/publicar') return Response.json(project());
  if (path.startsWith('/retratos/')) return new Response('foto');
  const bad = /^\/tomas\/(.+)\/fallo$/.exec(path)?.[1] as ShotId | undefined;
  if (bad) {
    const { at, problem } = JSON.parse(init!.body as string) as { at: number; problem: string };
    if (shots[bad]?.state !== 'filmada' || shots[bad].at !== at) return refuse(409, 'sin_toma');
    shots[bad] = { state: 'fallo', at: ++clock, problem };
    return Response.json(project());
  }
  if (path.startsWith('/tomas/')) return new Response(`video de ${path}`, { headers: { 'content-type': 'video/webm' } });
  const name = path.slice('/archivos/'.length);
  if (!post) return files.has(name) ? new Response(files.get(name)) : refuse(404, 'no_encontrado');
  files.set(name, init!.body as Blob);
  const shot = url.searchParams.get('toma') as ShotId | null;
  if (shot) shots[shot] = { state: 'lista', at: ++clock };
  return Response.json({ ok: true });
}

let t: InstanceType<typeof Taller>;
const open = () => { t = new Taller('ficha', project()); };
beforeEach(() => {
  for (const k of Object.keys(verdicts)) delete verdicts[k as ShotId];
  [files, log, meanwhile, clock] = [new Map(), [], {}, 100];
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', createElement: () => new NoVideo() }));
  for (const f of ['addEventListener', 'removeEventListener']) vi.stubGlobal(f, () => undefined);
  vi.stubGlobal('fetch', vi.fn(server));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  t.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const settled = () => vi.waitFor(() => { expect(t.portraitOk.value).toBe(true); expect(t.work.value).toBeNull(); expect(log.length).toBeGreaterThan(1); });

it('la que este navegador no puede abrir no se descarta ni detiene a las demás', async () => {
  shots = { alegre: { state: 'filmada', at: 1 }, habla: { state: 'filmada', at: 2 }, reposo: { state: 'filmada', at: 3 } };
  verdicts.alegre = 'Este navegador no pudo abrir el video.';
  open();
  await vi.waitFor(() => expect([shots.habla?.state, shots.reposo?.state]).toEqual(['lista', 'lista']));
  await settled();
  expect(shots.alegre).toEqual({ state: 'filmada', at: 1 });
  expect([t.stuck.value, t.trouble.value.alegre]).toEqual([null, verdicts.alegre]);
  // «Revisarla otra vez».
  delete verdicts.alegre;
  t.retry();
  await vi.waitFor(() => expect(t.kept.value.alegre).toBeDefined());
  expect(t.trouble.value.alegre).toBeUndefined();
});

it('una mala se descarta; si otra consola ya la guardó, vale la de ella', async () => {
  shots = { habla: { state: 'filmada', at: 2 }, reposo: { state: 'filmada', at: 3 } };
  verdicts.habla = verdicts.reposo = 'La cara no se ve en buena parte de la toma.';
  files.set('reposo.json', new Blob([JSON.stringify({ v: 1, sha: 'a', still: null, problems: [], clip: { file: 'reposo.webm', seconds: 5, head: [] }, mouth: null })]));
  meanwhile['/tomas/reposo/fallo'] = () => { shots.reposo = { state: 'lista', at: 50 }; };
  open();
  await vi.waitFor(() => expect(t.kept.value.reposo).toBeDefined());
  expect(shots.habla).toMatchObject({ state: 'fallo', problem: verdicts.habla });
  expect([shots.reposo?.state, t.stuck.value]).toEqual(['lista', null]);
});

it('no publica con las medidas de una toma que otra persona ya cambió', async () => {
  shots = { reposo: { state: 'filmada', at: 3 } };
  open();
  await vi.waitFor(() => expect(t.kept.value.reposo).toBeDefined());
  await settled();
  const pack = await t.pack();
  shots.reposo = { state: 'lista', at: 900 };
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_toma' });
  expect(log).not.toContain('/publicar');
  // Al volver a verla ya se puede, pero no con el paquete de antes.
  files.set('reposo.json', new Blob([JSON.stringify({ ...t.kept.value.reposo, problems: ['otra'], clip: { file: 'reposo.webm', seconds: 4, head: [] } })]));
  await t.refresh();
  await vi.waitFor(() => expect(t.kept.value.reposo?.clip?.seconds).toBe(4));
  await expect(t.publish(pack)).rejects.toMatchObject({ code: 'cambio_una_toma' });
  await t.publish(await t.pack());
  expect(log.at(-1)).toBe('/publicar');
});
