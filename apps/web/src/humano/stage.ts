/**
 * Una persona filmada, en el lugar de Lucía en 3D. Reproduce las tomas de su paquete,
 * las une sin que se note y le pone encima la boca que corresponde a lo que dice.
 */
import type { Box, ClipId, HumanPack } from '@ventanilla/core';
import { approach, clamp, smooth, Spring } from '../avatar/motion.ts';
import { type MouthFrame, Speech } from '../avatar/speech.ts';
import type { AvatarGesture, AvatarMood, AvatarStage, SpeakInput } from '../avatar/types.ts';
import { VISEME_COUNT, type VisemeTimeline } from '../avatar/visemes-es.ts';
import { IDENTITY } from './affine.ts';
import { Director, JOIN, type Moment } from './director.ts';
import type { HumanSource } from './find.ts';
import { gainOf, Painter, type Picture, type Plate, thumb } from './gl.ts';
import { Lips } from './lips.ts';

/** Con esto basta para empezar a atender; lo demás llega mientras tanto. */
const FIRST: readonly ClipId[] = ['reposo', 'escucha', 'habla'];
/** Para quien pidió menos movimiento: ni gestos ni caras, solo está ahí y habla. */
const STILL: readonly ClipId[] = ['reposo', 'reposo2', 'escucha'];
/** La que se ve, la que se va o viene, y dos listas. Cada una ocupa un decodificador. */
const REELS = 4;
/** La pantalla del tótem. Más pixeles que esto no agregan nada: la toma es de 720. */
const MAX_HEIGHT = 1920;
/** Sin un cuadro nuevo en este tiempo, la toma se trabó y hay que poner otra. */
const STUCK = 2.5;
/** La boca escogida tarda un paso en verse entera y la pantalla un cuadro en mostrarla: se le pide antes. */
const LEAD = 0.05;

/** Altura de los ojos desde el borde de arriba (0–1): la misma que Lucía en 3D. */
const EYES = { medium: 0.385, close: 0.4 } as const;

/** Alto visible, en píxeles del video. La toma siempre cubre la pantalla entera. */
export function heightFor(p: HumanPack, aspect: number, framing: keyof typeof EYES): number {
  const eyes = EYES[framing];
  // Un pelo menos que el máximo: al seguir a la persona no se debe asomar el borde.
  const most = 0.985 * Math.min(p.height, p.width / aspect, p.eyes[1] / eyes, (p.height - p.eyes[1]) / (1 - eyes));
  return framing === 'medium' ? most : Math.min(most, Math.max(p.face[3] / 0.42, (p.face[2] * 1.2) / aspect));
}

export function viewFor(p: HumanPack, aspect: number, height: number, eyes: number): Box {
  const width = height * aspect;
  return [
    clamp(p.eyes[0] - width / 2, 0, Math.max(0, p.width - width)),
    clamp(p.eyes[1] - eyes * height, 0, Math.max(0, p.height - height)),
    width,
    height,
  ];
}

