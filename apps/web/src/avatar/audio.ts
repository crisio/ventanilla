/**
 * Un solo AudioContext para toda la pantalla. La voz pasa por un AnalyserNode
 * que cualquiera puede leer (medidores, ondas).
 */
import type { Envelope } from './visemes-es.ts';

let context: AudioContext | null = null;
let analyser: AnalyserNode | null = null;

export function getAudioContext(): AudioContext {
  if (!context || context.state === 'closed') {
    context = new AudioContext({ latencyHint: 'interactive' });
    analyser = null;
  }
  return context;
}

/** Analizador por el que pasa la voz de Lucía. */
export function getVoiceAnalyser(): AnalyserNode {
  const ctx = getAudioContext();
  if (!analyser) {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.6;
  }
  return analyser;
}

/**
 * Despierta el contexto (los navegadores lo dejan dormido hasta que alguien
 * toca la pantalla). Devuelve si quedó sonando; nunca se queda esperando.
 */
export async function resumeAudio(timeoutMs = 400): Promise<boolean> {
  const ctx = getAudioContext();
  if (ctx.state === 'running') return true;
  await Promise.race([
    ctx.resume().catch(() => undefined),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
  return (ctx as AudioContext).state === 'running';
}

/**
 * Dentro de un toque: Safari no deja que suene nada en una página si lo primero no salió de ahí,
 * ni la voz del navegador ni la grabada. Las dos arrancan en silencio.
 */
export function unlockAudio(): void {
  void resumeAudio();
  const ctx = getAudioContext();
  const hush = ctx.createBufferSource();
  hush.buffer = ctx.createBuffer(1, 1, 22_050);
  hush.connect(ctx.destination);
  hush.start();
  if ('speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  }
}

/** En un iPhone: que se oiga aunque el botón de silencio esté puesto. Con micrófono hay que decirlo antes de abrirlo. */
export function audioSession(type: 'playback' | 'play-and-record'): void {
  for (const w of new Set([window, parent])) {
    try {
      const { audioSession: session } = w.navigator as { audioSession?: { type: string } };
      if (session && session.type !== type) session.type = type;
    } catch {
      // Lo de afuera es de otro sitio.
    }
  }
}

/** Energía de la voz cada 10 ms, suavizada y normalizada a su propio pico. */
export function energyEnvelope(buffer: AudioBuffer): Envelope {
  const hop = 0.01;
  const size = Math.max(1, Math.round(buffer.sampleRate * hop));
  const frames = Math.max(1, Math.ceil(buffer.length / size));
  const rms = new Float32Array(frames);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    let n = 0;
    const end = Math.min(buffer.length, (f + 1) * size);
    for (const data of channels) {
      // Una de cada dos muestras alcanza para medir energía.
      for (let i = f * size; i < end; i += 2) {
        const v = data[i] ?? 0;
        sum += v * v;
        n++;
      }
    }
    rms[f] = n ? Math.sqrt(sum / n) : 0;
  }
  // El percentil 95 como referencia: un golpe aislado no aplasta el resto.
  const sorted = Float32Array.from(rms).sort();
  const ref = Math.max(1e-4, sorted[Math.floor(frames * 0.95)] ?? 0);
  const values = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const a = rms[Math.max(0, f - 1)] ?? 0;
    const b = rms[f] ?? 0;
    const c = rms[Math.min(frames - 1, f + 1)] ?? 0;
    values[f] = Math.min(1, (a + 2 * b + c) / 4 / ref);
  }
  return { values, hop };
}
