import { FILMING } from '@ventanilla/core';
import { LIFE } from './config.ts';
import { ApiError, bad, notFound, within, type Fields } from './http.ts';
import { sniff } from './human-files.ts';
import { dropVault, readVault, saveVault, type VaultNote } from './vault.ts';

/** Todo lo que habla con Higgsfield: la llave, los pedidos, preguntar por ellos y bajar lo que entregó. */

const API = 'https://api.higgsfield.ai';
const NAME = 'higgsfield';

export interface FilmKey { id: string; secret: string }
export interface HiggsfieldStatus extends Partial<VaultNote> {
  source: 'boveda' | 'ninguna';
  /** Hay una guardada, pero ya no abre: hay que escribirla otra vez. */
  unreadable?: true;
}

/* ───────── la llave ───────── */

export async function findFilmKey(env: Env): Promise<{ key: FilmKey | null; status: HiggsfieldStatus }> {
  const saved = await readVault<FilmKey>(env, NAME);
  if (!saved?.value) return { key: null, status: { source: 'ninguna', ...(saved ? { unreadable: true } : {}) } };
  const { value, ...note } = saved;
  return { key: value, status: { source: 'boveda', ...note } };
}
export const higgsfieldStatus = async (env: Env): Promise<HiggsfieldStatus> => (await findFilmKey(env)).status;

