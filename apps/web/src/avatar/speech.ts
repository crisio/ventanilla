/**
 * Una intervención hablada: reproduce el audio (o cuenta el tiempo si la voz la
 * pone otro) y dice, en cada instante, cómo va la boca. No sabe nada de 3D.
 */
import { energyEnvelope, getAudioContext, getVoiceAnalyser, resumeAudio } from './audio.ts';
import type { SpeakInput } from './types.ts';
import {
  type Envelope,
  fitToEnvelope,
  sampleVisemes,
  textToVisemes,
  VISEME_COUNT,
  type VisemeTimeline,
} from './visemes-es.ts';

/** Un acento de la frase: ahí se levantan las cejas y la cabeza marca el golpe. */
export interface Accent {
  time: number;
  strength: number;
}

export interface MouthFrame {
  /** Pesos de los 15 visemas, 0–1. */
  visemes: Float32Array;
  /** Volumen de la voz en este instante, 0–1. */
  level: number;
  /** 1 mientras hablan; baja en las pausas y al terminar. */
  activity: number;
}

const FADE = 0.09;

/** Escoge las sílabas fuertes que merecen énfasis, sin que caiga uno en cada palabra. */
function pickAccents(tl: VisemeTimeline): Accent[] {
  const out: Accent[] = [];
  let last = -9;
  let phraseStart = 0;
  for (const e of tl.events) {
    if (!e.stressed) continue;
    const pause = tl.pauses.find((p) => p.end <= e.start + 1e-6 && p.end > phraseStart);
    const opening = pause !== undefined || out.length === 0;
    if (pause) phraseStart = pause.end;
    if (e.start - last < (opening ? 0.5 : 1.15)) continue;
    out.push({ time: e.start, strength: opening ? 1 : 0.55 + 0.35 * ((out.length * 0.618) % 1) });
    last = e.start;
  }
  return out;
}

export class Speech {
  readonly done: Promise<void>;
  readonly accents: Accent[];
  timeline: VisemeTimeline;
  private envelope: Envelope | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  /** Momento de inicio en el reloj del audio, o -1 si se cuenta con el del sistema. */
  private audioStart = -1;
  private wallStart = 0;
  private clock = 0;
  private lastWall = 0;
  private finished = false;
  private stopping = false;
  /** Cuánto se ve la boca: baja a 0 al interrumpir. */
  private fade = 1;
  private readonly timer: ReturnType<typeof setInterval>;
  private resolve!: () => void;
  private readonly onAbort = () => this.stop();
  private started = false;

  constructor(private readonly input: SpeakInput) {
    this.done = new Promise((r) => {
      this.resolve = r;
    });
    const base = textToVisemes(input.text);
    if (input.audio) {
      this.envelope = energyEnvelope(input.audio);
      this.timeline = fitToEnvelope(base, this.envelope, input.audio.duration);
    } else this.timeline = base;
    this.accents = pickAccents(this.timeline);
    // Con la pestaña oculta no hay cuadros, pero el avance y el final deben seguir.
    this.timer = setInterval(() => this.tick(), 60);
    if (input.signal?.aborted) {
      this.finish();
      return;
    }
    input.signal?.addEventListener('abort', this.onAbort, { once: true });
    void this.begin();
  }

  private async begin(): Promise<void> {
    const { audio } = this.input;
    let sounding = false;
    if (audio) {
      sounding = await resumeAudio();
      if (this.finished || this.stopping) return;
      const ctx = getAudioContext();
      this.source = ctx.createBufferSource();
      this.source.buffer = audio;
      this.gain = ctx.createGain();
      this.source.connect(this.gain);
      this.gain.connect(getVoiceAnalyser());
      this.gain.connect(this.input.destination ?? ctx.destination);
      if (sounding) {
        this.audioStart = ctx.currentTime + 0.03;
        this.source.start(this.audioStart);
      }
      // Si el navegador no dejó sonar, al menos la boca y los subtítulos avanzan.
    }
    this.wallStart = this.lastWall = performance.now();
    this.clock = sounding ? -0.03 : 0;
    this.started = true;
  }

