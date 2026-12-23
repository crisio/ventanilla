import { env, exports } from 'cloudflare:workers';
import { expect } from 'vitest';
import type { FromKiosk, FromOperator, KioskInfo, OperatorInfo, ToKiosk, ToOperator } from '@ventanilla/core';
import { identify, type Login, type Operator } from '../src/auth.ts';
import { HUB_NAME } from '../src/hub-do.ts';
import seed from '../seed/demo.sql?raw';

export const SITE = 'https://sitio.prueba';
export const SETUP = 'instalacion-solo-para-pruebas';
export const BASE = 'https://api.prueba';
export const hub = () => env.HUB.getByName(HUB_NAME);

/** Una llave como la que calcula el navegador (aquí no hace falta el PBKDF2 de verdad). */
export const key = async (password: string): Promise<string> => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password))).toHex();

let ips = 0;
export const newIp = (): string => `198.51.100.${++ips % 250}`;

/**
 * Los topes por minuto se cuentan por minuto de reloj: a las 19:00:00 la cuenta vuelve a cero.
 * Una prueba que llena un tope justo a esa hora nunca lo ve llegar; por eso, si al minuto le
 * queda poco, espera al siguiente.
 */
export async function freshMinute(): Promise<void> {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 8000) await new Promise((r) => setTimeout(r, left + 50));
}

export interface Call { method?: string; token?: string; body?: unknown; origin?: string | null; ip?: string; headers?: Record<string, string>; raw?: BodyInit }
export function request(path: string, o: Call = {}): Request {
  const headers: Record<string, string> = { 'cf-connecting-ip': o.ip ?? newIp(), ...o.headers };
  if (o.origin !== null) headers.origin = o.origin ?? SITE;
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const body = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  return new Request(BASE + path, { method: o.method ?? (body === undefined ? 'GET' : 'POST'), headers, ...(body === undefined ? {} : { body }) });
}
export async function api<T = Record<string, unknown>>(path: string, o: Call = {}): Promise<{ status: number; data: T; error: { code: string; message: string } | undefined; headers: Headers }> {
  const r = await exports.default.fetch(request(path, o));
  const data = (await r.json().catch(() => null)) as T;
  return { status: r.status, data, error: (data as { error?: { code: string; message: string } } | null)?.error, headers: r.headers };
}

/** Carga la semilla real, sentencia por sentencia. */
export async function loadDemo(): Promise<void> {
  const sql = seed.split('\n').filter((l) => !l.startsWith('--')).join('\n');
  await env.DB.batch(sql.split(/;\s*\n/).filter((s) => s.trim()).map((s) => env.DB.prepare(s)));
}

export async function installSupervisor(): Promise<Login> {
  const r = await api<Login>('/api/instalacion', { body: { setupToken: SETUP, user: 'Jefa', name: 'Ana Prueba', title: 'Supervisora', key: await key('clave de ana') } });
  expect(r.status).toBe(200);
  return r.data;
}
export async function newOperator(boss: Login, user: string, name = 'Daniel Prueba'): Promise<Login> {
  const c = await api('/api/asesores', { token: boss.token, body: { user, name, title: 'Asesor', role: 'asesor', key: await key(user) } });
  expect(c.status).toBe(201);
  const r = await api<Login>('/api/sesion', { body: { user, key: await key(user) } });
  expect(r.status).toBe(200);
  return r.data;
}
/** La sesión como la ve el servidor después de revisarla: para lo que pasa entre esa revisión y la escritura. */
export const asCaller = async (token: string): Promise<Operator> => (await identify(env, request('/', { token }))) as Operator;
export interface PairedKiosk { token: string; kiosk: KioskInfo }
export async function newKiosk(boss: Login, name = 'Tótem 1', place = 'Gracias'): Promise<PairedKiosk> {
  const c = await api<{ code: string }>('/api/totems', { token: boss.token, body: { name, place } });
  expect(c.status).toBe(201);
  const p = await api<PairedKiosk>('/api/totems/vincular', { body: { code: c.data.code } });
  expect(p.status).toBe(200);
  return p.data;
}
export const ticketFor = async (token: string): Promise<string> => (await api<{ ticket: string }>('/api/ticket', { method: 'POST', token })).data.ticket;
export const upgrade = (ticket: string, origin: string | null = SITE): Promise<Response> =>
  exports.default.fetch(request(`/api/ws?ticket=${ticket}`, { origin, headers: { upgrade: 'websocket' } }));

