import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo, Socket as Tcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger, ledgerPath } from '../src/libro.ts';
import { Bridge, PROTOCOL, type BridgeOptions } from '../src/puente.ts';
import type { SaleRequest, SaleResult, TerminalAdapter } from '../src/terminal.ts';
import { listen } from '../src/ws.ts';

export const ORIGIN = 'https://totem.ejemplo.hn';
export const TOKEN = 't'.repeat(32);
export const SECRET = 's'.repeat(64);

/** Terminal que hace exactamente lo que diga la prueba. */
export class FakeTerminal implements TerminalAdapter {
  readonly name = 'de prueba';
  readonly simulated: boolean;
  sales: SaleRequest[] = [];
  recovered: SaleRequest[] = [];
  next: SaleResult[] = [];
  card: () => void = () => undefined;
  finish: (r: SaleResult) => void = () => undefined;
  break: (e: Error) => void = () => undefined;
  ready: (on: boolean) => void = () => undefined;

  constructor(simulated = false) {
    this.simulated = simulated;
  }
  async start(onReady: (ready: boolean) => void): Promise<void> {
    this.ready = onReady;
    onReady(true);
  }
  sale(r: SaleRequest, onCard: () => void, stop: AbortSignal): Promise<SaleResult> {
    this.sales.push(r);
    this.card = onCard;
    return new Promise((resolve, reject) => {
      this.finish = resolve;
      this.break = reject;
      stop.addEventListener('abort', () => resolve({ state: 'cancelado' }));
    });
  }
  async recover(r: SaleRequest): Promise<SaleResult> {
    this.recovered.push(r);
    return this.next.shift() ?? { state: 'incierto' };
  }
  async stop(): Promise<void> {}
}

export type Msg = Record<string, unknown> & { t: string };

export class Client {
  readonly got: Msg[] = [];
  code = 0;
  readonly ws: WebSocket;
  private waiters: (() => void)[] = [];

  constructor(port: number, headers: Record<string, string> = { origin: ORIGIN }, protocol = PROTOCOL) {
    // El WebSocket de Node acepta cabeceras; el del navegador no, y pone Origin él mismo.
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/`, { protocols: [protocol], headers } as unknown as string[]);
    this.ws.onmessage = (e) => { this.got.push(e.data === 'pong' ? { t: 'pong' } : (JSON.parse(String(e.data)) as Msg)); this.wake(); };
    this.ws.onclose = (e) => { this.code = e.code; this.wake(); };
  }
  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }
  async until(what: string, ok: () => boolean, ms = 3000): Promise<void> {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`No llegó: ${what}. Recibido: ${JSON.stringify(this.got)}`);
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, 20); });
    }
  }
  async open(): Promise<this> {
    await this.until('conexión', () => this.ws.readyState !== 0);
    return this;
  }
  async hello(token = TOKEN): Promise<this> {
    await this.open();
    this.send({ t: 'hola', v: 1, token });
    await this.until('lista', () => this.last('lista') !== undefined || this.code !== 0);
    return this;
  }
  send(m: unknown): void {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  last(t: string): Msg | undefined {
    return this.got.filter((m) => m.t === t).at(-1);
  }
  phase(id: string): unknown {
    return this.got.filter((m) => m.t === 'cobro' && m.paymentId === id).at(-1)?.phase;
  }
  toPhase(id: string, phase: string): Promise<void> {
    return this.until(`${id} ${phase}`, () => this.phase(id) === phase);
  }
}

export const pay = (id: string, over: Record<string, unknown> = {}) => ({ id, nonce: `n-${id}`, amountCents: 89_900, currency: 'HNL', simulated: false, ...over });

export class Rig {
  readonly dir = mkdtempSync(join(tmpdir(), 'puente-'));
  terminal = new FakeTerminal();
  bridge!: Bridge;
  server!: Server;
  readonly clients: Client[] = [];
  private readonly tcp = new Set<Tcp>();

  async up(over: Partial<BridgeOptions> = {}): Promise<this> {
    this.bridge = new Bridge({ token: TOKEN, secret: SECRET, ledger: new Ledger(ledgerPath(this.dir)), terminal: this.terminal, maxCents: 2_000_000, recoverMs: 15, ...over });
    this.server = await listen({ port: 0, origins: [ORIGIN], protocol: PROTOCOL, onSocket: (s) => this.bridge.attach(s) });
    this.server.on('connection', (s) => this.tcp.add(s));
    await this.bridge.start();
    return this;
  }
  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }
  client(headers?: Record<string, string>, protocol?: string): Client {
    const c = new Client(this.port, headers, protocol);
    this.clients.push(c);
    return c;
  }
  /** Como si se fuera la luz: nada se cierra con orden; el disco queda como estaba. */
  async crash(): Promise<void> {
    const dead = this.bridge as unknown as { closed: boolean; client: null; stopSale: AbortController | null };
    dead.closed = true;
    dead.client = null;
    dead.stopSale?.abort();
    for (const s of this.tcp) s.destroy();
    this.tcp.clear();
    await new Promise((r) => this.server.close(r));
    this.terminal = new FakeTerminal();
  }
  async down(): Promise<void> {
    for (const c of this.clients) c.ws.close();
    await this.bridge.stop();
    for (const s of this.tcp) s.destroy();
    this.server.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}
