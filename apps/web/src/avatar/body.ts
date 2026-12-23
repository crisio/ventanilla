/**
 * El cuerpo: mezcla de captura de movimiento, respiración, cabeza y mirada.
 *
 * Los clips ponen el peso, los hombros y las manos. Encima, la cabeza se
 * reorienta hacia el cliente y los ojos compensan lo que la cabeza se mueve,
 * que es lo que hace que la mirada se sienta sostenida y no pintada.
 */
import {
  type AnimationAction,
  AnimationMixer,
  type Bone,
  LoopOnce,
  LoopRepeat,
  type Matrix3,
  Matrix4,
  type Object3D,
  Quaternion,
  Vector3,
} from 'three';
import type { GazeAngles } from './face.ts';
import { approach, bell, between, clamp, drift, Pulses, smooth, Spring } from './motion.ts';
import type { BoneName, Rig } from './rig.ts';
import type { AvatarGesture, AvatarMood } from './types.ts';

const DEG = Math.PI / 180;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

type BaseClip = 'idle_breathe' | 'idle_shift' | 'listen' | 'talk_calm' | 'talk_open' | 'talk_sure';
type OneShot = 'wave' | 'thanks' | 'present';

/** Puntos de entrada de cada clip de charla: justo antes de que arranque un ademán (segundos). */
const TALK_STARTS: Record<'talk_calm' | 'talk_open' | 'talk_sure', readonly number[]> = {
  talk_calm: [0.2, 5.4, 11.2, 19.0],
  talk_open: [0.2, 5.6, 11.0, 21.8],
  talk_sure: [0.3, 6.6, 13.4, 19.2],
};

interface Layer {
  action: AnimationAction;
  weight: number;
  target: number;
  /** Duración aproximada del fundido, en segundos. */
  fade: number;
  /** Un resorte: si un gesto interrumpe a otro, los brazos arrancan suave y no de un tirón. */
  spring: Spring;
}

function fadeLayer(l: Layer, dt: number): void {
  l.spring.omega = 4.6 / l.fade;
  l.weight = clamp(l.spring.update(l.target, dt), 0, 1);
  if (l.target === 0 && l.weight < 0.002) {
    l.weight = 0;
    l.spring.snap(0);
  }
}

export interface BodyInput {
  mood: AvatarMood;
  /** 0–1: cuánto está hablando ahora. */
  talking: number;
  listening: boolean;
  target: { x: number; y: number; distance?: number } | null;
  calm: boolean;
  /** Punto del mundo donde está quien mira la pantalla. */
  camera: Vector3;
}

/** Postura de cabeza de cada ánimo, en grados: (giro, inclinación adelante, ladeo). */
const MOOD_HEAD: Record<AvatarMood, [number, number, number]> = {
  neutral: [0, 0, 0],
  warm: [0, 1.5, 2.4],
  attentive: [-1, 2.2, 4.2],
  thinking: [3, -2.5, 3.5],
  concerned: [0, 3.2, 3.2],
  joy: [0, -1.0, 2.0],
};

export class Body {
  private readonly mixer: AnimationMixer;
  private readonly layers = new Map<BaseClip, Layer>();
  private readonly shots = new Map<OneShot, Layer>();
  private readonly restWorld = new Map<BoneName, Quaternion>();
  private base: BaseClip = 'idle_breathe';
  private idleLeft = 14;
  private talkLeft = 0;
  private wasTalking = false;
  private t = Math.random() * 100;

  // Cabeza
  private readonly headYaw = new Spring(0, 5);
  private readonly headPitch = new Spring(0, 5);
  private readonly headRoll = new Spring(0, 3.4);
  private readonly nods = new Pulses();
  private readonly beats = new Pulses();
  private readonly breath = new Pulses();
  private breathPhase = Math.random() * 6;
  private breathRate = 1.5;

  // Mirada
  private targetYaw = 0;
  private targetPitch = 0;
  /** Ángulos desde sus ojos hasta quien mira la pantalla, con el cuerpo donde esté. */
  private toViewerYaw = 0;
  private toViewerPitch = 0;
  private presence = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private microX = 0;
  private microY = 0;
  private microLeft = 0.5;
  private awayX = 0;
  private awayY = 0;
  private awayLeft = 0;
  private awayWait = 5;
  /** Mirada resultante, respecto a la cabeza. */
  readonly gaze: GazeAngles = { yaw: 0, pitch: 0 };
  private onSaccade: (degrees: number) => void = () => undefined;
  /** 0–1: cuánto hay que abrir el encuadre para que quepa el ademán. */
  reach = 0;