type Of<M, T> = Extract<M, { t: T }>;
/** Una pantalla conectada de verdad: guarda lo que llega y espera lo que falta. */
export class Screen<Out, In extends { t: string }> {
  readonly got: In[] = [];
  closed: { code: number; reason: string } | null = null;
  private waiting: (() => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (e) => {
      if (e.data === 'pong') return;
      this.got.push(JSON.parse(e.data as string) as In);
      this.wake();
    });
    ws.addEventListener('close', (e) => {
      this.closed = { code: e.code, reason: e.reason };
      this.wake();
    });
  }
  private wake(): void {
    for (const w of this.waiting.splice(0)) w();
  }
  send(m: Out): void {
    this.ws.send(JSON.stringify(m));
  }
  last<T extends In['t']>(t: T): Of<In, T> | undefined {
    return this.got.filter((m): m is Of<In, T> => m.t === t).at(-1);
  }
  /** Espera un mensaje que cumpla, aunque ya haya llegado. */
  async until<T extends In['t']>(t: T, ok: (m: Of<In, T>) => boolean = () => true): Promise<Of<In, T>> {
    const end = Date.now() + 5_000;
    for (;;) {
      const hit = this.got.filter((m): m is Of<In, T> => m.t === t).findLast(ok);
      if (hit) return hit;
      await this.next(end, `no llegó "${t}"; llegaron: ${this.got.map((m) => m.t).join(', ')}`);
    }
  }
  async untilClosed(): Promise<{ code: number; reason: string }> {
    const end = Date.now() + 5_000;
    while (!this.closed) await this.next(end, 'no se cerró');
    return this.closed;
  }
  forget(): void {
    this.got.length = 0;
  }
  private next(end: number, why: string): Promise<void> {
    return new Promise((yes, no) => {
      const timer = setTimeout(() => no(new Error(why)), Math.max(0, end - Date.now()));
      this.waiting.push(() => { clearTimeout(timer); yes(); });
    });
  }
}
async function connect(token: string): Promise<WebSocket> {
  const r = await upgrade(await ticketFor(token));
  expect(r.status).toBe(101);
  return r.webSocket!;
}
export const kioskScreen = async (token: string) => new Screen<FromKiosk, ToKiosk>(await connect(token));
export const operatorScreen = async (token: string) => new Screen<FromOperator, ToOperator>(await connect(token));
export type KioskScreen = Awaited<ReturnType<typeof kioskScreen>>;
export type OperatorScreen = Awaited<ReturnType<typeof operatorScreen>>;

/** Lleva a los dos hasta estar en llamada, como en la vida real. */
export async function toCall(k: KioskScreen, o: OperatorScreen): Promise<{ callId: string }> {
  o.send({ t: 'disponible', on: true });
  await k.until('disponibilidad', (m) => m.availability.free > 0);
  k.send({ t: 'presencia', present: true });
  await k.until('avatar');
  k.send({ t: 'dice', text: 'quiero hablar con una persona de verdad' });
  const mine = k.last('bienvenida')!.kiosk.id;
  const { queue } = await o.until('fila', (m) => m.queue.some((b) => b.kiosk.id === mine));
  o.send({ t: 'atender', sessionId: queue.find((b) => b.kiosk.id === mine)!.sessionId });
  const [a, b] = await Promise.all([k.until('llamada'), o.until('llamada')]);
  expect(a.callId).toBe(b.callId);
  return { callId: a.callId };
}
export const audits = async (): Promise<string[]> => (await env.DB.prepare('SELECT action FROM audit ORDER BY id').all<{ action: string }>()).results.map((r) => r.action);
export type { OperatorInfo };
