/**
 * Una persona hecha de fotos, en el lugar de Lucía en 3D. Todo se calcula en vivo a partir del
 * retrato y una docena de fotos: no hay tomas que repetir ni uniones que esconder.
 */
import { type HumanPack, type PhotoId, photoOf } from '@ventanilla/core';
import { approach, clamp, Spring } from '../avatar/motion.ts';
import { type MouthFrame, Speech } from '../avatar/speech.ts';
import type { AvatarGesture, AvatarMood, AvatarStage, SpeakInput } from '../avatar/types.ts';
import { VISEME_COUNT } from '../avatar/visemes-es.ts';
import type { HumanSource } from './find.ts';
import { Life } from './life.ts';
import { buildMesh, type Mesh } from './mesh.ts';
import { Painter } from './gl.ts';
import { canvasSize, EYES, heightFor, LEAD, lightAt, sooner, viewFor } from './view.ts';

export class HumanStage implements AvatarStage {
  private readonly abort = new AbortController();
  private readonly mesh: Mesh;
  private readonly life: Life;
  private el: HTMLElement | null = null;
  private painter: Painter | null = null;
  /** Comprimidas, por si el navegador quita el contexto y hay que volver a subirlas. */
  private readonly blobs = new Map<PhotoId | 'retrato', Blob>();
  private readonly heard: MouthFrame = { visemes: new Float32Array(VISEME_COUNT), level: 0, activity: 0 };

  private speech: Speech | null = null;
  private accentAt = 0;
  private framing: keyof typeof EYES = 'medium';
  private readonly tall = new Spring(0, 5);
  private readonly eyes = new Spring(EYES.medium, 5);
  private hour = lightAt(10);
  private light: number[] | null = null;

  onLive?: (live: boolean) => void;
  private still: HTMLImageElement | null = null;
  private active = true;
  private lost = false;
  private disposed = false;
  private ready = false;
  private raf = 0;
  private last = 0;
  private readonly calmQuery = matchMedia('(prefers-reduced-motion: reduce)');

  private readonly pack: HumanPack;

  constructor(private readonly human: HumanSource) {
    const pack = (this.pack = human.pack);
    this.mesh = buildMesh(pack);
    this.life = new Life(this.mesh.looks, pack.face[2]);
  }

  async mount(el: HTMLElement, onProgress?: (ratio: number) => void): Promise<void> {
    if (this.disposed) throw new Error('Este avatar ya se cerró; hay que crear otro.');
    if (this.painter) throw new Error('Este avatar ya está montado.');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    canvas.setAttribute('aria-hidden', 'true');
    const { signal } = this.abort;
    // Fuera del `try`: que falte la tarjeta gráfica no quiere decir que sus archivos estén dañados.
    this.painter = new Painter(canvas, this.pack, this.mesh);
    try {
      this.el = el;
      canvas.addEventListener('webglcontextlost', this.onLost);
      canvas.addEventListener('webglcontextrestored', this.onRestored);
      document.addEventListener('visibilitychange', this.schedule);

      // Primero su retrato, en el mismo lugar donde va a cobrar vida.
      const files = Object.entries(this.pack.photos) as [PhotoId, { file: string }][];
      let done = 0;
      const count = () => onProgress?.(++done / (files.length + 1));
      this.blobs.set('retrato', await this.human.load(this.pack.poster, signal));
      await this.showPortrait();
      signal.throwIfAborted();
      count();
      el.append(canvas);
      this.resize();

      await Promise.all(files.map(([id, { file }]) => this.human.load(file, signal).then(
        (blob) => {
          this.blobs.set(id, blob);
          count();
        },
        (e: unknown) => {
          signal.throwIfAborted();
          if (photoOf(id).essential) throw e;
          console.warn(`[humano] se sigue sin la foto «${id}»`, e);
        },
      )));
      await this.showPhotos();
      signal.throwIfAborted();
    } catch (e) {
      if (!signal.aborted) this.human.failed?.();
      this.dispose();
      throw e;
    }
    this.human.loaded?.();
    this.ready = true;
    this.schedule();
  }

  private async showPortrait(): Promise<void> {
    const image = await createImageBitmap(this.blobs.get('retrato')!);
    if (!this.disposed && !this.lost) this.painter?.setPortrait(image);
    image.close();
  }