/** La hora se nota en la luz, pero la piel sigue siendo piel: cara y orillas, por separado. */
const HOURS: [hour: number, near: number[], far: number[]][] = [
  [0, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [4.8, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [6.4, [1.02, 0.98, 0.94], [0.95, 0.9, 0.88]],
  [8.5, [1, 1, 1], [1, 1, 1]],
  [16, [1, 1, 1], [1, 1, 1]],
  [17.8, [1.04, 0.985, 0.92], [0.98, 0.9, 0.84]],
  [19.2, [0.98, 0.93, 0.9], [0.76, 0.74, 0.84]],
  [21, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [24, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
];
/** Seis números: el tinte de la cara y el de las orillas. */
export function lightAt(hour: number): number[] {
  const h = ((hour % 24) + 24) % 24;
  const i = HOURS.findIndex(([at]) => at > h);
  const [a, b] = [HOURS[i - 1]!, HOURS[i]!];
  const t = (h - a[0]) / (b[0] - a[0]);
  const to = [...b[1], ...b[2]];
  return [...a[1], ...a[2]].map((v, k) => v + (to[k]! - v) * t);
}

const PLAIN = [1, 1, 1] as const;

/** Los mismos sonidos, un poco antes. Lo que dura la frase no cambia. */
export function sooner(tl: VisemeTimeline, by: number): VisemeTimeline {
  const move = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: x.start - by, end: x.end - by });
  return { ...tl, events: tl.events.map(move), pauses: tl.pauses.map(move) };
}

/** Un reproductor con su textura. Imagen y cabeza se actualizan juntas, en el mismo cuadro. */
class Reel {
  readonly video = document.createElement('video');
  readonly plate: Plate;
  clip: ClipId | null = null;
  /** Ya tiene en la textura el principio de la toma. */
  ready = false;
  /** Segundos sin un cuadro nuevo. */
  idle = 0;
  private seconds = 0;
  private url = '';

  constructor(private readonly painter: Painter, private readonly tone: (r: Reel) => readonly number[], private readonly onFrame: () => void, private readonly onFail: (r: Reel) => void) {
    this.plate = { texture: painter.texture(), head: IDENTITY, time: 0, gain: PLAIN };
    const v = this.video;
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.disableRemotePlayback = true;
    v.addEventListener('loadeddata', this.first);
    v.addEventListener('seeked', this.first);
    v.addEventListener('error', () => this.url && this.onFail(this));
    v.requestVideoFrameCallback(this.frame);
  }

  get left(): number {
    return this.video.ended ? 0 : this.seconds - this.plate.time;
  }

  load(clip: ClipId, url: string, c: { seconds: number; head: number[] }): void {
    const { video } = this;
    this.ready = false;
    this.idle = 0;
    video.pause();
    if (this.url === url) {
      video.currentTime = 0;
      return;
    }
    this.clip = clip;
    this.url = url;
    this.seconds = c.seconds;
    this.plate.head = c.head;
    video.src = url;
  }

  play(): Promise<void> {
    this.idle = 0;
    return this.video.play();
  }

  /** El cuadro que está en el reproductor pasa a la textura. */
  take(time = this.video.currentTime): void {
    if (this.video.readyState < 2) return;
    this.painter.upload(this.plate.texture, this.video);
    this.plate.time = time;
    this.idle = 0;
    this.onFrame();
  }

  /** `mediaTime` es el instante exacto del cuadro: con `currentTime` la boca se corre uno. */
  private readonly frame = (_: number, meta: VideoFrameCallbackMetadata) => {
    this.video.requestVideoFrameCallback(this.frame);
    if (this.ready) this.take(meta.mediaTime);
  };

  private readonly first = () => {
    if (!this.url || this.ready || this.video.seeking) return;
    this.take();
    this.ready = this.video.readyState >= 2;
    if (this.ready) this.plate.gain = this.tone(this);
  };

  empty(): void {
    this.clip = null;
    this.ready = false;
    this.url = '';
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }
}

export class HumanStage implements AvatarStage {
  private readonly abort = new AbortController();
  private readonly pack: HumanPack;
  private el: HTMLElement | null = null;
  private painter: Painter | null = null;
  private poster: Plate | null = null;
  /** El retrato en chiquito: los colores que deben tener todas las tomas. */
  private portrait: Uint8ClampedArray | null = null;
  private readonly tones = new Map<ClipId, readonly number[]>();
  private reels: Reel[] = [];
  private readonly urls = new Map<ClipId, string>();
  private readonly failures = new Map<ClipId, number>();
  private readonly director = new Director((c) => this.urls.has(c) && (!this.calm || STILL.includes(c)));
  private readonly lips: Lips | null;
  private readonly heard: MouthFrame = { visemes: new Float32Array(VISEME_COUNT), level: 0, activity: 0 };

  /** `null`: todavía se ve el retrato. */
  private now: Reel | null = null;
  private before: Plate | null = null;
  private join = 1;
  private fade = 0.2;
  private coming: { reel: Reel; fade: number } | null = null;
  private prepareIn = 0;
  private refused = false;

  private speech: Speech | null = null;
  private readonly moment: Moment = { mood: 'neutral', speaking: false, listening: false };
  private framing: keyof typeof EYES = 'medium';
  private readonly tall = new Spring(0, 5);
  private readonly eyes = new Spring(EYES.medium, 5);
  private target: { x: number; y: number } | null = null;
  private readonly leanX = new Spring(0, 2.5);
  private readonly leanY = new Spring(0, 2.5);
  private hour: number[] = lightAt(10);
  private light: number[] | null = null;

  private active = true;
  private lost = false;
  private disposed = false;
  private dirty = true;
  private raf = 0;
  private last = 0;
  private readonly calmQuery = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private readonly human: HumanSource) {
    this.pack = human.pack;
    this.lips = human.pack.mouth && new Lips(human.pack.mouth);
  }

  private get calm(): boolean {
    return this.calmQuery.matches;
  }

  async mount(el: HTMLElement, onProgress?: (ratio: number) => void): Promise<void> {
    if (this.disposed) throw new Error('Este avatar ya se cerró; hay que crear otro.');
    if (this.painter) throw new Error('Este avatar ya está montado.');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    canvas.setAttribute('aria-hidden', 'true');
    const { signal } = this.abort;
    const { pack } = this;
    try {
      const painter = (this.painter = new Painter(canvas, pack));
      this.el = el;
      canvas.addEventListener('webglcontextlost', this.onLost);
      canvas.addEventListener('webglcontextrestored', this.onRestored);
      document.addEventListener('visibilitychange', this.schedule);

      // Lo primero que se ve es su propio retrato, en el mismo lugar donde va a cobrar vida.
      this.poster = { texture: painter.texture(), head: IDENTITY, time: 0, gain: PLAIN };
      await this.showPoster();
      signal.throwIfAborted();
      el.append(canvas);
      this.resize();

      const first = FIRST.filter((c) => pack.clips[c]);
      let done = 0;
      const count = () => onProgress?.(++done / (first.length + 1));
      await Promise.all([
        this.loadMouths().then(count),
        ...first.map((c) => this.fetchClip(c).then(count, (e: unknown) => {
          signal.throwIfAborted();
          if (c === 'reposo') throw e;
          console.warn(`[humano] se sigue sin la toma «${c}»`, e);
        })),
      ]);
      signal.throwIfAborted();
      this.reels = Array.from({ length: REELS }, () => new Reel(painter, this.tone, () => (this.dirty = true), this.onFail));
      await this.warmUp();
      signal.throwIfAborted();
    } catch (e) {
      if (!signal.aborted) this.human.failed?.();
      this.dispose();
      throw e;
    }
    this.schedule();
    void this.fetchRest();
  }

  private async showPoster(): Promise<void> {
    const sheet = await createImageBitmap(await this.human.load(this.pack.poster, this.abort.signal));
    if (this.poster && !this.disposed) this.painter?.upload(this.poster.texture, sheet);
    this.portrait = thumb(sheet);
    sheet.close();
    this.dirty = true;
  }

  private async loadMouths(): Promise<void> {
    const m = this.pack.mouth;
    if (!m) return;
    // Se guarda comprimida; si se pierde el contexto se vuelve a abrir.
    const sheet = await createImageBitmap(await this.human.load(m.file, this.abort.signal));
    if (!this.disposed && !this.lost) this.painter?.setMouths(sheet, m);
    sheet.close();
  }

  private async fetchClip(c: ClipId): Promise<void> {
    const blob = await this.human.load(this.pack.clips[c]!.file, this.abort.signal);
    this.abort.signal.throwIfAborted();
    this.urls.set(c, URL.createObjectURL(blob));
  }

  /** Las demás, de una en una para no quitarle red a la voz. Lo que falle se intenta más tarde. */
  private async fetchRest(): Promise<void> {
    for (const wait of [0, 60_000, 600_000]) {
      const missing = (Object.keys(this.pack.clips) as ClipId[]).filter((c) => !this.urls.has(c));
      if (missing.length) await new Promise((r) => setTimeout(r, wait));
      for (const c of missing) {
        if (this.disposed) return;
        await this.fetchClip(c).catch((e: unknown) => this.disposed || console.warn(`[humano] falta la toma «${c}»`, e));
      }
    }
    if (!this.disposed) this.human.loaded?.();
  }

  /** Deja las primeras tomas con su primer cuadro ya decodificado. */
  private async warmUp(): Promise<void> {
    FIRST.filter((c) => this.urls.has(c)).forEach((c, i) => this.cue(this.reels[i]!, c));
    const end = performance.now() + 8000;
    while (this.reels.some((r) => r.clip && !r.ready)) {
      this.abort.signal.throwIfAborted();
      if (performance.now() > end) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    if (!this.reels[0]!.ready) throw new Error('No se pudo abrir la toma en reposo.');
    this.coming = { reel: this.reels[0]!, fade: 0.3 };
  }

  // -------------------------------------------------------------- control

  get speaking(): boolean {
    return this.speech !== null && !this.speech.ended;
  }

  speak(input: SpeakInput): Promise<void> {
    this.stopSpeaking();
    if (this.disposed) return Promise.resolve();
    const speech = (this.speech = new Speech(input));
    speech.timeline = sooner(speech.timeline, LEAD);
    return speech.done;
  }

  stopSpeaking(): void {
    this.speech?.stop();
  }

  setListening(on: boolean): void {
    this.moment.listening = on;
  }

  /** La toma de escucha ya asiente sola: el volumen no le cambia nada. */
  setListeningLevel(): void {}

  setMood(mood: AvatarMood): void {
    this.moment.mood = mood;
  }

  gesture(name: AvatarGesture): void {
    this.director.gesture(name);
  }

  lookAt(target: { x: number; y: number } | null): void {
    this.target = target && Number.isFinite(target.x) && Number.isFinite(target.y) ? { x: clamp(target.x, -1, 1), y: clamp(target.y, -1, 1) } : null;
  }

  setHour(hour: number): void {
    if (Number.isFinite(hour)) this.hour = lightAt(hour);
  }

  setFraming(framing: 'close' | 'medium'): void {
    this.framing = framing;
    if (!this.last || this.calm) this.snapView();
  }

  setActive(on: boolean): void {
    this.active = on;
    this.schedule();
  }

  resize(): void {
    const { el, painter } = this;
    if (!el || !painter || !el.clientWidth || !el.clientHeight) return;
    const scale = Math.min(window.devicePixelRatio || 1, MAX_HEIGHT / el.clientHeight);
    const w = Math.max(1, Math.round(el.clientWidth * scale));
    const h = Math.max(1, Math.round(el.clientHeight * scale));
    const { canvas } = painter;
    if (canvas.width === w && canvas.height === h && this.tall.value) return;
    canvas.width = w;
    canvas.height = h;
    this.snapView();
    // Cambiar el tamaño borra el lienzo: se redibuja ya para que no parpadee.
    this.draw();
  }

  private get aspect(): number {
    const c = this.painter?.canvas;
    return c ? c.width / c.height : 9 / 16;
  }

  private snapView(): void {
    this.tall.snap(heightFor(this.pack, this.aspect, this.framing));
    this.eyes.snap(EYES[this.framing]);
    this.dirty = true;
  }

  // -------------------------------------------------------------- bucle

  private readonly onLost = (e: Event) => {
    // Sin esto el navegador no devuelve el contexto.
    e.preventDefault();
    this.lost = true;
    this.schedule();
  };

  private readonly onRestored = () => {
    const { painter, poster } = this;
    if (!painter || !poster) return;
    this.lost = false;
    painter.prepare();
    poster.texture = painter.texture();
    for (const r of this.reels) {
      r.plate.texture = painter.texture();
      r.take(r.plate.time);
    }
    // El retrato no se vuelve a ver, salvo que todavía no haya nada más.
    const again = (e: unknown) => this.disposed || console.warn('[humano] no se pudo recuperar la imagen', e);
    if (!this.now) void this.showPoster().catch(again);
    void this.loadMouths().catch(again);
    this.dirty = true;
    this.schedule();
  };

  private readonly schedule = () => {
    const run = this.active && !this.lost && !this.disposed && !document.hidden && this.reels.length > 0;
    if (run && !this.raf) {
      this.last = 0;
      this.roll();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      for (const r of this.reels) r.video.pause();
    }
  };

  private readonly frame = (t: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // Tras una pausa larga se sigue desde donde estaba, sin dar un brinco.
    const dt = this.last ? Math.min(t - this.last, 100) / 1000 : 1 / 60;
    this.last = t;
    this.step(dt);
    if (this.dirty) this.draw();
  };

  /** Echa a andar lo que se está viendo. */
  private roll(): void {
    for (const r of this.reels) {
      if (r !== this.now && r.plate !== this.before) continue;
      r.play().catch((e: unknown) => {
        if (!(e instanceof DOMException) || e.name !== 'NotAllowedError' || this.refused) return;
        // El navegador pide un toque: mientras tanto queda quieta, pero habla y mueve la boca.
        this.refused = true;
        addEventListener('pointerdown', this.onTouch, { once: true });
      });
    }
  }
  private readonly onTouch = () => {
    this.refused = false;
    if (this.raf) this.roll();
  };

  /** Se mide una sola vez por toma, en su primer cuadro. */
  private readonly tone = (r: Reel): readonly number[] => {
    const known = this.tones.get(r.clip!);
    if (known || !this.portrait) return known ?? PLAIN;
    const gain = gainOf(thumb(r.video), this.portrait);
    this.tones.set(r.clip!, gain);
    return gain;
  };

  private readonly onFail = (r: Reel) => {
    const clip = r.clip;
    console.warn(`[humano] falló la toma «${clip}»`, r.video.error?.message ?? '');
    r.empty();
    r.idle = Infinity;
    if (!clip) return;
    const n = (this.failures.get(clip) ?? 0) + 1;
    this.failures.set(clip, n);
    // El reposo no se descarta nunca: sin él no hay a dónde volver.
    if (n < 3 || clip === 'reposo') return;
    const url = this.urls.get(clip);
    if (url) URL.revokeObjectURL(url);
    this.urls.delete(clip);
    this.human.failed?.();
  };

  private step(dt: number): void {
    this.talk(dt);
    this.play(dt);

    const goal = heightFor(this.pack, this.aspect, this.framing);
    const calm = this.calm;
    const lean = !calm && this.target ? this.target : { x: 0, y: 0 };
    const was = this.tall.value + this.eyes.value * 1000 + this.leanX.value + this.leanY.value;
    this.tall.update(goal, dt);
    this.eyes.update(EYES[this.framing], dt);
    // Un gesto mínimo hacia donde está la persona. Más que esto y se le estira el cuello.
    this.leanX.update(lean.x * this.pack.width * 0.006, dt);
    this.leanY.update(-lean.y * this.pack.width * 0.003, dt);
    if (Math.abs(this.tall.value + this.eyes.value * 1000 + this.leanX.value + this.leanY.value - was) > 0.01) this.dirty = true;

    const { hour } = this;
    if (!this.light) this.light = [...hour];
    const k = approach(dt, 0.9);
    for (let i = 0; i < hour.length; i++) {
      const d = hour[i]! - this.light[i]!;
      if (Math.abs(d) < 0.0015) continue;
      this.light[i] = this.light[i]! + d * k;
      this.dirty = true;
    }
  }

  private talk(dt: number): void {
    const { speech, lips } = this;
    let visemes: Float32Array | null = null;
    if (speech) {
      speech.tick();
      speech.sample(this.heard);
      if (speech.ended) this.speech = null;
      else visemes = this.heard.visemes;
    }
    this.moment.speaking = visemes !== null;
    if (!lips) return;
    const seen = lips.alpha > 0;
    lips.update(dt, visemes, this.heard.level);
    if (seen || lips.alpha > 0) this.dirty = true;
  }

  private play(dt: number): void {
    if (this.before) {
      this.join = Math.min(1, this.join + dt / this.fade);
      this.dirty = true;
      if (this.join === 1) {
        this.reels.find((r) => r.plate === this.before)?.video.pause();
        this.before = null;
        this.prepareIn = 0;
      }
    }
    const { now } = this;
    if (now && !this.refused) now.idle += dt;
    if (!this.before && !this.coming) {
      if (now && now.idle > STUCK) this.coming = this.ready('reposo', 0.24);
      else if (now) {
        const cut = this.director.next({ clip: now.clip ?? 'reposo', left: now.left }, this.moment, dt);
        if (cut) this.coming = this.ready(cut.clip, cut.fade);
      }
    }
    if (this.coming?.reel.ready) {
      const { reel, fade } = this.coming;
      this.coming = null;
      this.before = now?.plate ?? this.poster;
      this.now = reel;
      this.join = 0;
      this.fade = fade;
      this.dirty = true;
      this.roll();
    } else if (this.coming && (!this.coming.reel.clip || (this.coming.reel.idle += dt) > STUCK)) this.coming = null;

    this.prepareIn -= dt;
    if (this.prepareIn > 0 || this.before) return;
    this.prepareIn = 0.2;
    const likely = this.director.likely(this.moment);
    for (const c of likely) {
      const free = this.standby(c) ? null : this.free(c, likely);
      if (free) this.cue(free, c);
    }
  }

  private standby(c: ClipId): Reel | undefined {
    return this.reels.find((r) => r !== this.now && r.plate !== this.before && r.clip === c && (r.ready ? r.plate.time < 0.05 : true));
  }

  /** Uno que nadie esté usando: el que ya tiene esa toma y solo hay que regresarla, o el que no tiene nada que haga falta. */
  private free(c: ClipId, keep: readonly ClipId[]): Reel | undefined {
    const idle = this.reels.filter((r) => r !== this.now && r.plate !== this.before && r !== this.coming?.reel);
    return idle.find((r) => r.clip === c) ?? idle.find((r) => !r.clip || !keep.includes(r.clip));
  }

  private ready(clip: ClipId, fade: number): { reel: Reel; fade: number } | null {
    const waiting = this.standby(clip);
    const reel = waiting ?? this.free(clip, []);
    if (!reel) return null;
    if (!waiting) this.cue(reel, clip);
    return { reel, fade };
  }

  private cue(r: Reel, c: ClipId): void {
    r.load(c, this.urls.get(c)!, this.pack.clips[c]!);
  }

  private readonly picture = { mouth: {} } as Picture;

  private draw(): void {
    const { painter, poster, light, lips } = this;
    const now = this.now?.plate ?? poster;
    if (!painter || !now || this.lost) return;
    this.dirty = false;
    const p = this.picture;
    const tint = light ?? this.hour;
    p.now = now;
    p.before = this.before;
    p.join = smooth(0, 1, this.join);
    // A media toma las dos poses son distintas y juntas se ven dobles: la cabeza se acomoda en toda
    // la unión, pero la imagen cambia rápido, a la mitad.
    p.blend = this.fade === JOIN.middle ? smooth(0.3, 0.7, this.join) : p.join;
    p.mouth = lips;
    p.view = viewFor(this.pack, this.aspect, this.tall.value, this.eyes.value);
    p.lean = [this.leanX.value, this.leanY.value];
    p.near = tint.slice(0, 3);
    p.far = tint.slice(3);
    painter.draw(p);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort(new Error('El avatar se cerró antes de terminar de cargar.'));
    this.speech?.stop();
    this.speech = null;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    document.removeEventListener('visibilitychange', this.schedule);
    removeEventListener('pointerdown', this.onTouch);
    for (const r of this.reels) r.empty();
    this.reels = [];
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    const { painter } = this;
    this.painter = this.poster = this.now = this.before = this.coming = this.el = null;
    if (!painter) return;
    painter.canvas.removeEventListener('webglcontextlost', this.onLost);
    painter.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    painter.dispose();
    painter.canvas.remove();
  }
}
