import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Entrar con enlace y recordar el equipo, contra un servidor de mentira que lleva la cuenta de lo que se le pide. */
vi.mock('./desk.ts', () => ({ Desk: class { live = { value: null }; constructor(readonly operator: object, readonly company: string) {} dispose() {} } }));
vi.mock('../lib/link.ts', () => ({ linkOperatorRemote: () => ({}), linkOperatorLocal: () => ({}) }));

const LINK = `ve_${'a'.repeat(43)}`;
const ANA = { id: '1', name: 'Ana Torres', title: 'Supervisora' };
const BETO = { id: '2', name: 'Beto Mejía', title: 'Asesor' };

class Store {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, v);
  removeItem = (k: string) => void this.m.delete(k);
}
let tab: Store;
let machine: Store;
let log: string[];
let sent: Record<string, unknown>;
/** Las sesiones que el servidor reconoce. */
let live: Map<string, { operator: object; role: string; remembered: boolean }>;
/** El enlace que todavía sirve. */
let good: string | null;
const KEY = 'ventanilla.asesor.sesion';

async function server(input: unknown, init: RequestInit = {}): Promise<Response> {
  const path = String(input).replace('http://api', '');
  const method = init.method ?? 'GET';
  const token = new Headers(init.headers).get('authorization')?.slice(7) ?? '';
  const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
  log.push(`${method} ${path}${token && ` ${token}`}`);
  if (init.body) sent = body;
  const no = (code: string, message = code) => Response.json({ error: { code, message } }, { status: 401 });
  const open = (operator: object, name: string, remembered: boolean) => {
    live.set(name, { operator, role: 'asesor', remembered });
    return Response.json({ token: name, expiresAt: 1, ...live.get(name) });
  };
  if (path === '/api/estado') return Response.json({ installed: true, company: { name: 'Fibra', assistantName: 'Lucía' }, simulated: true });
  if (path === '/api/sesion/enlace') {
    if (body.token !== good) return no('enlace_invalido', 'Este enlace ya se usó o venció.');
    good = null;
    return open(BETO, 'va_enlace', true);
  }
  if (path === '/api/instalacion') return open(ANA, 'va_instalar', body.remember === true);
  if (path === '/api/sesion' && method === 'POST') return open(ANA, 'va_clave', body.remember === true);
  if (path === '/api/sesion' && method === 'DELETE') return live.delete(token) ? Response.json({ ok: true }) : no('sin_sesion');
  if (path === '/api/sesion') return live.has(token) ? Response.json({ expiresAt: 1, ...live.get(token) }) : no('sin_sesion');
  throw new Error(`ruta sin preparar: ${path}`);
}

async function open(address: string, api = 'http://api') {
  const url = new URL(address);
  const place = { get href() { return url.href; }, origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash };
  Object.assign(globalThis, {
    window: globalThis, location: place, sessionStorage: tab, localStorage: machine, fetch: server,
    history: { state: null, replaceState: (_: unknown, __: string, to: string) => { place.hash = new URL(to, url).hash; place.search = new URL(to, url).search; } },
  });
  vi.stubEnv('VITE_API_URL', api);
  vi.resetModules();
  return { ...(await import('./session.ts')), place };
}
const SITE = 'https://oficina.prueba/ventanilla/asesor/';

beforeEach(() => {
  tab = new Store();
  machine = new Store();
  log = [];
  sent = {};
  live = new Map();
  good = LINK;
});
afterEach(() => vi.unstubAllEnvs());

it('reconoce el enlace aunque le peguen un punto, y distingue el que viene incompleto', async () => {
  const { readInvite } = await open(SITE);
  expect(readInvite(`#entrar=${LINK}`)).toBe(LINK);
  expect(readInvite(`#entrar=${LINK}.`)).toBe(LINK);
  expect(readInvite(`#entrar=${LINK}a`)).toBe('');
  expect(readInvite('#entrar=ve_corto')).toBe('');
  expect(readInvite('#entrar')).toBe('');
  expect(readInvite('#otra-cosa')).toBeNull();
  expect(readInvite('')).toBeNull();
});

