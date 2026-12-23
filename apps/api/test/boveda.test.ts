import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Login } from '../src/auth.ts';
import { iceServers, STUN_ONLY, type TurnStatus } from '../src/ice.ts';
import worker from '../src/index.ts';
import { audits, installSupervisor, newKiosk, newOperator, request, type Call } from './kit.ts';

let boss: Login;
beforeAll(async () => { boss = await installSupervisor(); });
afterEach(() => vi.restoreAllMocks());

const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TOKEN = 'ficha-secreta-de-turn-que-nadie-debe-ver-0123456789';
const RELAY = { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' };
const cloudflare = (r: () => Response | Promise<Response> = () => Response.json({ iceServers: [RELAY] }, { status: 201 })) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => r());

async function call(path: string, o: Call = {}, e: Env = env): Promise<{ status: number; text: string; data: { turn: TurnStatus; error?: { code: string; message: string } } }> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(request(path, o), e, ctx);
  const text = await r.text();
  await waitOnExecutionContext(ctx);
  return { status: r.status, text, data: JSON.parse(text) as { turn: TurnStatus } };
}
const save = (body: unknown = { id: ID, token: TOKEN }, token = boss.token) => call('/api/boveda/turn', { token, body });

describe('bóveda', () => {
  it('se comprueba con Cloudflare, se guarda cifrada y la usa la siguiente llamada', async () => {
    const f = cloudflare();
    expect((await call('/api/boveda', { token: boss.token })).data.turn).toEqual({ source: 'ninguna' });
    const r = await save({ id: ` ${ID} `, token: `${TOKEN}\n` });
    expect(r.data.turn).toEqual({ source: 'boveda', hint: '8f90', savedAt: expect.any(Number), savedBy: 'Ana Prueba' });
    expect(await iceServers(env)).toEqual([RELAY]);
    expect(f.mock.calls.map(([url, i]) => [url, new Headers(i!.headers).get('authorization'), JSON.parse(i!.body as string).ttl])).toEqual([60, 14_400].map((ttl) => [
      `https://rtc.live.cloudflare.com/v1/turn/keys/${ID}/credentials/generate-ice-servers`, `Bearer ${TOKEN}`, ttl,
    ]));
    // Ni en la respuesta, ni en la base, ni en la bitácora.
    const again = await call('/api/boveda', { token: boss.token });
    const dump = JSON.stringify((await env.DB.batch([env.DB.prepare('SELECT * FROM vault'), env.DB.prepare('SELECT * FROM audit')])).map((x) => x.results));
    for (const where of [r.text, again.text, dump]) {
      expect(where).not.toContain(TOKEN);
      expect(where).not.toContain(ID);
    }
    expect(await audits()).toContain('boveda.guardar');
  });

  it('una llave que Cloudflare no acepta, o que no se pudo comprobar, no reemplaza a la que sirve', async () => {
    cloudflare(() => new Response('no', { status: 401 }));
    expect(await save({ id: 'otro-identificador', token: TOKEN })).toMatchObject({ status: 400, data: { error: { code: 'llave_rechazada' } } });
    vi.restoreAllMocks();
    cloudflare(() => Promise.reject(new Error('sin red')));
    expect(await save({ id: 'otro-identificador', token: TOKEN })).toMatchObject({ status: 503, data: { error: { code: 'sin_respuesta' } } });
    const f = vi.restoreAllMocks() && cloudflare();
    for (const body of [{}, { id: ID }, { id: ID, token: 'con espacio en medio de todo' }, { id: '../../otra', token: TOKEN }, { id: [ID], token: TOKEN }]) expect((await save(body)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    expect((await call('/api/boveda', { token: boss.token })).data.turn).toMatchObject({ source: 'boveda', hint: '8f90' });
  });

  it('solo entra un supervisor', async () => {
    const f = cloudflare();
    const agent = await newOperator(boss, 'curioso');
    const kiosk = await newKiosk(boss);
    for (const [token, status] of [[agent.token, 403], [kiosk.token, 403], ['', 401]] as const) {
      expect((await call('/api/boveda', { token })).status).toBe(status);
      expect((await save(undefined, token)).status).toBe(status);
      expect((await call('/api/boveda/turn/probar', { token, method: 'POST' })).status).toBe(status);
      expect((await call('/api/boveda/turn', { token, method: 'DELETE' })).status).toBe(status);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('si cambia la clave maestra ya no abre: lo dice, y mientras tanto vale la del despliegue', async () => {
    const f = cloudflare();
    const other: Env = { ...env, AUTH_PEPPER: 'otra pimienta' };
    expect(await iceServers(other)).toEqual(STUN_ONLY);
    expect(f).not.toHaveBeenCalled();
    expect((await call('/api/boveda', { token: boss.token }, other)).data.turn).toEqual({ source: 'ninguna', unreadable: true });
    const deployed = { ...other, TURN_KEY_ID: 'desplegada', TURN_KEY_API_TOKEN: 'ficha-del-despliegue' };
    expect((await call('/api/boveda', { token: boss.token }, deployed)).data.turn).toEqual({ source: 'despliegue', unreadable: true });
    expect(await iceServers(deployed)).toEqual([RELAY]);
    expect(f.mock.calls[0]![0]).toContain('/desplegada/');
  });

  it('se prueba y se borra; al borrarla vuelve la del despliegue', async () => {
    cloudflare();
    expect((await call('/api/boveda/turn/probar', { token: boss.token, method: 'POST' })).status).toBe(200);
    const deployed = { ...env, TURN_KEY_ID: 'desplegada', TURN_KEY_API_TOKEN: 'ficha-del-despliegue' };
    expect((await call('/api/boveda', { token: boss.token }, deployed)).data.turn.source).toBe('boveda');
    expect((await call('/api/boveda/turn', { token: boss.token, method: 'DELETE' }, deployed)).data.turn).toEqual({ source: 'despliegue' });
    expect((await call('/api/boveda/turn', { token: boss.token, method: 'DELETE' })).status).toBe(404);
    expect((await call('/api/boveda/turn/probar', { token: boss.token, method: 'POST' })).status).toBe(404);
    expect(await iceServers(env)).toEqual(STUN_ONLY);
    expect(await audits()).toContain('boveda.borrar');
  });

  it('con D1 caída o lenta la llamada sale a tiempo, y con la llave del despliegue si la hay', async () => {
    cloudflare();
    const deployed = { ...env, TURN_KEY_ID: 'desplegada', TURN_KEY_API_TOKEN: 'ficha-del-despliegue' };
    const withDb = (first: () => Promise<never>): Env => ({ ...deployed, DB: { prepare: () => ({ bind: () => ({ first }) }) } as unknown as D1Database });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await iceServers(withDb(() => Promise.reject(new Error('D1_ERROR'))))).toEqual([RELAY]);
    const from = Date.now();
    expect(await iceServers(withDb(() => new Promise(() => {})))).toEqual([RELAY]);
    // El asesor deja de esperar a los 6 s.
    expect(Date.now() - from).toBeLessThan(3_000);
  });

  it('si la bitácora no se puede escribir, la llave no se borra', async () => {
    cloudflare();
    await save();
    await env.DB.prepare("CREATE TRIGGER sin_bitacora BEFORE INSERT ON audit WHEN NEW.action = 'boveda.borrar' BEGIN SELECT RAISE(ABORT, 'llena'); END").run();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await call('/api/boveda/turn', { token: boss.token, method: 'DELETE' })).status).toBe(500);
      expect((await call('/api/boveda', { token: boss.token })).data.turn.source).toBe('boveda');
    } finally {
      await env.DB.prepare('DROP TRIGGER sin_bitacora').run();
    }
    expect((await call('/api/boveda/turn', { token: boss.token, method: 'DELETE' })).data.turn.source).toBe('ninguna');
  });
});
