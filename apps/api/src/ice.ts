import type { IceServer } from '@ventanilla/core';
import { LIFE } from './config.ts';

/** Sin TURN la llamada funciona en casi todas las redes; con él, también detrás de las más cerradas. */
export const STUN_ONLY: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }];

export const hasTurn = (env: Env): boolean => !!env.TURN_KEY_ID && !!env.TURN_KEY_API_TOKEN;

/** Credenciales nuevas para cada llamada. Si Cloudflare no contesta, la llamada sale igual con STUN. */
export async function iceServers(env: Env): Promise<IceServer[]> {
  if (!hasTurn(env)) return STUN_ONLY;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID!)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: LIFE.turnSeconds }),
      signal: AbortSignal.timeout(LIFE.turnMs),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const servers = readServers(await r.json());
    return servers.length ? servers : STUN_ONLY;
  } catch (e) {
    console.error('turn no disponible', e instanceof Error ? e.message : '');
    return STUN_ONLY;
  }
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