it('quita el enlace de la dirección y no lo gasta al abrir', async () => {
  const s = await open(`${SITE}?x=1#entrar=${LINK}`);
  expect(s.takeInvite()).toBe(true);
  expect(s.place.hash).toBe('');
  expect(s.place.search).toBe('?x=1');
  await s.start();
  expect(log).toEqual(['GET /api/estado']);
  expect(s.invite.value).toBe(LINK);
  expect(s.present()).toBeNull();
});

it('con el enlace, el equipo queda recordado y al volver entra solo', async () => {
  const s = await open(`${SITE}#entrar=${LINK}`);
  s.takeInvite();
  await s.start();
  await s.acceptInvite();
  expect(sent).toEqual({ token: LINK });
  expect(s.session.value).toMatchObject({ token: 'va_enlace', remembered: true, desk: { operator: BETO } });
  expect(s.invite.value).toBeNull();
  expect(machine.getItem(KEY)).toBe('va_enlace');
  expect(tab.getItem(KEY)).toBeNull();

  tab = new Store();
  const later = await open(SITE);
  await later.start();
  expect(later.session.value).toMatchObject({ token: 'va_enlace', remembered: true });
});

it('un enlace gastado deja la explicación y el formulario normal', async () => {
  good = null;
  const s = await open(`${SITE}#entrar=${LINK}`);
  s.takeInvite();
  await s.start();
  await expect(s.acceptInvite()).rejects.toThrow('Este enlace ya se usó');
  expect(s.invite.value).toBeNull();
  expect(s.farewell.value).toBe('Este enlace ya se usó o venció.');
});

it('sin internet el enlace no se da por perdido', async () => {
  const s = await open(`${SITE}#entrar=${LINK}`);
  s.takeInvite();
  await s.start();
  Object.assign(globalThis, { fetch: async () => { throw new TypeError('sin red'); } });
  await expect(s.acceptInvite()).rejects.toThrow();
  expect(s.invite.value).toBe(LINK);
});

it('un enlace incompleto se explica', async () => {
  const s = await open(`${SITE}#entrar=ve_cortado`);
  expect(s.takeInvite()).toBe(false);
  expect(s.place.hash).toBe('');
  expect(s.farewell.value).toMatch(/incompleto/);
});

it('si ya hay alguien dentro puede seguir igual, sin gastar el enlace', async () => {
  machine.setItem(KEY, 'va_ana');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: true });
  const s = await open(`${SITE}#entrar=${LINK}`);
  s.takeInvite();
  await s.start();
  expect(s.session.value).toBeNull();
  expect(s.present()).toEqual(ANA);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana', role: 'supervisor' });
  expect(s.invite.value).toBeNull();
  expect(good).toBe(LINK);
  expect(live.has('va_ana')).toBe(true);
});

it('o entrar con el enlace, y la sesión anterior se cierra en el servidor', async () => {
  machine.setItem(KEY, 'va_ana');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: true });
  const s = await open(SITE);
  await s.start();
  // Lo pegan con la consola ya abierta.
  s.place.hash = `#entrar=${LINK}`;
  expect(s.takeInvite()).toBe(true);
  expect(s.present()).toEqual(ANA);
  await s.acceptInvite();
  expect(s.session.value).toMatchObject({ token: 'va_enlace', desk: { operator: BETO } });
  expect([...live.keys()]).toEqual(['va_enlace']);
  expect(machine.getItem(KEY)).toBe('va_enlace');
});

it('si el enlace falla y hay alguien dentro, esa persona no pierde su sesión', async () => {
  good = null;
  machine.setItem(KEY, 'va_ana');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: true });
  const s = await open(`${SITE}#entrar=${LINK}`);
  s.takeInvite();
  await s.start();
  await expect(s.acceptInvite()).rejects.toThrow();
  expect(s.present()).toEqual(ANA);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana' });
});

