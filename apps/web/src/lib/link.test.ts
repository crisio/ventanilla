import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: string[] = [];
  /** Contesta los ping mientras haya red. */
  net = true;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
    setTimeout(() => this.onopen?.(), 10);
  }
  send(t: string) {
    this.sent.push(t);
    if (t === 'ping' && this.net) setTimeout(() => this.onmessage?.({ data: 'pong' }), 50);
  }
  /** Como Chrome sin red: el cierre tarda un minuto en avisar. */
  close() {
    this.readyState = 2;
    setTimeout(() => this.onclose?.({ code: 1006 }), 60_000);
  }
}

const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const sockets = FakeSocket.all;

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', async () => Response.json({ ticket: 'b' }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('la conexión con el servidor', () => {
  it('si la red queda muda lo nota antes de los 60 s y abre otra', async () => {
    const { linkKioskRemote } = await import('./link.ts');
    const link = linkKioskRemote('ficha');
    await go(16_000);
    expect(link.status.value).toBe('conectado');
    const heard: unknown[] = [];
    link.on((m) => heard.push(m));
    sockets[0]!.net = false;
    await go(44_100);
    expect(link.status.value).toBe('sin_conexion');
    await go(2000);
    expect([sockets.length, link.status.value]).toEqual([2, 'conectado']);
    // Lo que diga después la vieja ya no cuenta, ni su cierre tumba a la nueva.
    sockets[0]!.onmessage?.({ data: '{"t":"sesion_fin"}' });
    await go(60_000);
    expect(heard).toEqual([]);
    expect([sockets.length, link.status.value]).toEqual([2, 'conectado']);
    link.close();
  });

  it('en una pestaña de fondo, con los relojes a uno por minuto, no se desconecta', async () => {
    const every = globalThis.setInterval;
    vi.stubGlobal('setInterval', (f: () => void) => every(f, 60_000));
    const { linkOperatorRemote } = await import('./link.ts');
    const link = linkOperatorRemote('ficha');
    await go(30 * 60_000);
    expect([sockets.length, link.status.value]).toEqual([1, 'conectado']);
    link.close();
  });

  it('si la cuenta atiende en otro equipo no insiste sola, y solo se trae la llamada en ese pedido', async () => {
    const asked: string[] = [];
    let busy = true;
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url.replace(/^.*\/api\//, ''));
      return busy && !url.endsWith('?tomar=1') ? Response.json({ error: { code: 'en_llamada', message: 'x' } }, { status: 409 }) : Response.json({ ticket: 'b' });
    });
    const { linkOperatorRemote } = await import('./link.ts');
    const link = linkOperatorRemote('ficha');
    await go(60_000);
    expect([asked, sockets.length, link.status.value]).toEqual([['ticket'], 0, 'en_llamada']);
    expect(await link.again(false)).toBe(false);
    expect([sockets.length, link.status.value]).toEqual([0, 'en_llamada']);
    expect(await link.again(true)).toBe(true);
    await go(20);
    expect(link.status.value).toBe('conectado');
    // Se corta y vuelve: ya es su llamada, y no se la quita a nadie.
    busy = false;
    sockets[0]!.onclose?.({ code: 4000 });
    await go(5000);
    expect(link.status.value).toBe('conectado');
    expect(asked).toEqual(['ticket', 'ticket', 'ticket?tomar=1', 'ticket']);
    link.close();
  });
});
