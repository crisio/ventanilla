import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';

/**
 * Servidor WebSocket mínimo (RFC 6455), sin dependencias: solo texto, mensajes cortos
 * y nada de extensiones. Escucha únicamente en 127.0.0.1.
 */

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 16 * 1024;

export interface Socket {
  send(text: string): void;
  close(code: number, reason?: string): void;
  onText: (text: string) => void;
  onClose: () => void;
}

export interface WsOptions {
  port: number;
  /** Sitios que pueden hablar con el puente, exactos: "https://totem.ejemplo.hn". */
  origins: readonly string[];
  protocol: string;
  onSocket(s: Socket): void;
}

export function listen(o: WsOptions): Promise<Server> {
  const server = createServer((_req, res) => {
    res.writeHead(426, { 'content-type': 'text/plain; charset=utf-8', upgrade: 'websocket' }).end('Aquí solo atiende el puente del pinpad.\n');
  });
  server.on('upgrade', (req, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    const bad = check(req, o);
    if (bad) return refuse(bad);
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${o.protocol}\r\n\r\n`,
    );
    o.onSocket(wrap(socket, head));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

const tokens = (h: string | undefined): string[] => (h ?? '').toLowerCase().split(',').map((x) => x.trim());

function check(req: IncomingMessage, o: WsOptions): string | null {
  const h = req.headers;
  const port = req.socket.localPort;
  // Un dominio ajeno que apunte a 127.0.0.1 llegaría con otro Host.
  if (h.host !== `127.0.0.1:${port}` && h.host !== `localhost:${port}`) return '403 Forbidden';
  // Los navegadores siempre mandan Origin y una página no puede falsificarlo.
  if (!h.origin || !o.origins.includes(h.origin)) return '403 Forbidden';
  if (req.method !== 'GET' || !tokens(h.upgrade).includes('websocket') || !tokens(h.connection).includes('upgrade')) return '400 Bad Request';
  if (h['sec-websocket-version'] !== '13') return '426 Upgrade Required\r\nSec-WebSocket-Version: 13';
  if (Buffer.from(h['sec-websocket-key'] ?? '', 'base64').length !== 16) return '400 Bad Request';
  if (!tokens(h['sec-websocket-protocol']).includes(o.protocol)) return '400 Bad Request';
  return null;
}

/** Un marco del servidor: sin máscara y siempre completo. */
export function frame(opcode: number, data: Buffer): Buffer {
  const n = data.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65_536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : null;
  if (!head) throw new Error('Mensaje demasiado grande');
  return Buffer.concat([head, data]);
}

function wrap(raw: Duplex, head: Buffer): Socket {
  let buf = head;
  let parts: Buffer[] = [];
  let size = 0;
  let closing = false;
  let done = false;
  const utf8 = new TextDecoder('utf-8', { fatal: true });

  const finish = () => {
    if (done) return;
    done = true;
    closing = true;
    s.onClose();
  };
  const s: Socket = {
    onText: () => undefined,
    onClose: () => undefined,
    send(text) {
      if (!closing) raw.write(frame(1, Buffer.from(text)));
    },
    close(code, reason = '') {
      if (closing) return;
      closing = true;
      const b = Buffer.alloc(2);
      b.writeUInt16BE(code);
      raw.write(frame(8, Buffer.concat([b, Buffer.from(reason).subarray(0, 120)])));
      // El otro lado contesta con su cierre; si no lo hace, se corta igual.
      setTimeout(() => raw.destroy(), 1000).unref();
    },
  };
  /** El otro lado no habla el protocolo: se le dice por qué y no se le lee nada más. */
  const fail = (code: number): void => {
    s.close(code);
    buf = Buffer.alloc(0);
    raw.end();
  };

  const onFrame = (fin: boolean, op: number, data: Buffer): void => {
    if (op === 8) {
      if (!closing) raw.write(frame(8, data.subarray(0, 2)));
      closing = true;
      raw.end();
      return;
    }
    if (closing) return;
    if (op === 9) return void raw.write(frame(10, data));
    if (op === 10) return;
    if (op === 2) return fail(1003);
    // Un mensaje nuevo no puede empezar dentro de otro, ni una continuación andar suelta.
    if ((op === 1) === (parts.length > 0)) return fail(1002);
    size += data.length;
    if (size > MAX_MESSAGE) return fail(1009);
    parts.push(data);
    if (!fin) return;
    const all = Buffer.concat(parts);
    parts = [];
    size = 0;
    let text: string;
    try {
      text = utf8.decode(all);
    } catch {
      return fail(1007);
    }
    s.onText(text);
  };

  const drain = (): void => {
    while (buf.length >= 2 && !raw.writableEnded) {
      const b0 = buf[0]!;
      const b1 = buf[1]!;
      const op = b0 & 15;
      const fin = b0 >= 128;
      let len = b1 & 127;
      // Bits reservados, mensajes sin máscara o códigos inventados: se corta.
      if (b0 & 0x70 || !(b1 & 128) || (op > 2 && op < 8) || op > 10 || (op >= 8 && (!fin || len > 125))) return fail(1002);
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) return fail(1009);
      if (len > MAX_MESSAGE) return fail(1009);
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) data[i]! ^= mask[i & 3]!;
      buf = buf.subarray(at + 4 + len);
      onFrame(fin, op, data);
    }
  };

  raw.on('data', (d: Buffer) => {
    if (raw.writableEnded) return;
    if (buf.length + d.length > 4 * MAX_MESSAGE) return void raw.destroy();
    buf = Buffer.concat([buf, d]);
    drain();
  });
  raw.on('close', finish);
  raw.on('end', () => raw.end());
  // Lo que llegó pegado a la petición se lee cuando ya hay quien escuche.
  queueMicrotask(drain);
  return s;
}
