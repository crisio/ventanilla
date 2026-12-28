import { computed, signal } from '@preact/signals';
import { DEMO_COMPANY, type HumanPack, type HumanProject, type HumanSummary, type KioskInfo, type OperatorInfo, type Payment, type Persona, type StillId } from '@ventanilla/core';
import { API_URL, ApiError, api_, IS_LOCAL } from '../lib/config.ts';
import { linkOperatorLocal, linkOperatorRemote } from '../lib/link.ts';
import { keep, recall } from '../lib/store.ts';
import { Desk } from './desk.ts';
import { hex } from './key.ts';

export type Role = 'asesor' | 'supervisor';
/** `last`: es la última puerta. Si esta sesión se cierra, después nadie podría entrar a administrar. */
interface Granted { token: string; operator: OperatorInfo; role: Role; expiresAt: number; remembered?: boolean; last?: boolean }

export interface Session {
  desk: Desk;
  role: Role;
  /** Vacío en la demo local. */
  token: string;
  /** Este equipo entra solo hasta que alguien toque Salir o un supervisor lo cierre. */
  remembered: boolean;
}

export const session = signal<Session | null>(null);
/** Por qué volvió a la entrada: sesión vencida, usuario dado de baja… */
export const farewell = signal<string | null>(null);
/** El enlace con que llegó y que todavía no ha usado. Vacío: venía incompleto. */
export const invite = signal<string | null>(null);
/** Las sesiones que ya había en este equipo, mientras la persona decide con cuál sigue. */
const kept = signal<Granted[]>([]);
/** Quién está dentro de este equipo mientras decide. */
export const inside = computed(() => (kept.value.length ? [...new Set(kept.value.map((g) => g.operator.name))] : session.value ? [session.value.desk.operator.name] : []));
/** Si se cierra lo que ya había aquí, después nadie podría entrar a administrar. */
export const lastDoor = computed(() => kept.value.some((g) => g.last === true));

/* Recordada, la sesión vive en el equipo (`localStorage`). Si no, solo en la pestaña: en una oficina la computadora se comparte. */
const KEY_TOKEN = 'ventanilla.asesor.sesion';
/** La huella del enlace con que se abrió la sesión recordada; nunca el enlace. */
const KEY_PRINT = 'ventanilla.asesor.huella';
/** El enlace sin usar, solo en esta pestaña: así aguanta una recarga. */
const KEY_INVITE = 'ventanilla.asesor.enlace';
/** Las fichas que ya no se usan aquí y que falta cerrar en el servidor. */
const KEY_CLOSING = 'ventanilla.asesor.por_cerrar';
const KEY_NAME = 'ventanilla.asesor.nombre';
const KEY_IN = 'ventanilla.asesor.dentro';

function enter(operator: OperatorInfo, company: string, role: Role, token: string, remembered = false): void {
  farewell.value = null;
  session.value?.desk.dispose();
  session.value = { desk: new Desk(operator, company, token ? linkOperatorRemote(token) : linkOperatorLocal(operator)), role, token, remembered };
}

/* ───────── demo local ───────── */

export const DEFAULT_NAME = { name: 'Daniel Reyes', title: 'Asesor' };

export function savedName(): { name: string; title: string } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY_NAME) ?? 'null') as { name?: unknown; title?: unknown } | null;
    if (typeof v?.name === 'string' && typeof v.title === 'string') return { name: v.name, title: v.title };
  } catch {
    // Un valor dañado no debe impedir entrar.
  }
  return DEFAULT_NAME;
}

export function enterLocal(name: string, title: string): void {
  localStorage.setItem(KEY_NAME, JSON.stringify({ name, title }));
  sessionStorage.setItem(KEY_IN, 'si');
  enter({ id: 'demo-asesor', name, title }, DEMO_COMPANY.name, 'asesor', '');
}

/* ───────── con servidor ───────── */

export interface ServerState { installed: boolean; company: { name: string; assistantName: string }; simulated: boolean }
export const server = signal<ServerState | null>(null);

