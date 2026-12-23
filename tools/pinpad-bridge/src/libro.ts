import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Outcome } from './firma.ts';

export type Phase =
  /** La terminal está encendida, sin tarjeta. */
  | 'esperando'
  | 'con_tarjeta'
  /** Hubo un corte: no se sabe si el banco cobró. */
  | 'incierto'
  | 'final'
  | 'cancelado';

export interface Entry {
  id: string;
  nonce: string;
  amountCents: number;
  currency: 'HNL';
  phase: Phase;
  createdAt: number;
  updatedAt: number;
  /** Firmado. También lo lleva un cancelado: prueba que no se cobró. */
  outcome?: Outcome;
  /** El hub ya lo registró. */
  delivered?: boolean;
}

const KEEP = 200;
const done = (e: Entry): boolean => e.phase === 'cancelado' || (e.phase === 'final' && (!!e.delivered || !e.outcome?.approved));

/**
 * Cuaderno de cobros en disco. Se escribe ANTES de encender la terminal y en cada
 * cambio, con fsync y reemplazo atómico: un apagón deja la versión anterior o la
 * nueva completa, nunca media. No guarda números de tarjeta: solo los últimos 4.
 */
export class Ledger {
  readonly entries = new Map<string, Entry>();
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    mkdirSync(dirname(file), { recursive: true });
    if (!existsSync(file)) return;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { v: number; entries: Entry[] };
      if (data.v !== 1 || !Array.isArray(data.entries)) throw new Error('formato desconocido');
      for (const e of data.entries) this.entries.set(e.id, e);
    } catch (e) {
      // Arrancar de cero podría cobrar dos veces o perder un cobro aprobado.
      throw new Error(`No se pudo leer ${file} (${(e as Error).message}). No lo borre: guárdelo aparte y revise los cobros de hoy contra el reporte del banco antes de volver a encender el puente.`);
    }
  }

  get(id: string): Entry | undefined {
    return this.entries.get(id);
  }

  save(e: Entry): void {
    this.entries.set(e.id, e);
    this.trim();
    this.write();
  }

  /** Lo que sigue abierto: en curso o sin confirmar. */
  open(): Entry | undefined {
    for (const e of this.entries.values()) if (e.phase === 'esperando' || e.phase === 'con_tarjeta' || e.phase === 'incierto') return e;
    return undefined;
  }

  /**
   * Si un cobro pedido en ese momento hubiera encendido esta terminal, aquí seguiría anotado.
   * Lo terminado se olvida en orden, así que basta con que quede algo terminado de antes.
   * Un cuaderno nuevo (otro equipo) no lo puede asegurar.
   */
  covers(at: number): boolean {
    for (const e of this.entries.values()) if (e.nonce && e.createdAt < at && done(e)) return true;
    return false;
  }

  /** Olvida lo viejo, menos lo incierto y los aprobados que el hub no ha confirmado. */
  private trim(): void {
    if (this.entries.size <= KEEP) return;
    for (const [id, e] of this.entries) {
      if (this.entries.size <= KEEP) return;
      if (done(e)) this.entries.delete(id);
    }
  }

  private write(): void {
    const tmp = `${this.file}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeSync(fd, JSON.stringify({ v: 1, entries: [...this.entries.values()] }, null, 1));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    replace(tmp, this.file);
    try {
      const dir = openSync(dirname(this.file), 'r');
      fsyncSync(dir);
      closeSync(dir);
    } catch {
      // Windows no deja sincronizar carpetas; el reemplazo ya es atómico.
    }
  }
}

/** En Windows, un antivirus puede tener abierto el archivo un instante: se reintenta. */
function replace(from: string, to: string): void {
  for (let i = 0; ; i++) {
    try {
      return renameSync(from, to);
    } catch (e) {
      if (i === 9) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

export const ledgerPath = (dir: string): string => join(dir, 'cobros.json');