  // Temporales para no crear basura en cada cuadro.
  private readonly q1 = new Quaternion();
  private readonly q2 = new Quaternion();
  private readonly q3 = new Quaternion();
  private readonly m = new Matrix4();
  private readonly v = new Vector3();

  constructor(
    private readonly rig: Rig,
    private readonly eyeRot: [Matrix3, Matrix3],
  ) {
    this.mixer = new AnimationMixer(rig.root);
    rig.root.updateMatrixWorld(true);
    for (const n of ['Spine1', 'Spine2', 'Neck', 'Head', 'LEye', 'REye', 'L Clavicle', 'R Clavicle'] as const) {
      this.restWorld.set(n, rig.bone(n).getWorldQuaternion(new Quaternion()));
    }
    for (const name of ['idle_breathe', 'idle_shift', 'listen', 'talk_calm', 'talk_open', 'talk_sure'] as const) {
      const action = this.action(name);
      action.setLoop(LoopRepeat, Infinity);
      const on = name === this.base ? 1 : 0;
      this.layers.set(name, { action, weight: on, target: on, fade: 0.8, spring: new Spring(on) });
      if (on) action.play();
      action.setEffectiveWeight(on);
    }
    for (const name of ['wave', 'thanks', 'present'] as const) {
      const action = this.action(name);
      action.setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      this.shots.set(name, { action, weight: 0, target: 0, fade: 0.4, spring: new Spring(0) });
    }
  }

  private action(name: string): AnimationAction {
    const clip = this.rig.clips.get(name);
    if (!clip) throw new Error(`Falta el clip ${name} en el avatar`);
    return this.mixer.clipAction(clip);
  }

  listenForSaccades(fn: (degrees: number) => void): void {
    this.onSaccade = fn;
  }

  private switchTo(name: BaseClip, fade: number, at?: number): void {
    const next = this.layers.get(name);
    if (!next) return;
    if (this.base !== name || at !== undefined) {
      if (next.weight < 0.02) {
        next.action.reset();
        next.action.time = at ?? 0;
      }
      next.action.play();
    }
    this.base = name;
    for (const [n, l] of this.layers) {
      l.target = n === name ? 1 : 0;
      l.fade = fade;
    }
  }

  gesture(name: AvatarGesture): void {
    if (name === 'nod') {
      this.nod(1, 2);
      return;
    }
    const own = this.shots.get(name);
    // Si ya está en ese mismo gesto, repetirlo desde cero daría un salto.
    if (!own || (own.target === 1 && own.weight > 0.05)) return;
    let busy = false;
    for (const l of this.shots.values()) {
      if (l === own) continue;
      busy ||= l.weight > 0.1;
      l.target = 0;
      l.fade = 0.7;
    }
    own.action.reset().play();
    own.target = 1;
    own.fade = busy ? 0.7 : 0.35;
    if (name === 'wave') this.beats.add(1.5, bell(0.5, 1.0, -1.6), 0.4);
  }

  /** Asentir: baja rápido, sube más lento; el segundo es más chico. */
  nod(strength: number, times = 1): void {
    let delay = 0;
    for (let i = 0; i < times; i++) {
      const s = strength * (i === 0 ? 1 : 0.6);
      const up = between(0.17, 0.21);
      const down = between(0.34, 0.44);
      this.nods.add(up + down, bell(up, down, 7.5 * s), delay);
      delay += up + down * 0.82;
    }
  }

  /** Golpe de cabeza en la sílaba fuerte. */
  beat(strength: number): void {
    this.beats.add(0.55, bell(0.13, 0.42, 2.1 * strength * between(0.7, 1.1)));
  }

  /** Inspiración visible, por ejemplo antes de hablar. */
  inhale(): void {
    this.breath.add(1.5, bell(0.45, 1.05, 1));
  }

  update(dt: number, input: BodyInput): void {
    this.t += dt;
    this.chooseClip(dt, input);
    this.mixClips(dt, input.calm);
    this.breathe(dt, input);
    this.aimHead(dt, input);
    this.aimEyes(dt);
  }

