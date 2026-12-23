import { signal } from '@preact/signals';
import { DEMO_COMPANY, type HumanPack, type HumanProject, type HumanSummary, type KioskInfo, type OperatorInfo, type Payment, type Persona, type StillId } from '@ventanilla/core';
import { API_URL, ApiError, api_, IS_LOCAL } from '../lib/config.ts';
import { linkOperatorLocal, linkOperatorRemote } from '../lib/link.ts';
import { Desk } from './desk.ts';

export type Role = 'asesor' | 'supervisor';
interface Granted { token: string; operator: OperatorInfo; role: Role; expiresAt: number }

export interface Session {
  desk: Desk;
  role: Role;
  /** Vacío en la demo local. */
  token: string;
}

export const session = signal<Session | null>(null);
/** Por qué volvió a la entrada: sesión vencida, usuario dado de baja… */
export const farewell = signal<string | null>(null);

/* La sesión vive en la pestaña, no en el equipo: en una oficina la computadora se comparte. */
const KEY_TOKEN = 'ventanilla.asesor.sesion';
const KEY_NAME = 'ventanilla.asesor.nombre';
const KEY_IN = 'ventanilla.asesor.dentro';

function enter(operator: OperatorInfo, company: string, role: Role, token: string): void {
  farewell.value = null;
  session.value?.desk.dispose();
  session.value = { desk: new Desk(operator, company, token ? linkOperatorRemote(token) : linkOperatorLocal(operator)), role, token };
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

function grant(g: Granted): void {
  sessionStorage.setItem(KEY_TOKEN, g.token);
  enter(g.operator, server.value?.company.name ?? 'su compañía', g.role, g.token);
}

export async function signIn(user: string, key: string): Promise<void> {
  grant(await api_<Granted>('/api/sesion', { body: { user: user.trim().toLowerCase(), key } }));
}

export async function install(i: { setupToken: string; user: string; name: string; title: string; key: string }): Promise<void> {
  grant(await api_<Granted>('/api/instalacion', { body: { ...i, user: i.user.trim().toLowerCase() } }));
}

/** Al abrir la página: pregunta por el servidor y recupera la sesión de esta pestaña. */
export async function start(): Promise<void> {
  if (IS_LOCAL) {
    if (sessionStorage.getItem(KEY_IN)) {
      const n = savedName();
      enterLocal(n.name, n.title);
    }
    return;
  }
  server.value = await api_<ServerState>('/api/estado');
  const token = sessionStorage.getItem(KEY_TOKEN);
  if (!token) return;
  try {
    const s = await api_<Omit<Granted, 'token'>>('/api/sesion', { token });
    grant({ ...s, token });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) sessionStorage.removeItem(KEY_TOKEN);
    else throw e;
  }
}

export function leave(why: string | null = null): void {
  const s = session.value;
  if (!s) return;
  if (s.token && !why) void api_('/api/sesion', { method: 'DELETE', token: s.token }).catch(() => undefined);
  sessionStorage.removeItem(KEY_TOKEN);
  sessionStorage.removeItem(KEY_IN);
  s.desk.dispose();
  session.value = null;
  farewell.value = why;
}

/** Otra pestaña abrió la consola: volver a trabajar en esta. */
export function takeBack(): void {
  const s = session.value;
  if (s) enter(s.desk.operator, s.desk.company, s.role, s.token);
}

/* ───────── administración ───────── */

/** Por qué no se pudo, para decírselo a la persona. */
export const words = (e: unknown): string => (e instanceof ApiError ? e.message : 'No hay conexión con el servidor. Intente otra vez.');

export interface KioskRow extends KioskInfo { paired: boolean; online: boolean; bridge: boolean; codeExpiresAt: number | null }
export interface AgentRow extends OperatorInfo { user: string; role: Role }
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
  addAgent: (b: Omit<AgentRow, 'id'> & { key: string }) => api_<unknown>('/api/asesores', { token, body: b }),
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
