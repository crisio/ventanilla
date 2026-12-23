import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface, type Interface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { SaleRequest, SaleResult, TerminalAdapter } from '../terminal.ts';

export interface SimulatedOptions {
  /** Memoria del "banco": sobrevive aunque el puente se apague a medio cobro. */
  file: string;
  input?: Readable;
  log?(line: string): void;
  cardMs?: number;
  bankMs?: number;
}

const HELP = 'Teclas: a = aprobada · r = rechazada · f = sin fondos · c = se corta la comunicación con la tarjeta puesta · e = estado';

type Tap = 'a' | 'r' | 'f' | 'c';

/** Terminal de mentira que se maneja escribiendo una letra y Enter en la consola. No mueve dinero. */
export class SimulatedTerminal implements TerminalAdapter {
  readonly name = 'terminal simulada';
  readonly simulated = true;
  private readonly o: Required<Omit<SimulatedOptions, 'input'>> & { input: Readable | null };
  private console: Interface | null = null;
  private current: { r: SaleRequest; tap(k: Tap): void } | null = null;
  /** Veces que la "terminal" contesta "no sé" antes de recordar. */
  private mute = 0;

  constructor(o: SimulatedOptions) {
    this.o = { log: () => undefined, cardMs: 1200, bankMs: 2200, input: null, ...o };
  }

  async start(onReady: (ready: boolean) => void): Promise<void> {
    if (this.o.input) {
      this.console = createInterface({ input: this.o.input });
      this.console.on('line', (l) => this.key(l.trim().toLowerCase()));
      this.o.log(HELP);
    }
    onReady(true);
  }

  key(k: string): void {
    if (k === 'e') return this.o.log(this.current ? `Esperando tarjeta: ${money(this.current.r)}` : 'Apagada.');
    if (k !== 'a' && k !== 'r' && k !== 'f' && k !== 'c') return k ? this.o.log(HELP) : undefined;
    if (!this.current) return this.o.log('La terminal está apagada: no hay ningún cobro.');
    this.current.tap(k);
  }

  async sale(r: SaleRequest, onCard: () => void, stop: AbortSignal): Promise<SaleResult> {
    this.o.log(`Cobro en pantalla: ${money(r)}. ${HELP}`);
    const key = await new Promise<Tap | null>((resolve) => {
      this.current = { r, tap: resolve };
      if (stop.aborted) resolve(null);
      stop.addEventListener('abort', () => resolve(null), { once: true });
    });
    this.current = null;
    if (!key) return { state: 'cancelado' };
    await wait(this.o.cardMs);
    const last4 = digits(4);
    const answer: SaleResult = key === 'r' || key === 'f'
      ? { state: 'rechazado', reason: key === 'f' ? 'Fondos insuficientes' : 'El banco no autorizó la tarjeta', last4, brand: 'VISA' }
      // "SIM" al inicio para que nunca se confunda con una autorización de verdad.
      : { state: 'aprobado', authCode: `SIM${digits(6)}`, last4, brand: 'VISA' };
    this.remember(r.id, answer);
    onCard();
    await wait(this.o.bankMs);
    if (key !== 'c') return answer;
    this.mute = 2;
    return { state: 'incierto' };
  }

  async recover(r: SaleRequest): Promise<SaleResult> {
    if (this.mute-- > 0) return { state: 'incierto' };
    // Sin registro en el "banco": la tarjeta nunca entró.
    return this.memory()[r.id] ?? { state: 'cancelado' };
  }

  async stop(): Promise<void> {
    this.console?.close();
  }

  private memory(): Record<string, SaleResult> {
    return existsSync(this.o.file) ? (JSON.parse(readFileSync(this.o.file, 'utf8')) as Record<string, SaleResult>) : {};
  }
  private remember(id: string, r: SaleResult): void {
    writeFileSync(this.o.file, JSON.stringify(Object.fromEntries([...Object.entries(this.memory()), [id, r]].slice(-50))));
  }
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const digits = (n: number): string => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const money = (r: SaleRequest): string => `L ${(r.amountCents / 100).toFixed(2)}`;