/** Las fichas guardadas: primero la de esta pestaña, después la del equipo. */
const saved = (): string[] => [...new Set([recall('sessionStorage', KEY_TOKEN), recall('localStorage', KEY_TOKEN)])].filter((t) => t !== null);

/** Borra solo esa ficha: otra pestaña pudo haber entrado ya con una nueva. */
function forget(token: string): void {
  if (recall('sessionStorage', KEY_TOKEN) === token) keep('sessionStorage', KEY_TOKEN, null);
  if (recall('localStorage', KEY_TOKEN) !== token) return;
  keep('localStorage', KEY_TOKEN, null);
  keep('localStorage', KEY_PRINT, null);
}

/** Cada ficha por cerrar, y si se cierra aunque sea la última puerta. */
function closing(): Record<string, boolean> {
  try {
    return (JSON.parse(recall('localStorage', KEY_CLOSING) ?? '{}') ?? {}) as Record<string, boolean>;
  } catch {
    return {};
  }
}
function note(token: string, anyway: boolean | null): void {
  const { [token]: _, ...rest } = closing();
  const all = anyway === null ? rest : { ...rest, [token]: anyway };
  keep('localStorage', KEY_CLOSING, Object.keys(all).length ? JSON.stringify(all) : null);
}

/** Cierra una sesión en el servidor. Si no hay red queda anotada para después. `false`: es la última puerta y sigue abierta. */
async function close(token: string, anyway = false): Promise<boolean> {
  note(token, anyway);
  try {
    await api_(`/api/sesion${anyway ? '?aun=1' : ''}`, { method: 'DELETE', token, signal: AbortSignal.timeout(8000) });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'ultima_puerta') return false;
    if (!(e instanceof ApiError && e.status === 401)) return true;
  }
  note(token, null);
  return true;
}

/** Reintenta lo que quedó sin cerrar. Devuelve las que siguen abiertas por ser la última puerta. */
export async function settle(): Promise<string[]> {
  const done = await Promise.all(Object.entries(closing()).map(async ([token, anyway]) => ((await close(token, anyway)) ? null : token)));
  return done.filter((t) => t !== null);
}

/** Cierra la sesión que deja su lugar a otra en este equipo. */
function replace(token: string, anyway = false): void {
  forget(token);
  void close(token, anyway).then((ok) => {
    if (!ok) session.value?.desk.say('En este equipo sigue abierta la sesión anterior: sin ella nadie podría entrar a administrar. Al salir de esta podrá volver a ella.', 'error');
  });
}

/** Con ella se reconoce un enlace sin guardarlo. Sin https no se puede calcular. */
const fingerprint = async (token: string): Promise<string | null> => (crypto.subtle ? hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))) : null);

function hold(token: string | null): void {
  invite.value = token;
  keep('sessionStorage', KEY_INVITE, token || null);
}

/** `link`: la huella del enlace, si entró con uno. */
function grant(g: Granted, link: string | null = null): void {
  const remembered = g.remembered === true;
  // La recordada toma el lugar de las dos; la otra, solo el de su pestaña.
  for (const old of remembered ? saved() : [recall('sessionStorage', KEY_TOKEN)]) if (old && old !== g.token) replace(old);
  const fresh = !saved().includes(g.token);
  const stays = remembered && keep('localStorage', KEY_TOKEN, g.token);
  if (stays) keep('sessionStorage', KEY_TOKEN, null);
  else keep('sessionStorage', KEY_TOKEN, g.token);
  if (stays && fresh) keep('localStorage', KEY_PRINT, link);
  note(g.token, null);
  hold(null);
  kept.value = [];
  enter(g.operator, server.value?.company.name ?? 'su compañía', g.role, g.token, stays);
  if (remembered && !stays) session.value!.desk.notice.value = { id: 0, tone: 'error', text: 'Este navegador no deja recordar el equipo. Puede trabajar, pero cuando cierre esta ventana va a necesitar otro enlace, o su contraseña si tiene.' };
}

