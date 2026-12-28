/**
 * El oído en un teléfono: el de la demostración y el de la app de un cliente.
 *
 * Con el micrófono abierto, un teléfono baja el volumen de lo que suena o lo manda al auricular.
 * Por eso aquí se abre solo cuando Lucía calla y se cierra antes de que conteste: así se le oye
 * con todo el volumen y no se escucha a sí misma. Se corta la frase aquí y solo ese pedacito
 * va al servidor, que devuelve el texto y no lo guarda.
 */
import { audioSession, getAudioContext, resumeAudio } from '../avatar/audio.ts';
import { API_URL } from '../lib/config.ts';
import { askSenses, stopMedia, VOICE } from '../lib/media.ts';
import { toWav, Vad } from './vad.ts';
import type { Ear, Heard } from './voice.ts';

/**
 * abre → se está encendiendo · oye → ya puede hablar · otra → no se entendió, que lo repita ·
 * entiende → ya habló, se está pasando a texto · descansa → se cerró; con un toque se abre otra vez ·
 * sin → no hay con qué oír.
 */
export type Hearing = 'abre' | 'oye' | 'otra' | 'entiende' | 'descansa' | 'sin';

/** Nadie habla: el micrófono de un teléfono no se queda abierto. */
const REST_MS = 45_000;

export class PhoneEar implements Ear {
  readonly supported = true;
  /** La conversación quiere oír, aunque ahora la página esté escondida. */
  private wanted = false;
  /** Cuenta las veces que se abrió o se cerró: lo que venía de antes ya no vale. */
  private turn = 0;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: Promise<AudioWorkletNode> | null = null;
  private readonly vad = new Vad();
  private rest = 0;
  private refused = 0;
  private failed = 0;
  /** Se acabó la voz de hoy, o aquí no se ofrece. */
  private over = false;

  /** `token`: el de la app de un cliente. Sin él se usa el oído de la demostración, que tiene su propio tope. */
  constructor(private readonly h: Heard & { onHearing(s: Hearing): void }, private readonly token: string | null) {
    document.addEventListener('visibilitychange', this.seen);
  }

  open(): void {
    this.wanted = true;
    if (!document.hidden) void this.listen('oye');
  }
  close(): void {
    this.wanted = false;
    this.release();
  }
  dispose(): void {
    this.close();
    document.removeEventListener('visibilitychange', this.seen);
  }

  /** Al cambiar de aplicación el teléfono corta el micrófono: se suelta, y al volver se abre otro. */
  private readonly seen = () => {
    if (document.hidden) this.release();
    else if (this.wanted) void this.listen('oye');
  };

  private async listen(as: 'oye' | 'otra'): Promise<void> {
    this.release();
    if (this.refused > 1 || this.over) return this.h.onHearing('sin');
    const mine = this.turn;
    this.h.onHearing('abre');
    audioSession('play-and-record');
    let stream: MediaStream | null = null;
    try {
      stream = await askSenses({ audio: VOICE });
      const ctx = getAudioContext();
      await resumeAudio();
      const node = await this.worklet(ctx);
      if (mine !== this.turn) return stopMedia(stream);
      this.stream = stream;
      this.source = ctx.createMediaStreamSource(stream);
      this.source.connect(node);
      // Una llamada o Siri se quedan con el micrófono.
      stream.getAudioTracks()[0]?.addEventListener('ended', () => mine === this.turn && this.sleep());
    } catch (e) {
      stopMedia(stream);
      if (mine !== this.turn) return;
      console.warn('[oído] no se abrió el micrófono', e);
      this.refused++;
      return this.sleep();
    }
    this.refused = 0;
    this.vad.reset();
    this.h.onHearing(as);
    this.rest = window.setTimeout(() => this.sleep(), REST_MS);
  }

  private sleep(): void {
    this.release();
    this.h.onHearing(this.refused > 1 || this.over ? 'sin' : 'descansa');
  }

  private release(): void {
    this.turn++;
    clearTimeout(this.rest);
    this.source?.disconnect();
    this.source = null;
    stopMedia(this.stream);
    this.stream = null;
    this.h.onLevel?.(0);
    audioSession('playback');
  }

  /** Uno solo para toda la visita, en el mismo contexto que ya suena: uno nuevo nacería dormido. */
  private worklet(ctx: AudioContext): Promise<AudioWorkletNode> {
    this.node ??= (async () => {
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}oido/captura.js`);
      const node = new AudioWorkletNode(ctx, 'captura');
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.frame(e.data);
      // No saca ningún sonido, pero Safari solo hace correr lo que llega a la salida.
      node.connect(ctx.destination);
      return node;
    })();
    this.node.catch(() => (this.node = null));
    return this.node;
  }

  private frame(samples: Float32Array): void {
    if (!this.source) return;
    const ev = this.vad.push(samples);
    this.h.onLevel?.(this.vad.level);
    if (ev?.type === 'inicio') {
      clearTimeout(this.rest);
      this.h.onStart?.();
    } else if (ev?.type === 'descartado') this.rest = window.setTimeout(() => this.sleep(), REST_MS);
    else if (ev?.type === 'fin') void this.understand(ev.samples);
  }

  private async understand(samples: Float32Array): Promise<void> {
    this.release();
    const mine = this.turn;
    this.h.onHearing('entiende');
    let text = '';
    try {
      const r = await fetch(`${API_URL}/api/${this.token ? 'voz' : 'demo'}/escuchar`, {
        method: 'POST', headers: { 'content-type': 'audio/wav', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) }, body: toWav(samples, 16_000), signal: AbortSignal.timeout(9000),
      });
      this.over = r.status === 429 || r.status === 404 || r.status === 403;
      if (!r.ok) throw new Error(`oído ${r.status}`);
      text = ((await r.json()) as { text: string }).text.trim();
      this.failed = 0;
    } catch (e) {
      console.warn('[oído] no se pudo pasar a texto', e);
      this.failed++;
    }
    if (mine !== this.turn || !this.wanted) return;
    if (text) return this.h.onText(text);
    // Dos seguidas sin respuesta del servidor: que descanse, y con un toque se intenta otra vez.
    if (this.failed < 2) return void this.listen('otra');
    this.failed = 0;
    this.sleep();
  }
}
