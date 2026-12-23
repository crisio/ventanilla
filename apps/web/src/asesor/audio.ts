import { effect, signal } from '@preact/signals';
import { keep, recall } from '../lib/store.ts';

/** Un solo contexto de audio para el timbre y el medidor del micrófono. */
let ctx: AudioContext | null = null;
/** false = el navegador todavía no deja sonar nada (falta un toque en la página). */
export const audioReady = signal(false);

export function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    const sync = () => { audioReady.value = ctx?.state === 'running'; };
    ctx.addEventListener('statechange', sync);
    sync();
    const wake = () => void ctx?.resume();
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

/** Campanilla de mostrador: parciales de metal que se apagan solos. */
function strike(c: AudioContext, at: number, hz: number, gain: number): void {
  const out = c.createGain();
  out.gain.value = gain;
  out.connect(c.destination);
  const partials: [number, number, number][] = [[1, 1, 1.5], [2.01, 0.45, 0.9], [2.76, 0.28, 0.6], [5.4, 0.1, 0.25]];
  for (const [ratio, level, decay] of partials) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = hz * ratio;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + decay + 0.05);
  }
}

export function chime(gain = 0.2): void {
  const c = audio();
  if (c.state !== 'running') return;
  const t = c.currentTime + 0.02;
  strike(c, t, 987.8, gain);
  strike(c, t + 0.24, 784, gain);
}

const KEY = 'ventanilla.asesor.timbre';
export const ringOn = signal(recall('localStorage', KEY) !== 'no');
effect(() => void keep('localStorage', KEY, ringOn.value ? 'si' : 'no'));

let timer = 0;
let rings = 0;
/** Repite mientras alguien espera; sube un poco si nadie contesta. */
export function startRing(): void {
  if (timer) return;
  rings = 0;
  const go = () => {
    if (ringOn.value) chime(Math.min(0.34, 0.16 + rings++ * 0.03));
  };
  go();
  timer = window.setInterval(go, 3400);
}
export function stopRing(): void {
  clearInterval(timer);
  timer = 0;
}

/** Avisa el volumen (0 a 1) del micrófono varias veces por segundo. */
export function watchLevel(stream: MediaStream, fn: (level: number) => void): () => void {
  const track = stream.getAudioTracks()[0];
  if (!track) return () => undefined;
  const c = audio();
  const src = c.createMediaStreamSource(new MediaStream([track]));
  const an = c.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  let raf = 0;
  let smooth = 0;
  const loop = () => {
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    // De -55 dB (silencio de oficina) a -12 dB (voz fuerte).
    const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-6);
    const now = Math.min(1, Math.max(0, (db + 55) / 43));
    smooth = now > smooth ? now * 0.6 + smooth * 0.4 : smooth * 0.9 + now * 0.1;
    fn(smooth);
    raf = requestAnimationFrame(loop);
  };
  loop();
  return () => {
    cancelAnimationFrame(raf);
    src.disconnect();
  };
}
