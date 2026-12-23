import { signal } from '@preact/signals';
import { DEMO_COMPANY, type HumanPack, type HumanProject, type HumanSummary, type KioskInfo, type OperatorInfo, type Payment, type Persona, type ShotId } from '@ventanilla/core';
import { API_URL, ApiError, api_, IS_LOCAL } from '../lib/config.ts';
import { linkOperatorLocal, linkOperatorRemote } from '../lib/link.ts';
import { Desk } from './desk.ts';

export type Role = 'asesor' | 'supervisor';
interface Granted { token: string; operator: OperatorInfo; role: Role; expiresAt: number; remembered?: boolean }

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
/** El enlace con que llegó y que todavía no ha usado. */
export const invite = signal<string | null>(null);
/** La sesión guardada que ya había al llegar con un enlace. */
const kept = signal<Granted | null>(null);

/* Recordada, la sesión vive en el equipo (`localStorage`). Si no, solo en la pestaña: en una oficina la computadora se comparte. */
const KEY_TOKEN = 'ventanilla.asesor.sesion';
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
const saved = (): string[] => [...new Set([sessionStorage.getItem(KEY_TOKEN), localStorage.getItem(KEY_TOKEN)])].filter((t) => t !== null);

/** Borra solo esa ficha: otra pestaña pudo haber entrado ya con una nueva. */
function forget(token: string): void {
  for (const store of [sessionStorage, localStorage]) if (store.getItem(KEY_TOKEN) === token) store.removeItem(KEY_TOKEN);
}

const closeSession = (token: string): void => void api_('/api/sesion', { method: 'DELETE', token }).catch(() => undefined);

function grant(g: Granted): void {
  const remembered = g.remembered === true;
  (remembered ? localStorage : sessionStorage).setItem(KEY_TOKEN, g.token);
  if (remembered) sessionStorage.removeItem(KEY_TOKEN);
  invite.value = null;
  kept.value = null;
  enter(g.operator, server.value?.company.name ?? 'su compañía', g.role, g.token, remembered);
}

export async function signIn(user: string, key: string, remember: boolean): Promise<void> {
  grant(await api_<Granted>('/api/sesion', { body: { user: user.trim().toLowerCase(), key, ...(remember ? { remember } : {}) } }));
}

export async function install(i: { setupToken: string; user: string; name: string; title: string; key: string }): Promise<void> {
  grant(await api_<Granted>('/api/instalacion', { body: { ...i, user: i.user.trim().toLowerCase(), remember: true } }));
}

/** Al abrir la página: pregunta por el servidor y recupera la sesión guardada. */
export async function start(): Promise<void> {
  if (IS_LOCAL) {
    if (sessionStorage.getItem(KEY_IN)) {
      const n = savedName();
      enterLocal(n.name, n.title);
    }
    return;
  }
  server.value = await api_<ServerState>('/api/estado');
  for (const token of saved()) {
    try {
      const g = { ...(await api_<Omit<Granted, 'token'>>('/api/sesion', { token })), token };
      // Llegó con un enlace: antes de abrir la consola escoge con cuál de las dos sigue.
      if (invite.value) kept.value = g;
      else grant(g);
      return;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) throw e;
      forget(token);
    }
  }
}

export function leave(why: string | null = null): void {
  const s = session.value;
  if (!s) return;
  // Al salir, el equipo queda sin ninguna ficha, ni aquí ni en el servidor. Si lo sacaron, solo se olvida la que ya no sirve.
  for (const token of !s.token ? [] : why ? [s.token] : new Set([s.token, ...saved()])) {
    if (!why) closeSession(token);
    forget(token);
  }
  sessionStorage.removeItem(KEY_IN);
  s.desk.dispose();
  session.value = null;
  farewell.value = why;
}

/* ───────── entrar con enlace ───────── */

