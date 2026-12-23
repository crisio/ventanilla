/** Detecta cuándo alguien empieza y termina de hablar, por volumen y con piso de ruido propio. */
export interface VadOptions { frameMs: number; startMs: number; endMs: number; minMs: number; maxMs: number; prerollMs: number }
export const DEFAULT_VAD: VadOptions = { frameMs: 20, startMs: 80, endMs: 850, minMs: 260, maxMs: 14_000, prerollMs: 340 };

export type VadEvent = { type: 'inicio' } | { type: 'fin'; samples: Float32Array } | { type: 'descartado' };

export class Vad {
  /** 0–1, para dibujar el micrófono. */
  level = 0;
  private floor = 0.006;
  private frames: Float32Array[] = [];
  private loud = 0;
  private quiet = 0;
  private voiced = 0;
  private talking = false;

  constructor(private readonly o: VadOptions = DEFAULT_VAD) {}

  reset(): void {
    this.frames = [];
    this.loud = this.quiet = this.voiced = this.level = 0;
    this.talking = false;
  }

  push(frame: Float32Array): VadEvent | null {
    const { frameMs, startMs, endMs, minMs, maxMs, prerollMs } = this.o;
    let sum = 0;
    for (const v of frame) sum += v * v;
    const rms = Math.sqrt(sum / frame.length);
    this.level = this.level * 0.7 + Math.min(1, rms * 9) * 0.3;
    this.frames.push(frame);

    if (!this.talking) {
      // El piso sube despacio y baja rápido: un ventilador se aprende, una voz no.
      this.floor += (rms - this.floor) * (rms < this.floor ? 0.2 : 0.012);
      this.floor = Math.min(0.05, Math.max(0.0015, this.floor));
      this.loud = rms > Math.max(this.floor * 3.2, 0.011) ? this.loud + frameMs : 0;
      if (this.loud >= startMs) {
        this.talking = true;
        this.quiet = 0;
        this.voiced = this.loud;
        return { type: 'inicio' };
      }
      const keep = Math.ceil((prerollMs + startMs) / frameMs);
      if (this.frames.length > keep) this.frames.splice(0, this.frames.length - keep);
      return null;
    }

    if (rms > Math.max(this.floor * 2, 0.008)) {
      this.voiced += frameMs;
      this.quiet = 0;
    } else this.quiet += frameMs;

    if (this.quiet >= endMs || this.frames.length * frameMs >= maxMs) {
      const ok = this.voiced >= minMs;
      const all = this.frames;
      const n = all.reduce((a, f) => a + f.length, 0);
      const samples = new Float32Array(n);
      let i = 0;
      for (const f of all) { samples.set(f, i); i += f.length; }
      this.reset();
      return ok ? { type: 'fin', samples } : { type: 'descartado' };
    }
    return null;
  }
}

/** PCM de 16 bits, mono. */
export function toWav(samples: Float32Array, rate: number): Blob {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  b.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  text(36, 'data');
  b.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  return new Blob([b.buffer], { type: 'audio/wav' });
}
