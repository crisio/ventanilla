import type { IceServer } from '@ventanilla/core';
import { LIFE } from './config.ts';
import { ApiError, bad, notFound, within, type Fields } from './http.ts';
import { dropVault, readVault, saveVault, type VaultNote } from './vault.ts';

/** Sin TURN la llamada funciona en casi todas las redes; con él, también detrás de las más cerradas. */
export const STUN_ONLY: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }];

interface TurnKey { id: string; token: string }
const TURN = 'turn';

export interface TurnStatus extends Partial<VaultNote> {
  /** De dónde sale la que se está usando. "despliegue": los secretos TURN_KEY_* del Worker. */
  source: 'boveda' | 'despliegue' | 'ninguna';
  /** Hay una en la bóveda, pero ya no abre: hay que escribirla otra vez. */
  unreadable?: true;
}

const deployed = (env: Env): TurnKey | null =>
  env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN ? { id: env.TURN_KEY_ID, token: env.TURN_KEY_API_TOKEN } : null;

/** La de la bóveda manda. La del despliegue sirve mientras no haya otra, o si la bóveda no abre. */
async function findKey(env: Env): Promise<{ key: TurnKey | null; status: TurnStatus }> {
  const saved = await readVault<TurnKey>(env, TURN);
  if (saved?.value) {
    const { value, ...note } = saved;
    return { key: value, status: { source: 'boveda', ...note } };
  }
  const key = deployed(env);
  return { key, status: { source: key ? 'despliegue' : 'ninguna', ...(saved ? { unreadable: true } : {}) } };
}
export const turnStatus = async (env: Env): Promise<TurnStatus> => (await findKey(env)).status;

const ask = (k: TurnKey, ttl: number): Promise<Response> =>
  fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(k.id)}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { authorization: `Bearer ${k.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl }),
    signal: AbortSignal.timeout(LIFE.turnMs),
  });

/** Credenciales nuevas para cada llamada. Si algo falla, la llamada sale igual con STUN. */
export async function iceServers(env: Env): Promise<IceServer[]> {
  try {
    const key = await within(findKey(env), LIFE.vaultMs).then((f) => f.key, () => deployed(env));
    if (!key) return STUN_ONLY;
    const r = await ask(key, LIFE.turnSeconds);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const servers = readServers(await r.json());
    return servers.length ? servers : STUN_ONLY;
  } catch (e) {
    console.error('turn no disponible', e instanceof Error ? e.message : '');
    return STUN_ONLY;
  }
}

/** Pide una credencial de un minuto: es la única forma de saber si la llave sirve. */
async function check(k: TurnKey): Promise<void> {
  const r = await ask(k, 60).catch(() => null);
  if (r?.ok && readServers(await r.json().catch(() => null)).length > 0) return;
  if (r && [400, 401, 403, 404].includes(r.status)) throw new ApiError(400, 'llave_rechazada', 'Cloudflare no aceptó esa llave. Revise que el identificador y la llave sean del mismo servidor TURN y que estén completos.');
  throw new ApiError(503, 'sin_respuesta', 'Cloudflare no contestó, así que no se pudo comprobar la llave. Pruebe de nuevo en un momento.');
}

export async function testTurn(env: Env): Promise<void> {
  const { key } = await findKey(env);
  if (!key) throw notFound('Todavía no hay una llave de TURN.');
  await check(key);
}

/** Solo se guarda si Cloudflare la acepta: una llave mal copiada no reemplaza a una que sirve. */
export async function saveTurn(env: Env, by: string, f: Fields): Promise<TurnStatus> {
  const text = (v: unknown, ok: RegExp): string => (typeof v === 'string' && ok.test(v.trim()) ? v.trim() : '');
  const key = { id: text(f.id, /^[\w-]{8,128}$/), token: text(f.token, /^[!-~]{16,512}$/) };
  if (!key.id || !key.token) throw bad('Copie completos el identificador y la llave, sin espacios.');
  await check(key);
  await saveVault(env, by, TURN, key, key.id.slice(-4));
  return turnStatus(env);
}

export async function dropTurn(env: Env, by: string): Promise<TurnStatus> {
  if (!(await dropVault(env, by, TURN))) throw notFound('Esa llave ya no está en la bóveda.');
  return turnStatus(env);
}

function readServers(v: unknown): IceServer[] {
  const list = (v as { iceServers?: unknown } | null)?.iceServers;
  if (!Array.isArray(list)) return [];
  return (list as Record<string, unknown>[]).flatMap((s) => {
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls])
      // Los navegadores bloquean el puerto 53 y solo atrasa la conexión. Ojo: 5349 sí sirve.
      .filter((u): u is string => typeof u === 'string' && !/:53(\?|$)/.test(u));
    if (urls.length === 0) return [];
    return [{ urls, ...(typeof s.username === 'string' ? { username: s.username } : {}), ...(typeof s.credential === 'string' ? { credential: s.credential } : {}) }];
  });
}