/** El enlace va en el fragmento, que nunca llega a un servidor. Con `''`: venía uno, pero incompleto. */
export function readInvite(hash: string): string | null {
  if (!/^#entrar\b/.test(hash)) return null;
  return /^#entrar=(ve_[\w-]{43})(?![\w-])/.exec(hash)?.[1] ?? '';
}

/** Lo toma de la dirección y lo quita de ahí enseguida. No lo gasta: eso pasa al tocar el botón. */
export function takeInvite(): boolean {
  const token = IS_LOCAL ? null : readInvite(location.hash);
  if (token === null) return false;
  history.replaceState(history.state, '', location.pathname + location.search);
  if (token) invite.value = token;
  else farewell.value = 'Ese enlace está incompleto. Cópielo entero del mensaje o pídale otro a su supervisor.';
  return token !== '';
}

/** Quién está dentro de este equipo mientras decide qué hacer con el enlace. */
export const present = (): OperatorInfo | null => session.value?.desk.operator ?? kept.value?.operator ?? null;

/** Sigue como estaba. El enlace queda sin usar. */
export function stay(): void {
  const g = kept.value;
  invite.value = null;
  kept.value = null;
  if (g) grant(g);
}

export async function acceptInvite(): Promise<void> {
  const token = invite.value;
  if (!token) return;
  try {
    const g = await api_<Granted>('/api/sesion/enlace', { body: { token } });
    for (const old of new Set([...(session.value ? [session.value.token] : []), ...saved()])) {
      closeSession(old);
      forget(old);
    }
    grant(g);
  } catch (e) {
    // Ya no sirve: si no había nadie dentro, queda el formulario normal con la explicación.
    if (e instanceof ApiError && e.status === 401 && !present()) {
      farewell.value = e.message;
      invite.value = null;
    }
    throw e;
  }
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
  /** Con un servidor que todavía no se ha actualizado, `higgsfield` no viene. */
  vault: () => api_<{ turn: VaultKey; higgsfield?: VaultKey }>('/api/boveda', { token }),
  saveTurnKey: async (b: { id: string; token: string }) => (await api_<{ turn: VaultKey }>('/api/boveda/turn', { token, body: b })).turn,
  testTurnKey: () => api_<unknown>('/api/boveda/turn/probar', { token, method: 'POST' }),
  saveHiggsfieldKey: async (b: { id: string; secret: string }) => (await api_<{ higgsfield: VaultKey }>('/api/boveda/higgsfield', { token, body: b })).higgsfield,
  testHiggsfieldKey: () => api_<unknown>('/api/boveda/higgsfield/probar', { token, method: 'POST' }),
  dropHiggsfieldKey: async () => (await api_<{ higgsfield: VaultKey }>('/api/boveda/higgsfield', { token, method: 'DELETE' })).higgsfield,
  dropTurnKey: async () => (await api_<{ turn: VaultKey }>('/api/boveda/turn', { token, method: 'DELETE' })).turn,
  bridgeSecret: async (id: string) => (await api_<{ secret: string }>(`/api/totems/${encodeURIComponent(id)}/puente`, { token, method: 'POST' })).secret,
});

/** Imágenes y videos: lo mismo que `api_`, pero con bytes en lugar de JSON. */
async function bytes_(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(API_URL + path, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body instanceof Blob && init.body.type ? { 'content-type': init.body.type } : {}) } });
  if (r.ok) return r;
  const data = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  throw new ApiError(r.status, data?.error?.code ?? 'error', data?.error?.message ?? 'No se pudo completar la solicitud.');
}

export const humans = (token: string) => {
  const at = (id: string, rest = '') => `/api/humanos/${encodeURIComponent(id)}${rest}`;
  const get = async (path: string, signal?: AbortSignal, cache?: RequestCache) => bytes_(token, path, { ...(signal ? { signal } : {}), ...(cache ? { cache } : {}) });
  return {
    list: async () => (await api_<{ humanos: HumanSummary[] }>('/api/humanos', { token })).humanos,
    create: (persona: Persona) => api_<HumanProject>('/api/humanos', { token, body: { persona } }),
    one: (id: string) => api_<HumanProject>(at(id), { token }),
    remove: (id: string) => api_<unknown>(at(id), { token, method: 'DELETE' }),
    orderPortraits: (id: string, cents: number) => api_<HumanProject>(at(id, '/retratos'), { token, body: { cents } }),
    choose: (id: string, n: number) => api_<HumanProject>(at(id, '/retrato'), { token, body: { n } }),
    ownPortrait: async (id: string, image: Blob) => (await bytes_(token, at(id, '/retrato/propio'), { method: 'POST', body: image })).json() as Promise<HumanProject>,
    portrait: async (id: string, n: number, signal?: AbortSignal) => (await get(at(id, `/retratos/${n}`), signal)).blob(),
    /** `again`: el `at` de la toma ya lista que se quiere repetir. */
    film: (id: string, shots: ShotId[], cents: number, again?: number) => api_<HumanProject>(at(id, '/tomas'), { token, body: { shots, cents, again } }),
    /** La toma tal como salió de Higgsfield. */
    raw: async (id: string, shot: ShotId, signal?: AbortSignal) => get(at(id, `/tomas/${shot}`), signal),
    unusable: (id: string, shot: ShotId, seen: number, problem: string) => api_<HumanProject>(at(id, `/tomas/${shot}/fallo`), { token, body: { problem, at: seen } }),
    file: (id: string, name: string, o: { v?: string; signal?: AbortSignal; fresh?: boolean } = {}) => get(at(id, `/archivos/${name}${o.v ? `?v=${o.v}` : ''}`), o.signal, o.fresh ? 'no-cache' : undefined),
    putPart: (id: string, name: string, part: number, of: number, body: Blob, shot?: ShotId, signal?: AbortSignal) =>
      bytes_(token, at(id, `/archivos/${name}?parte=${part}&de=${of}${shot ? `&toma=${shot}` : ''}`), { method: 'POST', body, ...(signal ? { signal } : {}) }),
    publish: (id: string, pack: HumanPack) => api_<HumanProject>(at(id, '/publicar'), { token, body: { pack } }),
    use: async (id: string) => (await api_<{ humanos: HumanSummary[] }>(at(id, '/usar'), { token, method: 'POST' })).humanos,
    use3d: async () => (await api_<{ humanos: HumanSummary[] }>('/api/humanos/usar-3d', { token, method: 'POST' })).humanos,
    active: () => api_<{ pack: HumanPack | null; version?: number }>('/api/humanos/activo', { token }),
  };
};
export type Humans = ReturnType<typeof humans>;

export const serverHost = (): string => API_URL.replace(/^https?:\/\//, '');