const ask = (k: FilmKey, path: string, ms: number, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> =>
  fetch(`${API}/${path}`, {
    ...init,
    headers: { ...init.headers, accept: 'application/json', authorization: `Key ${k.id}:${k.secret}` },
    // Seguir una redirección le daría la llave a otra dirección.
    redirect: 'manual',
    signal: AbortSignal.timeout(ms),
  });

/** Pregunta por un pedido que no existe: no cuesta nada, y solo contesta 401 si la llave no sirve. */
async function check(k: FilmKey): Promise<void> {
  const r = await ask(k, 'requests/00000000-0000-0000-0000-000000000000/status', LIFE.higgsfieldMs).catch(() => null);
  await r?.body?.cancel();
  if (r && [200, 400, 403, 404, 422].includes(r.status)) return;
  if (r?.status === 401) throw new ApiError(400, 'llave_rechazada', 'Higgsfield no aceptó esa llave. Revise que el identificador y el secreto sean de la misma llave y que estén completos.');
  throw new ApiError(503, 'sin_respuesta', 'Higgsfield no contestó, así que no se pudo comprobar la llave. Pruebe de nuevo en un momento.');
}

export async function testHiggsfield(env: Env): Promise<void> {
  const { key } = await findFilmKey(env);
  if (!key) throw notFound('Todavía no hay una llave de Higgsfield.');
  await check(key);
}

/** Solo se guarda si Higgsfield la acepta: una llave mal copiada no reemplaza a una que sirve. */
export async function saveHiggsfield(env: Env, by: string, f: Fields): Promise<HiggsfieldStatus> {
  const text = (v: unknown, ok: RegExp): string => (typeof v === 'string' && ok.test(v.trim()) ? v.trim() : '');
  const key = { id: text(f.id, /^[\w-]{8,128}$/), secret: text(f.secret, /^[!-~]{16,512}$/) };
  if (!key.id || !key.secret) throw bad('Copie completos el identificador y el secreto, sin espacios.');
  await check(key);
  await saveVault(env, by, NAME, key, key.id.slice(-4));
  return higgsfieldStatus(env);
}

export async function dropHiggsfield(env: Env, by: string): Promise<HiggsfieldStatus> {
  if (!(await dropVault(env, by, NAME))) throw notFound('Esa llave ya no está en la bóveda.');
  return higgsfieldStatus(env);
}

/* ───────── pedir ───────── */

/** `free`: es seguro que no cobró. `stop`: a las que siguen les pasaría lo mismo. */
export interface Refusal { problem: string; free: boolean; stop?: true }

export const BAD_KEY = 'Higgsfield ya no acepta la llave guardada. Escríbala otra vez en Administrar, Llaves.';
export const UNKNOWN: Refusal = { problem: 'No supimos si Higgsfield recibió el pedido. Revise en su cuenta de Higgsfield si la está haciendo antes de pedirla otra vez.', free: false, stop: true };

const REQUEST_ID = /^[\w-]{1,100}$/;

/** Nunca reintenta por su cuenta: repetir un pedido que sí llegó es pagarlo dos veces. */
export async function order(k: FilmKey, path: string, input: object, once: string): Promise<{ requestId: string } | Refusal> {
  try {
    const r = await ask(k, path, LIFE.orderMs, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': once }, body: JSON.stringify(input) });
    const answer = (await r.json().catch(() => null)) as { request_id?: unknown; detail?: unknown } | null;
    if (r.ok) return typeof answer?.request_id === 'string' && REQUEST_ID.test(answer.request_id) ? { requestId: answer.request_id } : UNKNOWN;
    if (r.status === 401) return { problem: BAD_KEY, free: true, stop: true };
    if (r.status === 402 || r.status === 403) return { problem: 'No alcanzan los créditos de la API de Higgsfield, que son aparte de la suscripción. Recargue en su cuenta de Higgsfield y pídala otra vez. No se cobró nada.', free: true, stop: true };
    if (r.status === 429) return { problem: 'Higgsfield tiene muchos pedidos en este momento. Espere un minuto y pídala otra vez. No se cobró nada.', free: true, stop: true };
    // 408 y 409: pudo haberlo recibido.
    if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 409) return { problem: `Higgsfield no aceptó el pedido y no lo cobró.${said(answer?.detail, k)}`, free: true };
    console.error('higgsfield: pedido', r.status);
  } catch (e) {
    console.error('higgsfield: pedido', e instanceof Error ? e.name : '');
  }
  return UNKNOWN;
}

/** `detail` es un texto o una lista de `{loc, msg}`. Viene en inglés: es la única pista de qué corregir. Se guarda y se ve: si repite la llave, se tapa. */
function said(detail: unknown, k: FilmKey): string {
  const list = Array.isArray(detail) ? (detail as { msg?: unknown }[]).map((d) => d?.msg) : [detail];
  const text = list.filter((x) => typeof x === 'string').join('; ').replaceAll(k.secret, '•••').replaceAll(k.id, '•••').replace(/[\s\u0000-\u001f]+/g, ' ').trim();
  return text ? ` Dijo: “${text.slice(0, 160)}”.` : '';
}

/* ───────── preguntar ───────── */

export type Progress = 'sigue' | 'llave' | { urls: string[] } | Refusal;

/** La respuesta puede traer imágenes y video a la vez: solo cuenta lo que se pidió. */
export async function progress(k: FilmKey, requestId: string, kind: 'image' | 'video'): Promise<Progress> {
  const r = await ask(k, `requests/${requestId}/status`, LIFE.higgsfieldMs).catch(() => null);
  const v = (await r?.json().catch(() => null)) as { status?: unknown; images?: unknown; video?: { url?: unknown } | null } | null;
  if (r?.status === 401) return 'llave';
  if (!r?.ok) return 'sigue';
  switch (v?.status) {
    case 'completed': {
      const found = kind === 'video' ? [v.video] : Array.isArray(v.images) ? (v.images as { url?: unknown }[]) : [];
      const urls = found.map((x) => x?.url).filter((u): u is string => typeof u === 'string' && isPublicUrl(u));
      return urls.length > 0 ? { urls } : { problem: 'Higgsfield dijo que terminó, pero no entregó nada. Búsquela en su cuenta de Higgsfield.', free: false };
    }
    case 'nsfw': return { problem: 'La moderación de Higgsfield la rechazó. No se cobró. Cambie la descripción o el retrato, o pruebe otra vez: a veces pasa a la segunda.', free: true };
    case 'failed': return { problem: 'Higgsfield no pudo hacerla. No se cobró. Pídala otra vez.', free: true };
    case 'canceled': return { problem: 'Se canceló desde la cuenta de Higgsfield. Pídala otra vez si la necesita.', free: false };
    default: return 'sigue';
  }
}

/* ───────── bajar ───────── */

/** Solo https y a un dominio: nunca a una dirección IP ni a un equipo de la red. */
const isPublicUrl = (text: string): boolean => {
  const u = URL.parse(text);
  return u?.protocol === 'https:' && u.port === '' && u.username === '' && /\.[a-z][a-z0-9-]+$/.test(u.hostname);
};

async function follow(url: string, method = 'GET'): Promise<Response | null> {
  for (let hops = 0; hops < 4; hops++) {
    if (!isPublicUrl(url)) return null;
    const r = await fetch(url, { method, redirect: 'manual' });
    if (r.status < 300 || r.status >= 400) return r;
    await r.body?.cancel();
    url = URL.parse(r.headers.get('location') ?? '', url)?.href ?? '';
  }
  return null;
}

export interface Result { type: string; size: number | null; chunks: AsyncGenerator<Uint8Array> }

/** Abre lo que Higgsfield entregó. El tipo sale de los primeros bytes, no de lo que diga el otro servidor. */
export async function openResult(url: string, kind: 'image' | 'video', max: number): Promise<Result> {
  const silent = (): ApiError => new ApiError(503, 'sin_respuesta', 'Higgsfield no contestó. Pruebe de nuevo en un momento.');
  const r = await within(follow(url), LIFE.higgsfieldMs).catch(() => undefined);
  if (r === undefined || (r && (r.status === 429 || r.status >= 500))) {
    await r?.body?.cancel();
    throw silent();
  }
  if (!r?.ok || !r.body) {
    await r?.body?.cancel();
    throw new ApiError(404, 'ya_no_esta', 'Higgsfield ya no tiene ese archivo. Hay que pedirlo otra vez.');
  }
  const strange = (): ApiError => new ApiError(415, 'formato_no_valido', `Higgsfield entregó algo que no es ${kind === 'image' ? 'una imagen' : 'un video'} o que pesa demasiado.`);
  const size = r.headers.has('content-encoding') ? null : Number(r.headers.get('content-length')) || null;
  const reader = r.body.getReader();
  const first = await reader.read().catch(() => { throw silent(); });
  const type = first.value ? sniff(first.value) : null;
  const claimed = r.headers.get('content-type') ?? '';
  if (!type?.startsWith(`${kind}/`) || /html|json|xml/i.test(claimed) || (size ?? 0) > max) {
    await reader.cancel().catch(() => undefined);
    throw strange();
  }
  async function* chunks(): AsyncGenerator<Uint8Array> {
    let sent = 0;
    try {
      for (let piece = first.value; piece; piece = (await reader.read()).value) {
        sent += piece.byteLength;
        if (sent > max) throw strange();
        yield piece;
      }
    } finally {
      // También si quien lee se fue a la mitad.
      await reader.cancel().catch(() => undefined);
    }
  }
  return { type, size, chunks: chunks() };
}

/** ¿Todavía se puede ver ahí? Se usa antes de darle a Higgsfield la dirección de su propio retrato. */
export const stillThere = async (url: string): Promise<boolean> => (await within(follow(url, 'HEAD'), LIFE.higgsfieldMs).catch(() => null))?.ok === true;

/** Cuatro retratos, hacia arriba y en centavos, igual que `filmingCents`. */
export const PORTRAIT_CENTS = Math.ceil(FILMING.portrait.batch * FILMING.portrait.usdPerImage * 100 - 1e-6);
