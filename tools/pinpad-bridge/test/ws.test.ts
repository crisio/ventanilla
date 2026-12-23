import assert from 'node:assert/strict';
import { connect, type AddressInfo, type Socket as Tcp } from 'node:net';
import type { Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { listen } from '../src/ws.ts';

const ORIGIN = 'https://totem.ejemplo.hn';
let server: Server;
let port = 0;
let texts: string[] = [];
const open = new Set<Tcp>();

beforeEach(async () => {
  texts = [];
  server = await listen({
    port: 0, origins: [ORIGIN], protocol: 'p1',
    onSocket: (s) => { s.onText = (t) => { texts.push(t); s.send(`eco:${t}`); }; },
  });
  port = (server.address() as AddressInfo).port;
});
afterEach(() => { for (const s of open) s.destroy(); open.clear(); server.close(); });

/** Cliente a nivel de bytes: los casos raros no los sabe hacer un WebSocket normal. */
class Raw {
  data = Buffer.alloc(0);
  ended = false;
  readonly s: Tcp = connect(port, '127.0.0.1');
  constructor() {
    open.add(this.s);
    this.s.on('data', (d: Buffer) => { this.data = Buffer.concat([this.data, d]); });
    this.s.on('close', () => { this.ended = true; });
    this.s.on('error', () => undefined);
  }
  async until(ok: () => boolean): Promise<void> {
    const end = Date.now() + 2500;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`Se agotó la espera. Recibido: ${this.data.toString('latin1')}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  async upgrade(over: Record<string, string | null> = {}): Promise<string> {
    const h: Record<string, string | null> = {
      Host: `127.0.0.1:${port}`, Upgrade: 'websocket', Connection: 'keep-alive, Upgrade', Origin: ORIGIN,
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Protocol': 'p1', ...over,
    };
    this.s.write(`GET / HTTP/1.1\r\n${Object.entries(h).filter(([, x]) => x !== null).map(([k, x]) => `${k}: ${x}`).join('\r\n')}\r\n\r\n`);
    await this.until(() => this.data.includes('\r\n\r\n'));
    const at = this.data.indexOf('\r\n\r\n') + 4;
    const head = this.data.subarray(0, at).toString();
    this.data = this.data.subarray(at);
    return head;
  }
  frame(b0: number, body: Buffer | string, masked = true): Buffer {
    const d = Buffer.from(body);
    const mask = Buffer.from([1, 2, 3, 4]);
    const len = d.length < 126 ? Buffer.from([d.length | (masked ? 128 : 0)]) : Buffer.from([126 | (masked ? 128 : 0), d.length >> 8, d.length & 255]);
    return Buffer.concat([Buffer.from([b0]), len, ...(masked ? [mask, d.map((x, i) => x ^ mask[i & 3]!)] : [d])]);
  }
  /** Código del marco de cierre que mandó el servidor. */
  closeCode(): number {
    const at = this.data.indexOf(0x88);
    return at < 0 ? 0 : this.data.readUInt16BE(at + 2);
  }
}

describe('apertura', () => {
  it('contesta con la clave del ejemplo del RFC 6455', async () => {
    const head = await new Raw().upgrade();
    assert.match(head, /^HTTP\/1\.1 101 /);
    assert.match(head, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
    assert.match(head, /Sec-WebSocket-Protocol: p1/);
  });

  for (const [name, over, status] of [
    ['otro sitio', { Origin: 'https://malo.ejemplo' }, 403],
    ['sin Origin', { Origin: null }, 403],
    ['un dominio que apunta a 127.0.0.1', { Host: 'malo.ejemplo:80' }, 403],
    ['otra versión', { 'Sec-WebSocket-Version': '8' }, 426],
    ['clave mal formada', { 'Sec-WebSocket-Key': 'corta' }, 400],
    ['otro protocolo', { 'Sec-WebSocket-Protocol': 'chat' }, 400],
  ] as const) {
    it(`rechaza ${name}`, async () => {
      assert.match(await new Raw().upgrade(over), new RegExp(`^HTTP/1\\.1 ${status} `));
    });
  }

  it('una visita normal recibe 426 y nada más', async () => {
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 426);
  });

  it('solo escucha en 127.0.0.1', async () => {
    assert.equal((server.address() as AddressInfo).address, '127.0.0.1');
    const lan = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4')?.address;
    if (!lan) return;
    const refused = await new Promise<boolean>((r) => {
      const s = connect(port, lan);
      s.once('connect', () => { s.destroy(); r(false); });
      s.once('error', () => r(true));
    });
    assert.equal(refused, true);
  });
});

describe('marcos', () => {
  it('junta fragmentos, contesta ping en medio y soporta bytes que llegan de uno en uno', async () => {
    const c = new Raw();
    await c.upgrade();
    const bytes = Buffer.concat([c.frame(0x01, 'Lucí'), c.frame(0x89, 'x'), c.frame(0x80, 'a dice hola')]);
    for (const b of bytes) c.s.write(Buffer.from([b]));
    await c.until(() => texts.length === 1);
    assert.equal(texts[0], 'Lucía dice hola');
    await c.until(() => c.data.includes('eco:'));
    assert.deepEqual([...c.data.subarray(0, 3)], [0x8a, 1, 'x'.charCodeAt(0)]);
  });

  it('manda y recibe mensajes de más de 125 bytes', async () => {
    const c = new Raw();
    await c.upgrade();
    c.s.write(c.frame(0x81, 'a'.repeat(5000)));
    await c.until(() => c.data.length === 4 + 5004);
    assert.deepEqual([...c.data.subarray(0, 4)], [0x81, 126, 5004 >> 8, 5004 & 255]);
  });

  it('cierra con el código que toca', async () => {
    const cases: [string, (c: Raw) => Buffer, number][] = [
      ['sin máscara', (c) => c.frame(0x81, 'hola', false), 1002],
      ['bits reservados', (c) => c.frame(0xc1, 'hola'), 1002],
      ['código inventado', (c) => c.frame(0x83, 'hola'), 1002],
      ['continuación suelta', (c) => c.frame(0x80, 'hola'), 1002],
      ['binario', (c) => c.frame(0x82, 'hola'), 1003],
      ['texto que no es UTF-8', (c) => c.frame(0x81, Buffer.from([0xc3, 0x28])), 1007],
      ['mensaje enorme', () => Buffer.from([0x81, 0xff, 0, 0, 0, 1, 0, 0, 0, 0]), 1009],
      ['fragmentos que suman demasiado', (c) => Buffer.concat([c.frame(0x01, 'a'.repeat(9000)), c.frame(0x80, 'a'.repeat(9000))]), 1009],
    ];
    for (const [name, make, code] of cases) {
      const c = new Raw();
      await c.upgrade();
      c.s.write(make(c));
      await c.until(() => c.closeCode() !== 0);
      assert.equal(c.closeCode(), code, name);
      await c.until(() => c.ended);
    }
    assert.deepEqual(texts, []);
  });

  it('devuelve el cierre del cliente y suelta la conexión', async () => {
    const c = new Raw();
    await c.upgrade();
    c.s.write(c.frame(0x88, Buffer.from([0x03, 0xe8])));
    await c.until(() => c.ended);
    assert.equal(c.closeCode(), 1000);
  });
});
