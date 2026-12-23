import { clamp } from './motion.ts';

/** Baja la resolución si el equipo no llega a 60 y la recupera con cautela. */
export class Resolution {
  scale = 1;
  private readonly samples: number[] = [];
  private ceiling = 1;
  private goodFor = 0;
  private settle = 1.5;
  private before = 0;
  private useless = 0;
  /** Escala y techo que había antes de empezar a bajar sin resultado. */
  private undo: [number, number] = [1, 1];

  /** Devuelve true si cambió la escala. */
  frame(ms: number): boolean {
    if (ms > 250) return false; // pestaña dormida o depurador
    this.settle -= ms / 1000;
    if (this.settle > 0) return false;
    this.samples.push(ms);
    if (this.samples.length < 75) return false;
    const sorted = [...this.samples].sort((a, b) => a - b);
    this.samples.length = 0;
    const typical = sorted[Math.floor(sorted.length * 0.6)] ?? 16.7;
    if (this.before > 0 && typical > this.before * 0.92) {
      // Bajar no ayudó: el límite es la pantalla o el procesador, no los pixeles.
      this.useless++;
      if (this.useless >= 2) {
        [this.scale, this.ceiling] = this.undo;
        this.before = this.useless = 0;
        // Se vuelve a intentar en un rato, por si era algo pasajero.
        this.settle = 600;
        return true;
      }
    } else if (this.before > 0) this.useless = 0;
    this.before = 0;
    if (typical > 19.5 && this.scale > 0.45) {
      if (this.useless === 0) this.undo = [this.scale, this.ceiling];
      this.before = typical;
      this.scale = Math.max(0.45, this.scale * clamp(Math.sqrt(16.2 / typical), 0.7, 0.9));
      this.ceiling = Math.max(this.scale, this.ceiling * 0.97);
      this.goodFor = 0;
      this.settle = 0.6;
      return true;
    }
    this.goodFor += 75 * typical;
    if (typical < 17.4 && this.scale < this.ceiling * 0.98 && this.goodFor > 25_000) {
      this.goodFor = 0;
      this.ceiling *= 0.97;
      this.scale = Math.min(this.ceiling, this.scale * 1.12);
      this.settle = 0.6;
      return true;
    }
    return false;
  }
}