  private chooseClip(dt: number, input: BodyInput): void {
    const talking = input.talking > 0.05;
    if (talking) {
      this.talkLeft -= dt;
      if (!this.wasTalking || this.talkLeft <= 0) {
        // Frases cortas: ademanes sobrios. Si sigue hablando, va cambiando.
        const pool = input.calm || !this.wasTalking ? (['talk_calm', 'talk_open'] as const) : (['talk_open', 'talk_sure', 'talk_calm'] as const);
        const options = pool.filter((n) => n !== this.base);
        const name = options[Math.floor(Math.random() * options.length)] ?? 'talk_calm';
        const starts = TALK_STARTS[name];
        this.switchTo(name, 0.95, starts[Math.floor(Math.random() * starts.length)] ?? 0);
        this.talkLeft = between(6.5, 10);
      }
    } else if (input.listening) {
      if (this.base !== 'listen') this.switchTo('listen', 1.2);
    } else {
      if (this.base !== 'idle_breathe' && this.base !== 'idle_shift') {
        this.switchTo('idle_breathe', 1.1);
        this.idleLeft = between(9, 16);
      }
      this.idleLeft -= dt;
      if (this.idleLeft <= 0) {
        const shift = this.base === 'idle_breathe' && !input.calm;
        this.switchTo(shift ? 'idle_shift' : 'idle_breathe', 1.8);
        this.idleLeft = shift ? 11 : between(12, 22);
      }
    }
    this.wasTalking = talking;
  }

  private mixClips(dt: number, calm: boolean): void {
    let shot = 0;
    let reach = 0;
    for (const [name, l] of this.shots) {
      // Se funde con la base antes de acabar para no quedarse congelada.
      if (l.target === 1 && l.action.time > l.action.getClip().duration - 0.45) {
        l.target = 0;
        l.fade = 0.55;
      }
      fadeLayer(l, dt);
      if (l.weight === 0 && l.target === 0 && l.action.enabled) l.action.stop();
      shot += l.weight;
      if (name !== 'thanks') reach = Math.max(reach, l.weight);
    }
    this.reach += (reach - this.reach) * approach(dt, 0.3);
    let sum = 0;
    for (const l of this.layers.values()) {
      fadeLayer(l, dt);
      if (l.weight === 0 && l.target === 0 && l.action.isRunning()) l.action.stop();
      sum += l.weight;
    }
    const amount = calm ? 0.6 : 1;
    const shotTotal = Math.min(1, shot) * amount;
    for (const l of this.layers.values()) l.action.setEffectiveWeight((l.weight / Math.max(1e-6, sum)) * (1 - shotTotal));
    for (const l of this.shots.values()) l.action.setEffectiveWeight((l.weight / Math.max(1, shot)) * amount);
    if (calm) {
      // Movimiento reducido: los ademanes de charla se diluyen en la respiración.
      const idle = this.layers.get('idle_breathe');
      if (idle && !idle.action.isRunning()) idle.action.play();
      let spare = 0;
      for (const [n, l] of this.layers) {
        if (!n.startsWith('talk')) continue;
        const w = l.action.getEffectiveWeight();
        l.action.setEffectiveWeight(w * 0.35);
        spare += w * 0.65;
      }
      idle?.action.setEffectiveWeight((idle.action.getEffectiveWeight() || 0) + spare);
    }
    this.mixer.update(dt);
  }

  /** Gira un hueso alrededor de un eje de la sala (no de sus ejes propios). */
  private turn(bone: Bone, axis: Vector3, angle: number): void {
    if (Math.abs(angle) < 1e-6) return;
    this.turnBy(bone, this.q1.setFromAxisAngle(axis, angle));
  }

  private turnBy(bone: Object3D, world: Quaternion): void {
    const parent = bone.parent;
    if (!parent) return;
    parent.getWorldQuaternion(this.q2);
    // local' = P⁻¹ · D · P · local
    this.q3.copy(this.q2).invert().multiply(world).multiply(this.q2);
    bone.quaternion.premultiply(this.q3);
  }

  private breathe(dt: number, input: BodyInput): void {
    // Ritmo de 12–16 por minuto que no se repite igual.
    const rate = 1.42 + 0.16 * drift(this.t * 0.35, 3) + 0.15 * input.talking;
    this.breathRate += (rate - this.breathRate) * approach(dt, 1);
    this.breathPhase += dt * this.breathRate;
    const c = Math.sin(this.breathPhase);
    // Inspira más rápido de lo que suelta.
    const breath = 0.5 + 0.5 * Math.sin(this.breathPhase + 0.35 * c) + 0.9 * this.breath.update(dt);
    this.turn(this.rig.bone('Spine1'), X, -0.55 * DEG * breath);
    this.turn(this.rig.bone('Spine2'), X, -0.65 * DEG * breath);
    this.turn(this.rig.bone('L Clavicle'), Z, 1.0 * DEG * breath);
    this.turn(this.rig.bone('R Clavicle'), Z, -1.0 * DEG * breath);
    this.turn(this.rig.bone('Neck'), X, 0.9 * DEG * breath);
  }