export async function signIn(user: string, key: string, remember: boolean): Promise<void> {
  grant(await api_<Granted>('/api/sesion', { body: { user: user.trim().toLowerCase(), key, ...(remember ? { remember } : {}) } }));
}

export async function install(i: { setupToken: string; user: string; name: string; title: string; key: string }): Promise<void> {
  grant(await api_<Granted>('/api/instalacion', { body: { ...i, user: i.user.trim().toLowerCase(), remember: true } }));
}

/** De quién es una ficha guardada. Si ya no sirve, la olvida. */
async function whose(token: string): Promise<Granted | null> {
  try {
    return { ...(await api_<Omit<Granted, 'token'>>('/api/sesion', { token })), token };
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) throw e;
    forget(token);
    return null;
  }
}

/** Al abrir la página, o al pegar un enlace: pregunta por el servidor y por las sesiones que ya hay aquí. */
export async function start(): Promise<void> {
  if (IS_LOCAL) {
    if (sessionStorage.getItem(KEY_IN)) {
      const n = savedName();
      enterLocal(n.name, n.title);
    }
    return;
  }
  server.value = await api_<ServerState>('/api/estado');
  const stuck = await settle();
  const open = session.value?.token;
  const had = recall('localStorage', KEY_TOKEN);
  const before = saved();
  const link = invite.value ? await fingerprint(invite.value) : null;
  const found: Granted[] = [];
  for (const token of new Set([...(open ? [open] : []), ...before, ...stuck])) {
    const g = await whose(token);
    if (!g) continue;
    // El mismo enlace con que ya había entrado aquí, y nadie más dentro: no hay nada que escoger.
    const same = link !== null && !found.length && recall('localStorage', KEY_TOKEN) === token && recall('localStorage', KEY_PRINT) === link;
    if (same || (invite.value === null && !stuck.includes(token))) {
      if (token === open) hold(null);
      else grant(g);
      return;
    }
    found.push(g);
  }
  kept.value = found;
  if (invite.value !== null) return;
  if (found.length) farewell.value = null;
  else if (before.length) farewell.value = had ? 'Este equipo ya no está recordado. Pídale otro enlace a un supervisor, o entre con su contraseña si tiene.' : 'Su sesión terminó. Entre otra vez para seguir atendiendo.';
}

/** La sesión de esta pestaña ya no sirve. Con `why`, porque lo sacaron. */
export function leave(why: string | null = null): void {
  const s = session.value;
  if (!s) return;
  forget(s.token);
  kept.value = kept.value.filter((g) => g.token !== s.token);
  keep('sessionStorage', KEY_IN, null);
  s.desk.dispose();
  session.value = null;
  // El servidor corta la conexión antes de contestar que cerró: eso no es que lo sacaran.
  farewell.value = s.token && s.token === going ? null : why;
}

let going: string | null = null;
/** Sale también en el servidor. `false`: después nadie podría entrar a administrar, y sigue dentro. */
export async function signOut(anyway = false): Promise<boolean> {
  const s = session.value;
  if (!s) return true;
  going = s.token;
  const ok = !s.token || (await close(s.token, anyway));
  going = null;
  if (!ok) note(s.token, null);
  else {
    if (session.value === s) leave();
    if (s.token in closing()) farewell.value = 'Salió sin conexión: su sesión se cierra en el servidor cuando esta página vuelva a tener internet.';
    // Había otra sin cerrar: se le pregunta qué hacer con ella.
    else if (Object.keys(closing()).length) await start().catch(() => undefined);
  }
  return ok;
}

/* ───────── entrar con enlace ───────── */

