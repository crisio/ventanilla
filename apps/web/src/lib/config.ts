/**
 * Con `VITE_API_URL` el sitio habla con el Worker. Sin ella (o con `?demo`) todo
 * corre en este navegador: sirve para enseñarlo sin montar nada.
 */
const api = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const q = new URLSearchParams(location.search);
const forced = q.has('demo');

export const API_URL = api;
export const IS_LOCAL = forced || api === '';
/** `?solo`: el tótem de la demostración sin consola, en un teléfono. Todo pasa en esa página. */
export const SOLO = IS_LOCAL && q.has('solo');
/** `?app`: el tótem que un cliente abre en su teléfono desde la app, con el servidor y su propia cuenta. */
export const APP = !IS_LOCAL && q.has('app');
/** Se atiende en un teléfono en la mano, no en la pantalla de una oficina. */
export const ON_PHONE = SOLO || APP;
export const BASE = import.meta.env.BASE_URL;
export const page = (path: string): string => `${BASE}${path}${IS_LOCAL && api !== '' ? '?demo' : ''}`;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export async function api_<T>(path: string, init: { method?: string; token?: string | undefined; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(API_URL + path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  const data = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!r.ok) throw new ApiError(r.status, data?.error?.code ?? 'error', data?.error?.message ?? 'No se pudo completar la solicitud.');
  return data as T;
}
