import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Entrar con enlace y recordar el equipo, contra un servidor de mentira que lleva la cuenta de lo que se le pide. */
vi.mock('./desk.ts', () => ({ Desk: class { live = { value: null }; notice = { value: null }; said: string[] = []; constructor(readonly operator: object, readonly company: string) {} dispose() {} say(t: string) { this.said.push(t); } } }));
vi.mock('../lib/link.ts', () => ({ linkOperatorRemote: () => ({}), linkOperatorLocal: () => ({}) }));

const LINK = `ve_${'a'.repeat(43)}`;
const ANA = { id: '1', name: 'Ana Torres', title: 'Supervisora' };
const BETO = { id: '2', name: 'Beto Mejía', title: 'Asesor' };

class Store {
  private m = new Map<string, string>();
  full = false;
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => {
    if (this.full) throw new DOMException('lleno', 'QuotaExceededError');
    this.m.set(k, v);
  };
  removeItem = (k: string) => void this.m.delete(k);
  dump = () => JSON.stringify([...this.m]);
}
let tab: Store;
let machine: Store;
let log: string[];
let sent: Record<string, unknown>;
/** Las sesiones que el servidor reconoce. */
let live: Map<string, { operator: object; role: string; remembered: boolean; last?: boolean }>;
/** El enlace que todavía sirve. */
let good: string | null;
let offline: boolean;
/** Lo que pasa en el servidor justo antes de contestar que cerró. */
let onClose: () => void;
const KEY = 'ventanilla.asesor.sesion';
const CLOSING = 'ventanilla.asesor.por_cerrar';
/** Deja a alguien con este equipo recordado. */
function remember(token: string, operator: object, last?: boolean) {
  machine.setItem(KEY, token);
  live.set(token, { operator, role: 'supervisor', remembered: true, ...(last ? { last } : {}) });
}

async function server(input: unknown, init: RequestInit = {}): Promise<Response> {
  if (offline) throw new TypeError('sin red');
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
  if (path.startsWith('/api/sesion') && method === 'DELETE') {
    if (live.get(token)?.last && !path.endsWith('?aun=1')) return Response.json({ error: { code: 'ultima_puerta', message: 'x' } }, { status: 409 });
    onClose();
    return live.delete(token) ? Response.json({ ok: true }) : no('sin_sesion');
  }
  if (path === '/api/sesion') return live.has(token) ? Response.json({ expiresAt: 1, ...live.get(token) }) : no('sin_sesion');
  throw new Error(`ruta sin preparar: ${path}`);
}

async function open(address: string, api = 'http://api') {
  const url = new URL(address);
  const place = { get href() { return url.href; }, origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash, loads: [] as string[], replace(to: string) { place.loads.push(to); place.hash = ''; } };
  Object.assign(globalThis, {
    window: globalThis, location: place, sessionStorage: tab, localStorage: machine, fetch: server,
    history: { state: null, replaceState: (_: unknown, __: string, to: string) => { place.hash = new URL(to, url).hash; place.search = new URL(to, url).search; } },
  });
  vi.stubEnv('VITE_API_URL', api);
  vi.resetModules();
  return { ...(await import('./session.ts')), place };
}
const SITE = 'https://oficina.prueba/ventanilla/asesor/';
/** Abre un enlace como lo hace el navegador: la página lo guarda, se vuelve a cargar limpia y sigue. */
async function arrive(link = LINK) {
  const first = await open(`${SITE}#entrar=${link}`);
  if (first.takeInvite() !== 'recarga') {
    await first.start();
    return first;
  }
  const s = await open(first.place.origin + first.place.loads[0]);
  s.takeInvite();
  await s.start();
  return s;
}