/** El enlace va en el fragmento, que nunca llega a un servidor. Con `''`: venía uno, pero incompleto. */
export function readInvite(hash: string): string | null {
  if (!/^#entrar\b/.test(hash)) return null;
  return /^#entrar=(ve_[\w-]{43})(?![\w-])/.exec(hash)?.[1] ?? '';
}

/**
 * Lo toma de la dirección y lo quita de ahí enseguida. No lo gasta: eso pasa al tocar el botón.
 * Cargando la página otra vez, la visita con el enlace tampoco sale en la lista del historial.
 * `recarga`: eso está por pasar, no hay que hacer nada más.
 */
export function takeInvite(): 'nada' | 'llego' | 'recarga' {
  if (IS_LOCAL) return 'nada';
  const token = readInvite(location.hash);
  if (token === null) {
    invite.value ??= recall('sessionStorage', KEY_INVITE);
    return 'nada';
  }
  const clean = location.pathname + location.search;
  hold(token);
  if (token && !session.value && recall('sessionStorage', KEY_INVITE) === token) {
    location.replace(clean);
    return 'recarga';
  }
  history.replaceState(history.state, '', clean);
  if (!token) farewell.value = 'Ese enlace está incompleto. Cópielo entero del mensaje o pídale otro a su supervisor.';
  return 'llego';
}

/** Sigue como estaba. El enlace queda sin usar. */
export function stay(): void {
  const [g] = kept.value;
  hold(null);
  kept.value = [];
  farewell.value = null;
  if (g && !session.value) grant(g);
}

export async function acceptInvite(): Promise<void> {
  const token = invite.value;
  if (!token) return;
  const warned = lastDoor.value;
  // Se mira otra vez: mientras decidía, otra persona pudo salir y dejar a esta de última puerta. Eso se dice antes de gastar el enlace.
  await start();
  if (!invite.value || (lastDoor.value && !warned)) return;
  const link = await fingerprint(token);
  try {
    const g = await api_<Granted>('/api/sesion/enlace', { body: { token } });
    for (const old of kept.value) replace(old.token, old.last);
    grant(g, link);
  } catch (e) {
    // Ya no sirve: si no había nadie dentro, queda el formulario normal con la explicación.
    if (e instanceof ApiError && e.status === 401) {
      if (inside.value.length) keep('sessionStorage', KEY_INVITE, null);
      else {
        farewell.value = e.message;
        hold(null);
      }
    }
    throw e;
  }
}

/** Cierra de una vez lo que quedó abierto por ser la última puerta. */
export async function closeAnyway(): Promise<void> {
  for (const g of kept.value) await close(g.token, true);
  kept.value = [];
  farewell.value = null;
}

/** Para mandárselo a alguien: esta misma página, sin nada más que el enlace. */
export const inviteUrl = (token: string): string => `${location.origin}${location.pathname}#entrar=${token}`;

/** Otra pestaña abrió la consola: volver a trabajar en esta. */
export function takeBack(): void {
  const s = session.value;
  if (s) enter(s.desk.operator, s.desk.company, s.role, s.token, s.remembered);
}

/* ───────── administración ───────── */

/** Por qué no se pudo, para decírselo a la persona. */
export const words = (e: unknown): string => (e instanceof ApiError ? e.message : 'No hay conexión con el servidor. Intente otra vez.');

export interface KioskRow extends KioskInfo { paired: boolean; online: boolean; bridge: boolean; codeExpiresAt: number | null }
export interface AgentRow extends OperatorInfo {
  user: string;
  role: Role;
  /** En cuántos equipos entra sin que se le pida nada. */
  devices: number;
  link: 'siempre' | 'pendiente' | null;
  linkExpiresAt: number | null;
}
/** El valor solo se ve al crearlo. Sin vencimiento: sirve siempre. */
export interface Invite { token: string; expiresAt: number | null }
export interface Pending {
  llamadas: { id: string; at: number; phone: string; customerCode: string | null; reason: string; kiosk: KioskInfo }[];
  fallas: { id: string; at: number; customerCode: string; customerName: string | null; kiosk: KioskInfo }[];
  cobros: (Pick<Payment, 'id' | 'state' | 'customerCode' | 'amountCents' | 'authCode' | 'createdAt' | 'decidedAt' | 'simulated'> & { kiosk?: KioskInfo })[];
}
export type PendingKind = keyof Pending;
export interface Pairing { code: string; expiresAt: number }
/** Lo único que se sabe de una llave guardada: nunca vuelve a salir del servidor. */
export interface VaultKey { source: 'boveda' | 'despliegue' | 'ninguna'; hint?: string; savedAt?: number; savedBy?: string | null; unreadable?: true }

export const admin = (token: string) => ({
  kiosks: async () => (await api_<{ totems: KioskRow[] }>('/api/totems', { token })).totems,
  addKiosk: (b: { name: string; place: string }) => api_<Pairing & { kiosk: KioskInfo }>('/api/totems', { token, body: b }),
  pair: (id: string) => api_<Pairing>(`/api/totems/${encodeURIComponent(id)}/codigo`, { token, method: 'POST' }),
  removeKiosk: (id: string) => api_<unknown>(`/api/totems/${encodeURIComponent(id)}`, { token, method: 'DELETE' }),
  agents: async () => (await api_<{ asesores: AgentRow[] }>('/api/asesores', { token })).asesores,
  addAgent: async (b: Pick<AgentRow, 'user' | 'name' | 'title' | 'role'>) => (await api_<{ operator: OperatorInfo }>('/api/asesores', { token, body: b })).operator,
  invite: (id: string, always: boolean) => api_<Invite>(`/api/asesores/${encodeURIComponent(id)}/enlace`, { token, body: { always } }),
  closeDevices: async (id: string) => (await api_<{ closed: number }>(`/api/asesores/${encodeURIComponent(id)}/equipos`, { token, method: 'DELETE' })).closed,
  removeAgent: (id: string) => api_<unknown>(`/api/asesores/${encodeURIComponent(id)}`, { token, method: 'DELETE' }),
  pending: () => api_<Pending>('/api/pendientes', { token }),
  resolve: (kind: PendingKind, id: string, charged = false) => api_<unknown>(`/api/pendientes/${kind}/${encodeURIComponent(id)}/resolver`, { token, body: { charged } }),
  /** Con un servidor que todavía no se ha actualizado, `sms` y `higgsfield` no vienen. */
  vault: () => api_<{ turn: VaultKey; sms?: VaultKey; higgsfield?: VaultKey }>('/api/boveda', { token }),
  saveTurnKey: async (b: { id: string; token: string }) => (await api_<{ turn: VaultKey }>('/api/boveda/turn', { token, body: b })).turn,
  testTurnKey: () => api_<unknown>('/api/boveda/turn/probar', { token, method: 'POST' }),
  saveSmsKey: async (b: { service: string; id: string; secret: string }) => (await api_<{ sms: VaultKey }>('/api/boveda/sms', { token, body: b })).sms,
  /** Manda un mensaje de verdad. */
  testSmsKey: (phone: string) => api_<unknown>('/api/boveda/sms/probar', { token, body: { phone } }),
  dropSmsKey: async () => (await api_<{ sms: VaultKey }>('/api/boveda/sms', { token, method: 'DELETE' })).sms,
  saveHiggsfieldKey: async (b: { id: string; secret: string }) => (await api_<{ higgsfield: VaultKey }>('/api/boveda/higgsfield', { token, body: b })).higgsfield,
  testHiggsfieldKey: () => api_<unknown>('/api/boveda/higgsfield/probar', { token, method: 'POST' }),
  dropHiggsfieldKey: async () => (await api_<{ higgsfield: VaultKey }>('/api/boveda/higgsfield', { token, method: 'DELETE' })).higgsfield,
  dropTurnKey: async () => (await api_<{ turn: VaultKey }>('/api/boveda/turn', { token, method: 'DELETE' })).turn,
  bridgeSecret: async (id: string) => (await api_<{ secret: string }>(`/api/totems/${encodeURIComponent(id)}/puente`, { token, method: 'POST' })).secret,
});

/** Las imágenes: lo mismo que `api_`, pero con bytes en lugar de JSON. */
async function bytes_(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(API_URL + path, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body instanceof Blob && init.body.type ? { 'content-type': init.body.type } : {}) } });
  if (r.ok) return r;
  const data = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  throw new ApiError(r.status, data?.error?.code ?? 'error', data?.error?.message ?? 'No se pudo completar la solicitud.');
}

