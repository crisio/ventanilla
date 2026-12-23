import { signal } from '@preact/signals';
import { getAudioContext } from '../avatar/audio.ts';
import type { AvatarStage } from '../avatar/types.ts';
import { API_URL, IS_LOCAL } from '../lib/config.ts';
import { recorded } from './grabada.ts';
import { toWav, Vad } from './vad.ts';

/* ─────────────── hablar ─────────────── */

const cache = new Map<string, Promise<AudioBuffer | null>>();

async function fetchSpeech(text: string, token: string, ctx: AudioContext, personal: boolean): Promise<AudioBuffer> {
  const r = await fetch(`${API_URL}/api/voz/decir`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(personal ? { text, personal } : { text }),
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw new Error(`voz ${r.status}`);
  return ctx.decodeAudioData(await r.arrayBuffer());
}

function spanishVoice(): SpeechSynthesisVoice | null {
  const es = speechSynthesis.getVoices().filter((v) => /^es\b/i.test(v.lang.replace('_', '-')));
  const score = (v: SpeechSynthesisVoice) =>
    (/hn|419|mx|us|co|gt/i.test(v.lang) ? 4 : 0) + (/natural|online|neural|premium/i.test(v.name) ? 3 : 0) + (/paulina|sabina|dalia|karla|mónica|monica|google/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
  return es.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** En un iPhone la lista de voces puede llegar vacía y aun así hablar: basta decirle el idioma. */
const APPLE_TOUCH = navigator.maxTouchPoints > 1 && /apple/i.test(navigator.vendor);

export class Mouth {
  readonly progress = signal(0);
  private abort: AbortController | null = null;
  muted = false;

  constructor(private readonly stage: () => AvatarStage | null, private readonly token: string | null) {}

  /** Termina cuando acaba de hablar. false = lo interrumpieron. */
  async say(speech: string, personal = false): Promise<boolean> {
    this.stop();
    const abort = new AbortController();
    this.abort = abort;
    const { signal: sig } = abort;
    this.progress.value = 0;
    const onProgress = (r: number) => {
      if (!sig.aborted) this.progress.value = r;
    };

    let audio: AudioBuffer | null = null;
    const { token } = this;
    if ((IS_LOCAL || token) && !this.muted) {
      const ctx = getAudioContext();
      const hit = cache.get(speech) ?? (token ? fetchSpeech(speech, token, ctx, personal) : recorded(speech, ctx));
      if (!personal) cache.set(speech, hit);
      if (cache.size > 40) cache.delete(cache.keys().next().value!);
      audio = await hit.catch(() => {
        cache.delete(speech);
        return null;
      });
      if (sig.aborted) return false;
    }

    const stage = this.stage();
    const moving = stage
      ? stage.speak(audio ? { text: speech, audio, onProgress, signal: sig } : { text: speech, onProgress, signal: sig })
      : audio
        ? playPlain(audio, getAudioContext(), onProgress, sig)
        : readingTime(speech, onProgress, sig);
    if (!audio && !this.muted) {
      const spoken = this.synth(speech, sig);
      await Promise.race([Promise.all([moving, spoken]), aborted(sig)]);
    } else await Promise.race([moving, aborted(sig)]);

    if (sig.aborted) return false;
    this.progress.value = 1;
    return true;
  }

  stop(): void {
    this.abort?.abort();
    this.abort = null;
    this.stage()?.stopSpeaking();
    // Safari puede tragarse lo que se dice justo después de cancelar: solo si de verdad hay algo que callar.
    if ('speechSynthesis' in window && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
  }

  private synth(text: string, sig: AbortSignal): Promise<void> {
    if (!('speechSynthesis' in window)) return Promise.resolve();
    const voice = spanishVoice();
    if (!voice && !(APPLE_TOUCH && speechSynthesis.getVoices().length === 0)) return Promise.resolve();
    return new Promise((done) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? 'es-MX';
      u.rate = 0.97;
      // Chrome a veces no avisa el final: nunca se espera más de lo razonable.
      const cap = setTimeout(done, 2500 + text.length * 110);
      const end = () => {
        clearTimeout(cap);
        done();
      };
      u.onend = end;
      u.onerror = end;
      sig.addEventListener('abort', end, { once: true });
      speechSynthesis.speak(u);
    });
  }
}

const aborted = (s: AbortSignal) => new Promise<void>((r) => (s.aborted ? r() : s.addEventListener('abort', () => r(), { once: true })));

function readingTime(text: string, onProgress: (r: number) => void, sig: AbortSignal): Promise<void> {
  const ms = 500 + text.length * 62;
  return ticking(ms, onProgress, sig);
}
export function playPlain(audio: AudioBuffer, ctx: AudioContext, onProgress: (r: number) => void, sig: AbortSignal): Promise<void> {
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.connect(ctx.destination);
  src.start();
  sig.addEventListener('abort', () => src.stop(), { once: true });
  return ticking(audio.duration * 1000, onProgress, sig);
}
function ticking(ms: number, onProgress: (r: number) => void, sig: AbortSignal): Promise<void> {
  const t0 = performance.now();
  return new Promise((done) => {
    const id = setInterval(() => {
      const r = Math.min(1, (performance.now() - t0) / ms);
      if (!sig.aborted) onProgress(r);
      if (r >= 1 || sig.aborted) {
        clearInterval(id);
        done();
      }
    }, 60);
  });
}

/* ─────────────── escuchar ─────────────── */

export interface Heard {
  onText(text: string): void;
  onStart?(): void;
  onLevel?(level: number): void;
}

/** Un oído se abre solo cuando el avatar calla, así no se escucha a sí mismo. */
export interface Ear {
  readonly supported: boolean;
  open(): void;
  close(): void;
  dispose(): void;
}

/** Con servidor: corta la frase aquí y manda solo ese pedacito a transcribir. */
export async function serverEar(stream: MediaStream, token: string, h: Heard): Promise<Ear> {
  const ctx = new AudioContext({ sampleRate: 16_000 });
  await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}oido/captura.js`).catch((e: unknown) => {
    void ctx.close();
    throw e;
  });
  const src = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  const node = new AudioWorkletNode(ctx, 'captura');
  const vad = new Vad();
  let on = false;
  let turn = 0;
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (!on) return;
    const ev = vad.push(e.data);
    h.onLevel?.(vad.level);
    if (ev?.type === 'inicio') h.onStart?.();
    if (ev?.type !== 'fin') return;
    const mine = ++turn;
    void fetch(`${API_URL}/api/voz/escuchar`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'audio/wav' },
      body: toWav(ev.samples, 16_000),
      signal: AbortSignal.timeout(9000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ text: string }>) : { text: '' }))
      .then(({ text }) => {
        if (mine === turn && on && text.trim()) h.onText(text.trim());
      })
      .catch(() => undefined);
  };
  src.connect(node);
  // No saca ningún sonido, pero Safari solo hace correr lo que llega a la salida.
  node.connect(ctx.destination);
  return {
    supported: true,
    open() {
      vad.reset();
      on = true;
      void ctx.resume();
    },
    close() {
      on = false;
      h.onLevel?.(0);
    },
    dispose() {
      on = false;
      src.disconnect();
      void ctx.close();
    },
  };
}

interface Recognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onspeechstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}

/** Demo local: el reconocimiento de voz del navegador, si lo tiene. */
export function browserEar(h: Heard): Ear {
  const W = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Rec = W.SpeechRecognition ?? W.webkitSpeechRecognition;
  if (!Rec) return { supported: false, open: () => undefined, close: () => undefined, dispose: () => undefined };
  const rec = new Rec();
  let on = false;
  let running = false;
  let dead = false;
  rec.lang = 'es-MX';
  rec.interimResults = true;
  rec.continuous = false;
  const start = () => {
    if (!on || running || dead) return;
    try {
      rec.start();
      running = true;
    } catch {
      /* ya estaba escuchando */
    }
  };
  rec.onspeechstart = () => h.onStart?.();
  rec.onresult = (e) => {
    const r = e.results[e.resultIndex];
    h.onLevel?.(0.5);
    if (on && r?.isFinal && r[0]) h.onText(r[0].transcript);
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'network') dead = true;
  };
  rec.onend = () => {
    running = false;
    h.onLevel?.(0);
    setTimeout(start, 250);
  };
  return {
    supported: true,
    open() {
      on = true;
      start();
    },
    close() {
      on = false;
      if (running) rec.abort();
    },
    dispose() {
      on = false;
      dead = true;
      rec.abort();
    },
  };
}