it('sin recordar, la sesión se queda en la pestaña; la instalación sí recuerda', async () => {
  const s = await open(SITE);
  await s.signIn(' Ana ', 'k', false);
  expect(sent).toEqual({ user: 'ana', key: 'k' });
  expect([tab.getItem(KEY), machine.getItem(KEY)]).toEqual(['va_clave', null]);
  expect(s.session.value?.remembered).toBe(false);
  await s.signIn('ana', 'k', true);
  expect(sent).toMatchObject({ remember: true });
  expect([tab.getItem(KEY), machine.getItem(KEY)]).toEqual([null, 'va_clave']);
  await s.install({ setupToken: 't', user: 'ana', name: 'Ana', title: 'S', key: 'k' });
  expect(sent).toMatchObject({ remember: true });
  expect(machine.getItem(KEY)).toBe('va_instalar');
});

it('lee primero la de la pestaña; si ya no sirve, la olvida y prueba la del equipo', async () => {
  tab.setItem(KEY, 'va_ana');
  machine.setItem(KEY, 'va_beto');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: false });
  live.set('va_beto', { operator: BETO, role: 'asesor', remembered: true });
  let s = await open(SITE);
  await s.start();
  expect(s.session.value).toMatchObject({ token: 'va_ana' });
  live.delete('va_ana');
  s = await open(SITE);
  await s.start();
  expect(s.session.value).toMatchObject({ token: 'va_beto' });
  expect(tab.getItem(KEY)).toBeNull();
  live.delete('va_beto');
  s = await open(SITE);
  await s.start();
  expect(s.session.value).toBeNull();
  expect(machine.getItem(KEY)).toBeNull();
});

it('Salir borra las dos fichas, también en el servidor', async () => {
  tab.setItem(KEY, 'va_ana');
  machine.setItem(KEY, 'va_beto');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: false });
  live.set('va_beto', { operator: BETO, role: 'asesor', remembered: true });
  const s = await open(SITE);
  await s.start();
  s.leave();
  expect([tab.getItem(KEY), machine.getItem(KEY)]).toEqual([null, null]);
  await vi.waitFor(() => expect(live.size).toBe(0));
});

it('a quien sacan de una pestaña no le borra la ficha nueva que guardó otra', async () => {
  machine.setItem(KEY, 'va_ana');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: true });
  const s = await open(SITE);
  await s.start();
  machine.setItem(KEY, 'va_nueva');
  s.leave('Su sesión terminó.');
  expect(machine.getItem(KEY)).toBe('va_nueva');
  expect(s.farewell.value).toBe('Su sesión terminó.');
});

it('la demostración local nunca lee enlaces ni toca la sesión del equipo', async () => {
  machine.setItem(KEY, 'va_ana');
  const s = await open(`${SITE}#entrar=${LINK}`, '');
  expect(s.takeInvite()).toBe(false);
  expect(s.place.hash).toBe(`#entrar=${LINK}`);
  s.enterLocal('Daniel Reyes', 'Asesor');
  s.leave();
  expect(machine.getItem(KEY)).toBe('va_ana');
  expect(log).toEqual([]);
});

it('arma el enlace con esta misma página, sin nada más', async () => {
  const { inviteUrl } = await open(`${SITE}?x=1#otra`);
  expect(inviteUrl(LINK)).toBe(`${SITE}#entrar=${LINK}`);
});

it('dice con qué puede entrar cada quien', async () => {
  await open(SITE);
  const { accessWords, closedWords } = await import('./enlace.tsx');
  const at = Date.UTC(2026, 11, 30, 16, 5);
  expect(accessWords({ devices: 0, link: null, linkExpiresAt: null })).toBe('Ningún equipo recordado.');
  expect(accessWords({ devices: 1, link: 'siempre', linkExpiresAt: null })).toBe('1 equipo recordado. Tiene un enlace que sirve siempre.');
  expect(accessWords({ devices: 2, link: 'pendiente', linkExpiresAt: at })).toMatch(/^2 equipos recordados\. Tiene un enlace sin usar, vence el miércoles, 30 de diciembre, 10:05\sa\.\sm\.$/);
  expect(closedWords(BETO, 1)).toBe('Se cerró 1 sesión de Beto Mejía.');
  expect(closedWords(BETO, 0)).toMatch(/no tenía/);
});