beforeEach(() => {
  tab = new Store();
  machine = new Store();
  log = [];
  sent = {};
  live = new Map();
  good = LINK;
  offline = false;
  onClose = () => undefined;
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

it('quita el enlace de la dirección, no lo gasta al abrir y aguanta una recarga', async () => {
  const first = await open(`${SITE}?x=1#entrar=${LINK}`);
  // Se vuelve a cargar en lugar de solo cambiar la dirección: así la visita con el enlace no sale en el historial.
  expect(first.takeInvite()).toBe('recarga');
  expect(first.place.loads).toEqual(['/ventanilla/asesor/?x=1']);
  expect(log).toEqual([]);
  for (let i = 0; i < 2; i++) {
    const s = await open(`${SITE}?x=1`);
    expect(s.takeInvite()).toBe('nada');
    await s.start();
    expect(s.invite.value).toBe(LINK);
    expect(s.inside.value).toEqual([]);
  }
  expect(log).toEqual(['GET /api/estado', 'GET /api/estado']);
});

it('con el enlace, el equipo queda recordado y al volver entra solo', async () => {
  const s = await arrive();
  await s.acceptInvite();
  expect(sent).toEqual({ token: LINK });
  expect(s.session.value).toMatchObject({ token: 'va_enlace', remembered: true, desk: { operator: BETO } });
  expect(s.invite.value).toBeNull();
  expect(machine.getItem(KEY)).toBe('va_enlace');
  expect(tab.getItem(KEY)).toBeNull();

  tab = new Store();
  const later = await open(SITE);
  later.takeInvite();
  await later.start();
  expect(later.session.value).toMatchObject({ token: 'va_enlace', remembered: true });
});

it('volver a abrir el mismo enlace entra directo, y en el equipo solo queda su huella', async () => {
  await (await arrive()).acceptInvite();
  log = [];
  let s = await arrive();
  expect(s.session.value).toMatchObject({ token: 'va_enlace' });
  expect(s.invite.value).toBeNull();
  expect(log).toEqual(['GET /api/estado', 'GET /api/sesion va_enlace']);
  expect(machine.dump() + tab.dump()).not.toContain(LINK);
  // También si lo pegan con la consola abierta: ni siquiera se abre otra vez.
  const same = s.session.value;
  s.place.hash = `#entrar=${LINK}`;
  expect(s.takeInvite()).toBe('llego');
  await s.start();
  expect(s.invite.value).toBeNull();
  expect(s.session.value).toBe(same);
  // Y en una pestaña donde lo tenía abierto desde antes de entrar en la otra.
  machine.removeItem(KEY);
  good = LINK;
  const [one, two] = [await arrive(), await arrive()];
  await one.acceptInvite();
  await two.acceptInvite();
  expect(two.session.value).toMatchObject({ token: 'va_enlace' });
  // Si en la pestaña hay otra persona, pregunta: entrar la cerraría.
  tab.setItem(KEY, 'va_ana');
  live.set('va_ana', { operator: ANA, role: 'supervisor', remembered: false });
  s = await arrive();
  expect([s.session.value, s.inside.value]).toEqual([null, ['Ana Torres', 'Beto Mejía']]);
  expect(live.has('va_ana')).toBe(true);
  tab.removeItem(KEY);
  // Otro enlace sí pregunta. Y el mismo también, si la sesión que hay ya no es la suya.
  s = await arrive(`ve_${'b'.repeat(43)}`);
  expect(s.inside.value).toEqual(['Beto Mejía']);
  s.stay();
  await s.signIn('ana', 'k', true);
  s = await arrive();
  expect(s.inside.value).toEqual(['Ana Torres']);
});

it('un enlace gastado deja la explicación y el formulario normal', async () => {
  good = null;
  const s = await arrive();
  await expect(s.acceptInvite()).rejects.toThrow('Este enlace ya se usó');
  expect(s.invite.value).toBeNull();
  expect(s.farewell.value).toBe('Este enlace ya se usó o venció.');
  expect(tab.dump()).not.toContain(LINK);
});

it('sin internet el enlace no se da por perdido', async () => {
  const s = await arrive();
  offline = true;
  await expect(s.acceptInvite()).rejects.toThrow();
  expect(s.invite.value).toBe(LINK);
});

it('un enlace incompleto se explica, también cuando ya hay alguien dentro', async () => {
  let s = await arrive('ve_cortado');
  expect(s.place.hash).toBe('');
  expect(s.farewell.value).toMatch(/incompleto/);
  expect(s.inside.value).toEqual([]);

  remember('va_ana', ANA);
  s = await arrive('ve_cortado');
  expect(s.session.value).toBeNull();
  expect(s.farewell.value).toMatch(/incompleto/);
  expect(s.inside.value).toEqual(['Ana Torres']);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana' });
  expect(s.farewell.value).toBeNull();
});

it('después de salir no dice que esa persona sigue dentro, aunque antes haya pegado otro enlace', async () => {
  const s = await arrive();
  await s.acceptInvite();
  for (const link of [LINK.replace(/.$/, 'Z'), LINK]) {
    s.place.hash = `#entrar=${link}`;
    s.takeInvite();
    await s.start();
  }
  expect(s.session.value).toMatchObject({ token: 'va_enlace' });
  expect(await s.signOut()).toBe(true);
  expect([s.session.value, s.inside.value, live.size]).toEqual([null, [], 0]);
});

it('si ya hay alguien dentro puede seguir igual, sin gastar el enlace', async () => {
  remember('va_ana', ANA);
  const s = await arrive();
  expect(s.session.value).toBeNull();
  expect(s.inside.value).toEqual(['Ana Torres']);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana', role: 'supervisor' });
  expect(s.invite.value).toBeNull();
  expect(tab.dump()).not.toContain(LINK);
  expect(good).toBe(LINK);
  expect(live.has('va_ana')).toBe(true);
});

it('o entrar con el enlace, y la sesión anterior se cierra en el servidor', async () => {
  remember('va_ana', ANA);
  const s = await open(SITE);
  await s.start();
  // Lo pegan con la consola ya abierta: no se vuelve a cargar, porque puede estar en una llamada.
  s.place.hash = `#entrar=${LINK}`;
  expect(s.takeInvite()).toBe('llego');
  expect(s.place.loads).toEqual([]);
  await s.start();
  expect(s.inside.value).toEqual(['Ana Torres']);
  await s.acceptInvite();
  expect(s.session.value).toMatchObject({ token: 'va_enlace', desk: { operator: BETO } });
  expect([...live.keys()]).toEqual(['va_enlace']);
  expect(machine.getItem(KEY)).toBe('va_enlace');
});

it('si el enlace falla y hay alguien dentro, esa persona no pierde su sesión', async () => {
  good = null;
  remember('va_ana', ANA);
  const s = await arrive();
  await expect(s.acceptInvite()).rejects.toThrow();
  expect(s.inside.value).toEqual(['Ana Torres']);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana' });
});

it('la última puerta se avisa antes de gastar el enlace, aunque lo sea desde hace un instante', async () => {
  remember('va_ana', ANA);
  let s = await arrive();
  expect(s.lastDoor.value).toBe(false);
  live.get('va_ana')!.last = true;
  await s.acceptInvite();
  expect([s.lastDoor.value, s.session.value, good]).toEqual([true, null, LINK]);
  expect(live.has('va_ana')).toBe(true);

  s = await arrive();
  expect(s.lastDoor.value).toBe(true);
  // Ya lo sabe y sigue: entonces sí se cierra.
  await s.acceptInvite();
  await vi.waitFor(() => expect([...live.keys()]).toEqual(['va_enlace']));
  expect(log).toContain('DELETE /api/sesion?aun=1 va_ana');
});

it('Salir de la última puerta no cierra nada hasta que la persona lo confirme', async () => {
  remember('va_ana', ANA, true);
  const s = await open(SITE);
  await s.start();
  expect(await s.signOut()).toBe(false);
  expect(s.session.value).toMatchObject({ token: 'va_ana' });
  expect([machine.getItem(KEY), machine.getItem(CLOSING), live.has('va_ana')]).toEqual(['va_ana', null, true]);
  expect(await s.signOut(true)).toBe(true);
  expect([s.session.value, machine.getItem(KEY), live.size]).toEqual([null, null, 0]);
});

it('salir sin red queda anotado y se cierra cuando vuelve', async () => {
  remember('va_ana', ANA);
  const s = await open(SITE);
  await s.start();
  offline = true;
  expect(await s.signOut()).toBe(true);
  expect([s.session.value, machine.getItem(KEY), live.has('va_ana')]).toEqual([null, null, true]);
  expect(s.farewell.value).toMatch(/Salió sin conexión/);
  await s.settle();
  offline = false;
  expect(await s.settle()).toEqual([]);
  expect([live.size, machine.getItem(CLOSING)]).toEqual([0, null]);
});

it('y si al volver la red resulta ser la última puerta, se le pregunta en lugar de dejarla perdida', async () => {
  remember('va_ana', ANA, true);
  let s = await open(SITE);
  await s.start();
  offline = true;
  await s.signOut();
  offline = false;
  s = await open(SITE);
  await s.start();
  expect([s.session.value, s.inside.value, s.lastDoor.value]).toEqual([null, ['Ana Torres'], true]);
  s.stay();
  expect(s.session.value).toMatchObject({ token: 'va_ana', remembered: true });
  expect([machine.getItem(KEY), machine.getItem(CLOSING)]).toEqual(['va_ana', null]);

  offline = true;
  await s.signOut();
  offline = false;
  s = await open(SITE);
  await s.start();
  await s.closeAnyway();
  expect([s.inside.value, live.size, machine.getItem(CLOSING)]).toEqual([[], 0, null]);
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

it('Salir cierra solo la sesión de esa pestaña, no la de otra persona en el mismo navegador', async () => {
  remember('va_ana', ANA);
  tab.setItem(KEY, 'va_beto');
  live.set('va_beto', { operator: BETO, role: 'asesor', remembered: false });
  const s = await open(SITE);
  await s.start();
  // El servidor corta la conexión antes de contestar. Eso no es «Su sesión terminó».
  onClose = () => s.leave('Su sesión terminó.');
  expect(await s.signOut()).toBe(true);
  expect(s.farewell.value).toBeNull();
  expect([tab.getItem(KEY), machine.getItem(KEY)]).toEqual([null, 'va_ana']);
  expect([...live.keys()]).toEqual(['va_ana']);
});

it('quien toma el lugar del recordado cierra su sesión; si era la última puerta, no, y se dice', async () => {
  remember('va_ana', ANA, true);
  const s = await open(SITE);
  await s.signIn('beto', 'k', true);
  await vi.waitFor(() => expect((s.session.value!.desk as unknown as { said: string[] }).said[0]).toMatch(/sigue abierta/));
  expect([machine.getItem(KEY), live.has('va_ana')]).toEqual(['va_clave', true]);
  // Al salir se le ofrece volver a la otra.
  await s.signOut();
  expect(s.inside.value).toEqual(['Ana Torres']);
});

it('si el equipo ya no está recordado, lo dice en lugar de solo pedir la contraseña', async () => {
  machine.setItem(KEY, 'va_vencida');
  let s = await open(SITE);
  await s.start();
  expect(s.farewell.value).toMatch(/ya no está recordado/);
  tab.setItem(KEY, 'va_vencida');
  s = await open(SITE);
  await s.start();
  expect(s.farewell.value).toMatch(/Su sesión terminó/);
  s = await open(SITE);
  await s.start();
  expect(s.farewell.value).toBeNull();
});

it('si el navegador no deja guardar, entra igual y lo dice', async () => {
  machine.full = true;
  const s = await arrive();
  await s.acceptInvite();
  expect(s.session.value).toMatchObject({ token: 'va_enlace', remembered: false, desk: { notice: { value: { text: expect.stringMatching(/no deja recordar/) } } } });
  expect(tab.getItem(KEY)).toBe('va_enlace');
  // Ni eso, y ni siquiera deja leer.
  good = LINK;
  const t = await arrive();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('no', 'SecurityError'); } });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new DOMException('no', 'SecurityError'); } });
  try {
    t.place.hash = `#entrar=${LINK}`;
    expect(t.takeInvite()).toBe('llego');
    await t.start();
    await t.acceptInvite();
    expect(t.session.value).toMatchObject({ token: 'va_enlace' });
  } finally {
    for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: null });
  }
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
  expect(s.takeInvite()).toBe('nada');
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
  const beto = { name: BETO.name, link: null };
  expect(closedWords(beto, 1, false)).toBe('Se cerró 1 sesión de Beto Mejía.');
  expect(closedWords(beto, 0, false)).toBe('Beto Mejía no tenía sesiones abiertas.');
  expect(closedWords({ ...beto, link: 'pendiente' }, 0, false)).toBe('Beto Mejía no tenía sesiones abiertas. Su enlace ya no sirve.');
  expect(closedWords({ ...beto, link: 'pendiente' }, 0, true)).toBe('Usted no tenía otras sesiones abiertas. El enlace que tenía ya no sirve.');
});
