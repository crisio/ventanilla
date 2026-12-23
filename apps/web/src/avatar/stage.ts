/**
 * El escenario de Lucía: junta luz, cuerpo, cara y voz, y decide cuándo dibujar.
 */
import { AgXToneMapping, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { Body } from './body.ts';
import { Face } from './face.ts';
import { Lighting } from './light.ts';
import { createSharedUniforms } from './materials.ts';
import { approach, between, clamp, smooth, Spring } from './motion.ts';
import { Resolution } from './resolution.ts';
import { loadRig, MorphWeights, type Rig } from './rig.ts';
import { type MouthFrame, Speech } from './speech.ts';
import type { AvatarGesture, AvatarMood, AvatarStage, SpeakInput } from './types.ts';
import { VISEME_COUNT } from './visemes-es.ts';

/** Encuadres: alto visible en metros y altura de los ojos desde el borde superior (0–1). */
const FRAMINGS = {
  medium: { height: 0.95, eyes: 0.385 },
  close: { height: 0.46, eyes: 0.4 },
} as const;
/** Distancia de cámara: la de dos personas a los lados de una ventanilla. */
const CAMERA_DISTANCE = 1.45;
/** Ancho mínimo visible en metros; en columnas angostas se abre el encuadre. */
const MIN_WIDTH = { medium: 0.5, close: 0.25 } as const;

const MAX_PIXEL_RATIO = 2;
const MIN_PIXEL_RATIO = 0.6;

export interface StageOptions {
  assetBase?: string;
}

export class LuciaStage implements AvatarStage {
  private readonly base: string;
  private readonly abort = new AbortController();
  private el: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: WebGLRenderer | null = null;
  private lighting: Lighting | null = null;
  private rig: Rig | null = null;
  private body: Body | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(25, 9 / 16, 0.2, 12);
  private readonly shared = createSharedUniforms();
  private readonly weights = new MorphWeights();
  private readonly face = new Face();
  private readonly mouth: MouthFrame = { visemes: new Float32Array(VISEME_COUNT), level: 0, activity: 0 };

  private speech: Speech | null = null;
  private accentAt = 0;
  private talking = 0;
  private listening = false;
  private listenWeight = 0;
  private listenLevel = 0;
  private heardFor = 0;
  private quietFor = 0;
  private nodWait = 3;
  private target: { x: number; y: number; distance?: number } | null = null;
  private hour = 10;
  private framing: keyof typeof FRAMINGS = 'medium';
  private readonly viewHeight = new Spring(FRAMINGS.medium.height, 5);
  private readonly viewEyes = new Spring(FRAMINGS.medium.eyes, 5);
  private readonly cameraPoint = new Vector3();

  onLive?: (live: boolean) => void;
  private active = true;
  private lost = false;
  private disposed = false;
  private raf = 0;
  private last = 0;
  private readonly resolution = new Resolution();
  private width = 0;
  private height = 0;
  private readonly calmQuery =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor(opts: StageOptions = {}) {
    const base = opts.assetBase ?? `${import.meta.env.BASE_URL}avatar/`;
    this.base = base.endsWith('/') ? base : `${base}/`;
  }

  async mount(el: HTMLElement, onProgress?: (ratio: number) => void): Promise<void> {
    if (this.disposed) throw new Error('Este avatar ya se cerró; hay que crear otro.');
    if (this.renderer) throw new Error('Este avatar ya está montado.');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    canvas.setAttribute('aria-hidden', 'true');
    const context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    if (!context) throw new Error('Este equipo no tiene WebGL 2: se muestra el retrato fijo.');

    const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    this.el = el;
    this.canvas = canvas;
    this.renderer = renderer;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = AgXToneMapping;
    renderer.setClearColor(0x000000, 0);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    try {
      this.lighting = new Lighting(renderer, this.scene, this.shared);
      this.lighting.setHour(this.hour, true);
      const rig = await loadRig(
        `${this.base}lucia.glb`,
        this.shared,
        Math.min(8, renderer.capabilities.getMaxAnisotropy()),
        (r) => onProgress?.(r),
        this.abort.signal,
      );
      this.rig = rig;
      this.scene.add(rig.root);
      this.body = new Body(rig, this.shared.uEyeRot.value);
      this.body.listenForSaccades((deg) => this.face.onSaccade(deg));
      el.append(canvas);
      this.resize();
      // Se compila y se dibuja una vez antes de mostrarla, para que no arranque a tirones.
      this.step(1 / 60);
      await renderer.compileAsync(this.scene, this.camera);
      this.abort.signal.throwIfAborted();
      this.step(1 / 60);
    } catch (e) {
      this.dispose();
      throw e;
    }
    document.addEventListener('visibilitychange', this.schedule);
    this.schedule();
  }

  // -------------------------------------------------------------- control

  get speaking(): boolean {
    return this.speech !== null && !this.speech.ended;
  }

  speak(input: SpeakInput): Promise<void> {
    this.stopSpeaking();
    if (this.disposed) return Promise.resolve();
    const speech = new Speech(input);
    this.speech = speech;
    this.accentAt = 0;
    this.body?.inhale();
    return speech.done;
  }

  stopSpeaking(): void {
    this.speech?.stop();
  }

  setListening(on: boolean): void {
    if (on === this.listening) return;
    this.listening = on;
    this.heardFor = this.quietFor = 0;
    this.nodWait = between(2, 3.5);
    if (!on) this.listenLevel = 0;
  }

  setListeningLevel(level: number): void {
    this.listenLevel = Number.isFinite(level) ? clamp(level, 0, 1) : 0;
  }

  setMood(mood: AvatarMood): void {
    this.face.setMood(mood);
  }

  gesture(name: AvatarGesture): void {
    this.body?.gesture(name);
  }

  lookAt(target: { x: number; y: number; distance?: number } | null): void {
    this.target = target && Number.isFinite(target.x) && Number.isFinite(target.y) ? { ...target } : null;
  }

  setHour(hour: number): void {
    if (!Number.isFinite(hour)) return;
    this.hour = hour;
    this.lighting?.setHour(hour);
  }

  setFraming(framing: 'close' | 'medium'): void {
    this.framing = framing;
    if (!this.last) {
      this.viewHeight.snap(FRAMINGS[framing].height);
      this.viewEyes.snap(FRAMINGS[framing].eyes);
    }
  }

  setActive(on: boolean): void {
    this.active = on;
    this.schedule();
  }

  resize(): void {
    const { el, renderer } = this;
    if (!el || !renderer) return;
    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    const ratio = Math.max(MIN_PIXEL_RATIO, Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO) * this.resolution.scale);
    if (w === this.width && h === this.height && Math.abs(ratio - renderer.getPixelRatio()) < 1e-3) return;
    this.width = w;
    this.height = h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    // Cambiar el tamaño borra el lienzo: se redibuja ya para que no parpadee.
    if (this.rig) this.step(0);
  }

  // -------------------------------------------------------------- bucle

  private readonly onLost = (e: Event) => {
    // Sin esto el navegador no devuelve el contexto.
    e.preventDefault();
    this.lost = true;
    this.schedule();
    this.onLive?.(false);
  };

  private readonly onRestored = () => {
    this.lost = false;
    this.lighting?.buildEnvironment();
    this.schedule();
    this.onLive?.(true);
  };

  private readonly schedule = () => {
    const run = this.active && !this.lost && !this.disposed && !document.hidden && this.rig !== null;
    if (run && !this.raf) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  };

  private readonly frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const ms = this.last ? now - this.last : 16.7;
    this.last = now;
    if (this.resolution.frame(ms)) this.resize();
    // Tras una pausa larga se sigue desde donde estaba, sin dar un brinco.
    this.step(Math.min(ms, 60) / 1000);
  };

  /** Avanza `dt` segundos y dibuja. */
  step(dt: number): void {
    const { renderer, rig, body, lighting } = this;
    if (!renderer || !rig || !body || !lighting || this.lost) return;
    const calm = this.calmQuery?.matches ?? false;

    const speech = this.speech;
    let mouth: MouthFrame | null = null;
    if (speech) {
      speech.tick();
      speech.sample(this.mouth);
      if (speech.ended) this.speech = null;
      else {
        mouth = this.mouth;
        // El gesto se adelanta un poco a la sílaba, como al hablar de verdad.
        for (let a = speech.accents[this.accentAt]; a && speech.time > a.time - 0.09; a = speech.accents[++this.accentAt]) {
          this.face.accent(a.strength);
          if (!calm || a.strength > 0.9) body.beat(a.strength);
        }
      }
    }
    const talk = mouth ? Math.max(0.3, mouth.activity) : 0;
    this.talking += (talk - this.talking) * approach(dt, talk > this.talking ? 0.12 : 0.3);

    this.listenWeight += ((this.listening ? 1 : 0) - this.listenWeight) * approach(dt, 0.35);
    if (this.listening && !mouth) this.listen(dt, body);

    this.placeCamera(dt, rig, body);
    body.update(dt, {
      mood: this.face.currentMood,
      talking: this.talking,
      listening: this.listening && !mouth,
      target: this.target,
      calm,
      camera: this.cameraPoint,
    });
    this.face.update(dt, mouth, this.listenWeight, body.gaze, this.weights);
    rig.applyMorphs(this.weights);
    this.shared.uLids.value.set(...this.face.lidAngles);
    lighting.update(dt);
    renderer.render(this.scene, this.camera);
  }

  /** Asiente donde lo haría una persona: cuando el otro hace una pausa. */
  private listen(dt: number, body: Body): void {
    this.nodWait -= dt;
    if (this.listenLevel > 0.12) {
      this.heardFor += dt;
      this.quietFor = 0;
    } else this.quietFor += dt;
    if (this.nodWait > 0) return;
    const pause = this.heardFor > 1.1 && this.quietFor > 0.18 && this.quietFor < 0.8;
    // Si nadie informa el volumen, asiente de vez en cuando igual.
    const long = this.nodWait < -5;
    if (!pause && !long) return;
    body.nod(between(0.5, 0.95), Math.random() < 0.4 ? 2 : 1);
    if (Math.random() < 0.35) this.face.interest();
    this.nodWait = between(2.6, 5.5);
    this.heardFor = 0;
  }

  private placeCamera(dt: number, rig: Rig, body: Body): void {
    const f = FRAMINGS[this.framing];
    const aspect = this.width / this.height;
    // En pantallas angostas manda el ancho: los hombros tienen que caber.
    const need = clamp(MIN_WIDTH[this.framing] / aspect, f.height, 1.1);
    const h = this.viewHeight.update(need, dt) * (1 + (this.framing === 'medium' ? 0.08 : 0.7) * smooth(0, 1, body.reach));
    const eyes = this.viewEyes.update(f.eyes, dt);
    const y = rig.eyeLevel.y + (eyes - 0.5) * h;
    this.camera.fov = (2 * Math.atan(h / 2 / CAMERA_DISTANCE) * 180) / Math.PI;
    this.camera.aspect = aspect;
    this.camera.position.set(0, y, CAMERA_DISTANCE);
    this.camera.updateProjectionMatrix();
    // El cliente mira a los ojos de la imagen, no al centro del vidrio: el contacto
    // visual se busca un poco más arriba que la cámara.
    this.cameraPoint.set(0, y + (rig.eyeLevel.y - y) * 0.25, CAMERA_DISTANCE);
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
    this.canvas?.removeEventListener('webglcontextlost', this.onLost);
    this.canvas?.removeEventListener('webglcontextrestored', this.onRestored);
    this.body?.dispose();
    this.rig?.dispose();
    this.lighting?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.canvas?.remove();
    this.body = null;
    this.rig = null;
    this.lighting = null;
    this.renderer = null;
    this.canvas = null;
    this.el = null;
  }
}