  /**
   * Mientras falta la tarjeta gráfica se ve su retrato, quieto y en el mismo lugar. Es una imagen y no
   * un lienzo: si la tarjeta se cae otra vez, un lienzo se queda en blanco.
   */
  private showStill(on: boolean): void {
    if (this.still) URL.revokeObjectURL(this.still.src);
    this.still?.remove();
    this.still = null;
    const portrait = this.blobs.get('retrato');
    if (!on || !portrait) return;
    const { width, height } = this.pack;
    const [x, y, w, h] = viewFor(this.pack, this.aspect, this.tall.value, this.eyes.value);
    const sides = [y / height, 1 - (x + w) / width, 1 - (y + h) / height, x / width].map((v) => `${v * 100}%`);
    const still = (this.still = new Image());
    still.alt = '';
    still.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-view-box:inset(${sides.join(' ')});opacity:1;transition:none`;
    still.src = URL.createObjectURL(portrait);
    this.el?.append(still);
  }

  private async showPhotos(): Promise<void> {
    const images = new Map<string, ImageBitmap>();
    try {
      await Promise.all([...this.blobs].map(async ([id, blob]) => id !== 'retrato' && images.set(id, await createImageBitmap(blob))));
      if (!this.disposed && !this.lost) this.painter?.setPhotos(images);
    } finally {
      for (const i of images.values()) i.close();
    }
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
    this.accentAt = 0;
    this.life.inhale();
    return speech.done;
  }

  stopSpeaking(): void {
    this.speech?.stop();
  }

  setListening(on: boolean): void {
    this.life.listening = on;
    if (!on) this.life.hearing = 0;
  }

  setListeningLevel(level: number): void {
    this.life.hearing = clamp(level || 0, 0, 1);
  }

  setMood(mood: AvatarMood): void {
    this.life.mood = mood;
  }

  gesture(name: AvatarGesture): void {
    this.life.gesture(name);
  }

  lookAt(target: { x: number; y: number } | null): void {
    this.life.target = target && Number.isFinite(target.x) && Number.isFinite(target.y) ? { x: clamp(target.x, -1, 1), y: clamp(target.y, -1, 1) } : null;
  }

  setHour(hour: number): void {
    if (Number.isFinite(hour)) this.hour = lightAt(hour);
  }

  setFraming(framing: 'close' | 'medium'): void {
    this.framing = framing;
    if (!this.last || this.calmQuery.matches) this.snapView();
  }

  setActive(on: boolean): void {
    this.active = on;
    this.schedule();
  }

  resize(): void {
    const { el, painter } = this;
    if (!el || !painter || !el.clientWidth || !el.clientHeight) return;
    const [w, h] = canvasSize(el);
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
  }

  // -------------------------------------------------------------- bucle

  private readonly onLost = (e: Event) => {
    // Sin esto el navegador no devuelve el contexto.
    e.preventDefault();
    this.lost = true;
    this.schedule();
    this.showStill(true);
    this.onLive?.(false);
  };

  private readonly onRestored = async (): Promise<void> => {
    this.lost = false;
    try {
      this.painter?.prepare();
      await Promise.all([this.showPortrait(), this.showPhotos()]);
    } catch (e) {
      // Se queda el retrato. Quien la montó pone otra al ver que esta no volvió.
      this.lost = true;
      if (!this.disposed) console.warn('[humano] no se pudo recuperar la imagen', e);
    }
    if (this.lost || this.disposed) return;
    this.showStill(false);
    this.schedule();
    this.onLive?.(true);
  };

  private readonly schedule = () => {
    const run = this.active && this.ready && !this.lost && !this.disposed && !document.hidden;
    if (run && !this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  };

  private readonly frame = (t: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // Tras una pausa larga se sigue desde donde estaba, sin dar un brinco.
    const dt = this.last ? Math.min(t - this.last, 100) / 1000 : 1 / 60;
    this.last = t;
    this.step(dt);
    this.draw();
  };

  private step(dt: number): void {
    const { life, heard } = this;
    const { speech } = this;
    let talking = false;
    if (speech) {
      speech.tick();
      speech.sample(heard);
      talking = !speech.ended;
      if (talking) for (let a = speech.accents[this.accentAt]; a && speech.time > a.time - 0.09; a = speech.accents[++this.accentAt]) life.accent(a.strength);
      else this.speech = null;
    }
    life.calm = this.calmQuery.matches;
    life.update(dt, talking ? heard : null);
    this.tall.update(heightFor(this.pack, this.aspect, this.framing), dt);
    this.eyes.update(EYES[this.framing], dt);
    this.light ??= [...this.hour];
    const k = approach(dt, 0.9);
    this.hour.forEach((to, i) => (this.light![i]! += (to - this.light![i]!) * k));
  }

  private draw(): void {
    const { painter, life } = this;
    if (!painter || this.lost) return;
    const tint = this.light ?? this.hour;
    painter.draw({
      layers: life.layers, turn: life.turn, head: life.head, chest: life.chest, gaze: life.gaze,
      view: viewFor(this.pack, this.aspect, this.tall.value, this.eyes.value),
      near: tint.slice(0, 3), far: tint.slice(3),
    });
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
    this.showStill(false);
    this.blobs.clear();
    const { painter } = this;
    this.painter = this.el = null;
    if (!painter) return;
    painter.canvas.removeEventListener('webglcontextlost', this.onLost);
    painter.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    painter.dispose();
    painter.canvas.remove();
  }
}