  private readTarget(dt: number, input: BodyInput): void {
    const t = input.target;
    this.presence += ((t ? 1 : 0) - this.presence) * approach(dt, 0.5);
    if (!t) {
      // Sin nadie: la última dirección se olvida de a poco.
      this.targetYaw *= Math.exp(-dt / 1.2);
      this.targetPitch *= Math.exp(-dt / 1.2);
      return;
    }
    const near = clamp(1.25 / Math.max(0.5, t.distance ?? 1.1), 0.6, 1.4);
    const yaw = clamp(t.x, -1.2, 1.2) * 15 * DEG * near;
    const pitch = clamp(t.y, -1.2, 1.2) * 8 * DEG * near;
    // La cámara tiembla: por debajo de medio grado no se persigue.
    const err = Math.hypot(yaw - this.targetYaw, pitch - this.targetPitch);
    const k = approach(dt, 0.11) * smooth(0.25 * DEG, 1.4 * DEG, err);
    this.targetYaw += (yaw - this.targetYaw) * k;
    this.targetPitch += (pitch - this.targetPitch) * k;
  }

  private look(dx: number, dy: number): void {
    const jump = Math.hypot(dx - this.awayX, dy - this.awayY) / DEG;
    this.awayX = dx;
    this.awayY = dy;
    this.onSaccade(jump);
  }

  private wander(dt: number, input: BodyInput): void {
    // Micro-movimientos: el ojo nunca está quieto; salta entre los ojos y la boca del otro.
    this.microLeft -= dt;
    if (this.microLeft <= 0) {
      this.microLeft = between(0.35, 1.5);
      const spot = Math.random();
      this.microX = (spot < 0.42 ? -0.9 : spot < 0.84 ? 0.9 : 0) * DEG + between(-0.25, 0.25) * DEG;
      this.microY = (spot < 0.84 ? 0.15 : -1.3) * DEG + between(-0.2, 0.2) * DEG;
    }
    // Apartar la mirada a ratos: al pensar, a veces al empezar una idea, casi nunca al escuchar.
    if (this.awayLeft > 0) {
      this.awayLeft -= dt;
      if (this.awayLeft <= 0) {
        this.look(0, 0);
        this.awayWait = input.mood === 'thinking' ? between(0.7, 1.6) : this.presence > 0.5 ? between(5, 11) : between(1.4, 4);
      }
      return;
    }
    this.awayWait -= dt;
    if (this.awayWait > 0) return;
    if (input.mood === 'thinking') {
      const side = Math.random() < 0.75 ? 1 : -1;
      this.look(side * between(9, 14) * DEG, between(5, 9) * DEG);
      this.awayLeft = between(0.9, 1.9);
    } else if (this.presence < 0.5 && !input.listening && input.talking < 0.05) {
      // Nadie enfrente: mira la sala con calma.
      this.look(between(-13, 13) * DEG, between(-5, 3) * DEG);
      this.awayLeft = between(1.6, 4);
    } else if (input.listening) {
      this.awayWait = between(5, 9);
      if (Math.random() < 0.25) {
        this.look(between(-5, 5) * DEG, between(-5, -2) * DEG);
        this.awayLeft = between(0.3, 0.6);
      }
    } else {
      this.look((Math.random() < 0.5 ? -1 : 1) * between(5, 9) * DEG, between(-5, 3) * DEG);
      this.awayLeft = between(0.35, 0.8);
    }
  }