  get duration(): number {
    return this.input.audio?.duration ?? this.timeline.duration;
  }

  get ended(): boolean {
    return this.finished;
  }

  /** Segundos desde que empezó a sonar en el parlante. */
  get time(): number {
    return this.clock;
  }

  /** Avanza el reloj. Lo llaman el render y un temporizador; llamarlo de más no hace daño. */
  tick(): void {
    if (this.finished || !this.started) return;
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.lastWall) / 1000);
    this.lastWall = now;
    if (this.stopping) {
      this.fade = Math.max(0, this.fade - dt / FADE);
      this.clock += dt;
      if (this.fade === 0) this.finish();
      return;
    }
    if (this.audioStart >= 0) {
      const ctx = getAudioContext();
      // Lo que se oye va atrasado respecto a lo que se encola.
      const latency = Math.min(0.3, ctx.outputLatency || ctx.baseLatency || 0);
      const heard = ctx.currentTime - this.audioStart - latency;
      // currentTime avanza a saltos: se sigue el reloj propio y se corrige de a poco.
      this.clock += dt;
      const drift = heard - this.clock;
      this.clock += Math.abs(drift) > 0.08 ? drift : drift * 0.12;
    } else this.clock = (now - this.wallStart) / 1000;
    const total = this.duration;
    this.input.onProgress?.(total > 0 ? Math.min(1, Math.max(0, this.clock / total)) : 1);
    if (this.clock >= total + 0.04) this.finish();
  }

  /** Corta con un desvanecido corto: ni la voz ni la boca dan un salto. */
  stop(): void {
    if (this.finished || this.stopping) return;
    this.stopping = true;
    this.lastWall = performance.now();
    if (!this.started) {
      this.finish();
      return;
    }
    if (this.gain && this.source) {
      const ctx = getAudioContext();
      const g = this.gain.gain;
      g.cancelScheduledValues(ctx.currentTime);
      g.setValueAtTime(g.value, ctx.currentTime);
      g.linearRampToValueAtTime(0, ctx.currentTime + FADE * 0.8);
      if (this.audioStart >= 0) this.source.stop(ctx.currentTime + FADE);
    }
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.timer);
    this.input.signal?.removeEventListener('abort', this.onAbort);
    const { source, gain } = this;
    if (source && gain) {
      // Se suelta después del desvanecido para no cortar la cola.
      setTimeout(() => {
        source.disconnect();
        gain.disconnect();
      }, 150);
    }
    this.resolve();
  }

  private level(t: number): number {
    if (this.envelope) {
      const { values, hop } = this.envelope;
      const x = t / hop;
      const i = Math.floor(x);
      const a = values[i] ?? 0;
      return a + ((values[i + 1] ?? 0) - a) * (x - i);
    }
    // Sin audio: un volumen verosímil, con un pulso por sílaba.
    if (t < 0 || t > this.timeline.duration) return 0;
    if (this.timeline.pauses.some((p) => t > p.start && t < p.end)) return 0;
    return 0.6 + 0.22 * Math.sin(t * 27) * Math.sin(t * 7.3 + 1);
  }

  sample(out: MouthFrame): void {
    if (!this.started) {
      out.visemes.fill(0);
      out.visemes[0] = 1;
      out.level = 0;
      out.activity = 0;
      return;
    }
    const t = this.clock;
    sampleVisemes(this.timeline, t, out.visemes);
    out.level = this.level(t + 0.02) * this.fade;
    const inPause = this.timeline.pauses.some((p) => t > p.start + 0.08 && t < p.end - 0.08);
    out.activity = t > this.duration ? 0 : (inPause ? 0.25 : 1) * this.fade;
    if (this.fade < 1) {
      for (let k = 1; k < VISEME_COUNT; k++) out.visemes[k] = (out.visemes[k] ?? 0) * this.fade;
    }
  }
}