/** Lo que cada quien estaba viendo: el `at` de cada foto. Si ya es otro, el servidor contesta 409 y no cambia ni cobra nada. */
export type Seen = Partial<Record<StillId, number | undefined>>;
export interface PhotoUpdate {
  /** Sin ella cambian solo los datos. */
  image?: Blob;
  data: object;
  at: number | undefined;
  /** De dónde salió: el retrato escogido para la base, y el `at` de la base para las demás. */
  from: number | null | undefined;
  /** No es la que entregó Higgsfield. */
  own?: boolean;
}

export const humans = (token: string) => {
  const at = (id: string, rest = '') => `/api/humanos/${encodeURIComponent(id)}${rest}`;
  const get = async (path: string, signal?: AbortSignal, cache?: RequestCache) => bytes_(token, path, { ...(signal ? { signal } : {}), ...(cache ? { cache } : {}) });
  return {
    list: async () => (await api_<{ humanos: HumanSummary[] }>('/api/humanos', { token })).humanos,
    create: (persona: Persona) => api_<HumanProject>('/api/humanos', { token, body: { persona } }),
    one: (id: string, signal?: AbortSignal) => api_<HumanProject>(at(id), { token, ...(signal ? { signal } : {}) }),
    remove: (id: string) => api_<unknown>(at(id), { token, method: 'DELETE' }),
    orderPortraits: (id: string, cents: number, seen: number | undefined) => api_<HumanProject>(at(id, '/retratos'), { token, body: { cents, seen } }),
    choose: (id: string, n: number) => api_<HumanProject>(at(id, '/retrato'), { token, body: { n } }),
    ownPortrait: async (id: string, image: Blob) => (await bytes_(token, at(id, '/retrato/propio'), { method: 'POST', body: image })).json() as Promise<HumanProject>,
    portrait: async (id: string, n: number, signal?: AbortSignal) => (await get(at(id, `/retratos/${n}`), signal)).blob(),
    orderPhotos: (id: string, photos: readonly StillId[], cents: number, seen: Seen) => api_<HumanProject>(at(id, '/fotos'), { token, body: { photos, cents, seen } }),
    /** La foto tal como salió de Higgsfield. */
    raw: async (id: string, photo: StillId, signal?: AbortSignal) => (await get(at(id, `/fotos/${photo}`), signal)).blob(),
    unusable: (id: string, photo: StillId, seen: number, problem: string) => api_<HumanProject>(at(id, `/fotos/${photo}/fallo`), { token, body: { problem, at: seen } }),
    file: (id: string, name: string, o: { v?: string; signal?: AbortSignal; fresh?: boolean } = {}) => get(at(id, `/archivos/${name}${o.v ? `?v=${o.v}` : ''}`), o.signal, o.fresh ? 'no-cache' : undefined),
    /** La imagen y sus datos, en una sola petición: queda todo o nada. */
    savePhoto: async (id: string, photo: StillId, u: PhotoUpdate, signal: AbortSignal) => {
      const body = new FormData();
      for (const [k, v] of Object.entries({ ...u, data: JSON.stringify(u.data), own: u.own || null })) if (v != null) body.append(k, v instanceof Blob ? v : String(v));
      return (await bytes_(token, at(id, `/fotos/${photo}`), { method: 'POST', body, signal })).json() as Promise<HumanProject>;
    },
    publish: (id: string, pack: HumanPack, seen: Seen) => api_<HumanProject>(at(id, '/publicar'), { token, body: { pack, seen } }),
    use: async (id: string) => (await api_<{ humanos: HumanSummary[] }>(at(id, '/usar'), { token, method: 'POST' })).humanos,
    use3d: async () => (await api_<{ humanos: HumanSummary[] }>('/api/humanos/usar-3d', { token, method: 'POST' })).humanos,
    active: () => api_<{ pack: HumanPack | null; version?: number }>('/api/humanos/activo', { token }),
  };
};
export type Humans = ReturnType<typeof humans>;

export const serverHost = (): string => API_URL.replace(/^https?:\/\//, '');