  private aimHead(dt: number, input: BodyInput): void {
    this.readTarget(dt, input);
    this.wander(dt, input);
    const neck = this.rig.bone('Neck');
    const head = this.rig.bone('Head');
    head.updateWorldMatrix(true, false);
    const rest = this.restWorld.get('Head') as Quaternion;
    // Hacia dónde apunta la cabeza según el clip.
    head.getWorldQuaternion(this.q1).multiply(this.q2.copy(rest).invert());
    const f = this.v.set(0, 0, 1).applyQuaternion(this.q1);
    const clipYaw = Math.atan2(f.x, f.z);
    const clipPitch = Math.asin(clamp(f.y, -1, 1));
    const up = this.v.set(0, 1, 0).applyQuaternion(this.q1);
    const clipRoll = Math.atan2(-up.x, up.y);

    const at = this.v.setFromMatrixPosition(this.rig.bone('LEye').matrixWorld);
    this.toViewerYaw = Math.atan2(input.camera.x - at.x + 0.03, input.camera.z - at.z);
    this.toViewerPitch = Math.atan2(input.camera.y - at.y, input.camera.z - at.z);

    const calm = input.calm ? 0.5 : 1;
    const mood = MOOD_HEAD[input.mood];
    const listenTilt = input.listening ? 2.6 : 0;
    // La cabeza acompaña a los ojos, pero menos y más tarde.
    const wantYaw = this.toViewerYaw * 0.8 + this.targetYaw * 0.62 + this.awayX * 0.34 + mood[0] * DEG + (input.listening ? -1 : 0) * DEG;
    const wantPitch = this.toViewerPitch * 0.7 + this.targetPitch * 0.55 + this.awayY * 0.3 - (mood[1] + (input.listening ? 1.4 : 0)) * DEG;
    const wantRoll = (mood[2] + listenTilt) * DEG;
    this.headYaw.update(wantYaw, dt);
    this.headPitch.update(wantPitch, dt);
    this.headRoll.update(wantRoll, dt);

    // Vaivén pequeño y continuo, algo mayor al hablar.
    const sway = (0.55 + 0.9 * input.talking) * calm;
    const swYaw = drift(this.t * 1.1, 1.7) * 1.5 * sway * DEG;
    const swPitch = drift(this.t * 1.35, 5.1) * 0.95 * sway * DEG;
    const swRoll = drift(this.t * 0.9, 8.4) * 1.3 * sway * DEG;
    const nod = (this.nods.update(dt) + this.beats.update(dt)) * DEG * (input.calm ? 0.75 : 1);

    // Del clip queda una parte: lo justo para que la cabeza siga viva con el cuerpo.
    const yaw = this.headYaw.value + swYaw + clipYaw * 0.2 - clipYaw;
    const pitch = this.headPitch.value + swPitch - nod + (clipPitch + 12 * DEG) * 0.25 - clipPitch;
    const roll = this.headRoll.value + swRoll + clipRoll * 0.4 - clipRoll;
    for (const [bone, share] of [[neck, 0.42], [head, 0.58]] as const) {
      this.q1.setFromAxisAngle(Y, yaw * share);
      this.q1.multiply(this.q2.setFromAxisAngle(X, -pitch * share));
      this.q1.multiply(this.q2.setFromAxisAngle(Z, roll * share));
      this.turnBy(bone, this.q1.clone());
      bone.updateMatrixWorld(true);
    }
  }

  private aimEyes(dt: number): void {
    // Salto rápido y luego quieto: los ojos llegan en unos 50 ms.
    const k = approach(dt, 0.02);
    this.eyeYaw += (this.toViewerYaw + this.targetYaw + this.awayX + this.microX - this.eyeYaw) * k;
    this.eyePitch += (this.toViewerPitch + this.targetPitch + this.awayY + this.microY - this.eyePitch) * k;

    const head = this.rig.bone('Head');
    const headRest = this.restWorld.get('Head') as Quaternion;
    // Giro de la cabeza respecto a su reposo; los ojos lo deshacen (reflejo vestíbulo-ocular).
    head.getWorldQuaternion(this.q1).multiply(this.q2.copy(headRest).invert());
    const dir = this.v
      .set(Math.sin(this.eyeYaw) * Math.cos(this.eyePitch), Math.sin(this.eyePitch), Math.cos(this.eyeYaw) * Math.cos(this.eyePitch))
      .applyQuaternion(this.q2.copy(this.q1).invert());
    const yaw = clamp(Math.atan2(dir.x, dir.z), -26 * DEG, 26 * DEG);
    const pitch = clamp(Math.asin(clamp(dir.y, -1, 1)), -20 * DEG, 17 * DEG);
    this.gaze.yaw = yaw;
    this.gaze.pitch = pitch;
    for (const [i, name] of [[0, 'LEye'], [1, 'REye']] as const) {
      // Leve convergencia: enfoca a alguien a un paso del vidrio, no al infinito.
      const converge = (i === 0 ? -1 : 1) * 0.9 * DEG;
      this.q2.setFromAxisAngle(Y, yaw + converge).multiply(this.q3.setFromAxisAngle(X, -pitch));
      this.eyeRot[i].setFromMatrix4(this.m.makeRotationFromQuaternion(this.q2));
      // local = Cabeza₀⁻¹ · giro · Ojo₀
      const eye = this.rig.bone(name);
      eye.quaternion.copy(this.q3.copy(headRest).invert()).multiply(this.q2).multiply(this.restWorld.get(name) as Quaternion);
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.rig.root);
  }
}

