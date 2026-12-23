/**
 * La cara: ánimos, parpadeo, cejas y boca. Cada capa suma sobre las formas
 * faciales y al final se resuelven los choques (una p cierra aunque sonría).
 */
import { approach, bell, between, clamp, lerp, Pulses, smooth, Spring } from './motion.ts';
import type { MorphName, MorphWeights } from './rig.ts';
import type { MouthFrame } from './speech.ts';
import type { AvatarMood } from './types.ts';

type Pose = Partial<Record<MorphName, number>>;

/** Mismo valor en los dos lados. */
const both = (name: string, v: number): Pose => ({ [`${name}Left`]: v, [`${name}Right`]: v }) as Pose;

/**
 * Los ánimos son poses pequeñas. Ninguna es perfectamente simétrica: las caras
 * de verdad no lo son.
 */
const MOODS: Record<AvatarMood, Pose> = {
  neutral: { mouthSmileLeft: 0.16, mouthSmileRight: 0.21, ...both('cheekSquint', 0.05), ...both('eyeSquint', 0.05) },
  warm: {
    mouthSmileLeft: 0.6, mouthSmileRight: 0.68, ...both('cheekSquint', 0.24), ...both('eyeSquint', 0.3),
    browInnerUp: 0.1, ...both('browOuterUp', 0.05),
  },
  attentive: {
    mouthSmileLeft: 0.3, mouthSmileRight: 0.24, ...both('cheekSquint', 0.08), browInnerUp: 0.3, browOuterUpLeft: 0.12,
    browOuterUpRight: 0.2, ...both('eyeWide', 0.08),
  },
  thinking: {
    mouthSmileLeft: 0.05, mouthSmileRight: 0.12, mouthPressLeft: 0.3, mouthPressRight: 0.2, mouthLeft: 0.16,
    browInnerUp: 0.22, browOuterUpLeft: 0.26, browDownRight: 0.16, ...both('eyeSquint', 0.16),
  },
  concerned: {
    browInnerUp: 0.85, ...both('browDown', 0.16), ...both('mouthPress', 0.18), ...both('mouthFrown', 0.16),
    mouthShrugLower: 0.08, ...both('eyeSquint', 0.14),
  },
  joy: {
    mouthSmileLeft: 0.94, mouthSmileRight: 1, ...both('cheekSquint', 0.4), ...both('eyeSquint', 0.5),
    ...both('mouthUpperUp', 0.32), ...both('mouthLowerDown', 0.26), jawOpen: 0.06, browInnerUp: 0.2,
    ...both('browOuterUp', 0.28),
  },
};

/** Cuánto abre cada visema: al máximo del modelo parecerían gritos. Mismo orden que VISEMES. */
const VISEME_GAIN: readonly number[] = [0, 1, 0.85, 0.5, 0.42, 0.45, 0.62, 0.58, 0.48, 0.6, 0.62, 0.62, 0.55, 0.78, 0.9];
const VISEME_MORPHS: readonly MorphName[] = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_KK', 'viseme_CH', 'viseme_SS', 'viseme_nn',
  'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
];
const V = { PP: 1, FF: 2, aa: 10, E: 11, I: 12, O: 13, U: 14 } as const;

/** Capas que la boca usa para sonreír; se aflojan al redondear labios. */
const SMILE_SHAPES: readonly MorphName[] = ['mouthSmileLeft', 'mouthSmileRight'];
/** Lo que separa los labios sin decir nada; estorba al hablar. */
const PARTING_SHAPES: readonly MorphName[] = [
  'mouthUpperUpLeft', 'mouthUpperUpRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight',
  'mouthLeft',
];

export interface GazeAngles {
  /** Ojo respecto a la cabeza, en radianes: + a la derecha de la pantalla y + hacia arriba. */
  yaw: number;
  pitch: number;
}

export class Face {
  private readonly pose = new Map<MorphName, Spring>();
  private mood: AvatarMood = 'neutral';
  private readonly brows = new Pulses();
  private readonly lids = [new Pulses(), new Pulses()] as const;
  private nextBlink = 1.2;
  private blinkAge = 9;
  private readonly smoothed = new Float32Array(15);
  private level = 0;
  private talk = 0;
  /** Párpados en radianes, para la sombra que dan sobre el ojo: (arriba I, abajo I, arriba D, abajo D). */
  readonly lidAngles: [number, number, number, number] = [0.25, -0.26, 0.25, -0.26];

  setMood(mood: AvatarMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    // Los cambios de ánimo suelen venir con un parpadeo.
    if (this.blinkAge > 0.8) this.nextBlink = Math.min(this.nextBlink, between(0.05, 0.35));
  }

  get currentMood(): AvatarMood {
    return this.mood;
  }

  blink(speed = 1): void {
    this.blinkAge = 0;
    const close = (0.075 + Math.random() * 0.02) / speed;
    const open = (0.16 + Math.random() * 0.06) / speed;
    // Un ojo se adelanta apenas al otro.
    const lead = Math.random() < 0.5 ? 0 : 1;
    this.lids.forEach((l, i) => l.add(close + 0.035 + open, (t) => (t < close + 0.035 ? smooth(0, close, t) : 1 - smooth(close + 0.035, close + 0.035 + open, t)), i === lead ? 0 : 0.008));
  }

  /** Al mover la vista de golpe, los ojos se cierran un instante muchas veces. */
  onSaccade(degrees: number): void {
    if (degrees > 9 && this.blinkAge > 0.6 && Math.random() < 0.55) this.blink(1.1);
  }

  /** Acento de la frase: cejas arriba y de vuelta. */
  accent(strength: number): void {
    this.brows.add(0.62, bell(0.14, 0.48, strength * 0.34));
  }

  /** Gesto breve de interés mientras escucha. */
  interest(): void {
    this.brows.add(1.1, bell(0.25, 0.85, 0.3));
  }

  update(dt: number, mouth: MouthFrame | null, listening: number, gaze: GazeAngles, w: MorphWeights): void {
    w.clear();

    // Ánimo: cada forma va a su destino con un resorte propio.
    const target = MOODS[this.mood];
    for (const k of Object.keys(target) as MorphName[]) if (!this.pose.has(k)) this.pose.set(k, new Spring(0, 5.2));
    for (const [k, s] of this.pose) {
      const v = s.update(target[k] ?? 0, dt);
      if (v > 1e-4) w.set(k, v);
    }
    if (listening > 0.001) {
      w.add('browInnerUp', 0.1 * listening);
      w.add('browOuterUpLeft', 0.05 * listening);
      w.add('browOuterUpRight', 0.07 * listening);
    }

    // Boca al hablar.
    const active = mouth ? mouth.activity : 0;
    this.talk += (active - this.talk) * approach(dt, active > this.talk ? 0.09 : 0.22);
    this.level += ((mouth?.level ?? 0) - this.level) * approach(dt, 0.045);
    let closure = 0;
    let rounded = 0;
    if (mouth) {
      // Un filtro muy corto borra el temblor sin comerse las oclusivas.
      const k = approach(dt, 0.016);
      for (let i = 0; i < 15; i++) this.smoothed[i] = lerp(this.smoothed[i] ?? 0, mouth.visemes[i] ?? 0, k);
    } else {
      const k = approach(dt, 0.07);
      for (let i = 0; i < 15; i++) this.smoothed[i] = lerp(this.smoothed[i] ?? 0, 0, k);
    }
    closure = this.smoothed[V.PP] ?? 0;
    rounded = clamp((this.smoothed[V.O] ?? 0) + (this.smoothed[V.U] ?? 0), 0, 1);
    const loud = this.level;
    // Hablar bajito abre poco; una sílaba fuerte abre más.
    const size = lerp(0.78, 1.12, smooth(0.1, 0.95, loud));
    for (let i = 1; i < 15; i++) {
      const v = (this.smoothed[i] ?? 0) * (VISEME_GAIN[i] ?? 0) * (i === V.PP || i === V.FF ? 1 : size);
      if (v > 1e-4) w.set(VISEME_MORPHS[i] as MorphName, Math.min(1, v));
    }
    // El modelo apenas redondea los labios en o/u.
    w.add('mouthPucker', 0.3 * (this.smoothed[V.O] ?? 0) + 0.42 * (this.smoothed[V.U] ?? 0));
    w.add('mouthFunnel', 0.22 * (this.smoothed[V.O] ?? 0));
    const open = (this.smoothed[V.aa] ?? 0) + 0.7 * (this.smoothed[V.E] ?? 0) + 0.6 * (this.smoothed[V.O] ?? 0);
    w.add('jawOpen', 0.17 * open * smooth(0.35, 1, loud) * (1 - closure));

    // Mientras habla la sonrisa se queda, pero más chica; con o/u casi se suelta.
    const smileKeep = (1 - 0.34 * this.talk) * (1 - 0.72 * rounded);
    for (const s of SMILE_SHAPES) w.scale(s, smileKeep);
    for (const s of PARTING_SHAPES) w.scale(s, (1 - 0.6 * this.talk) * (1 - closure));
    if (closure > 0) {
      // Labios juntos de verdad, sin que la sonrisa o la quijada los separen.
      w.scale('jawOpen', 1 - closure);
      w.add('mouthRollLower', 0.1 * closure);
    }

    // Cejas.
    const brow = this.brows.update(dt);
    w.add('browInnerUp', brow * 0.75);
    w.add('browOuterUpLeft', brow * 0.55);
    w.add('browOuterUpRight', brow * 0.65);

    // Parpadeo: intervalos irregulares, a veces doble, más seguido al hablar.
    this.blinkAge += dt;
    this.nextBlink -= dt * (1 + 0.35 * this.talk);
    if (this.nextBlink <= 0) {
      if (this.blinkAge > 0.45) this.blink();
      // Exponencial con piso: casi siempre 2–6 s, de vez en cuando más.
      this.nextBlink = Math.random() < 0.16 ? between(0.3, 0.42) : 1.6 + Math.min(6, -Math.log(1 - Math.random()) * 2.4);
    }
    const lidL = clamp(this.lids[0].update(dt), 0, 1);
    const lidR = clamp(this.lids[1].update(dt), 0, 1);
    // En reposo el párpado cubre el borde del iris: sin esto parece asustada.
    const rest = 0.115;
    // Los párpados acompañan la mirada.
    const up = clamp(gaze.pitch / 0.42, 0, 1);
    const down = clamp(-gaze.pitch / 0.42, 0, 1);
    this.lid(w, 'Left', lidL, rest, up, down, 0);
    this.lid(w, 'Right', lidR, rest, up, down, 2);
    const right = clamp(gaze.yaw / 0.5, 0, 1);
    const left = clamp(-gaze.yaw / 0.5, 0, 1);
    // Su izquierda es la derecha de la pantalla.
    w.set('eyeLookOutLeft', right);
    w.set('eyeLookInRight', right);
    w.set('eyeLookInLeft', left);
    w.set('eyeLookOutRight', left);
    const lidMean = (lidL + lidR) / 2;
    if (lidMean > 0) {
      w.add('browDownLeft', 0.07 * lidMean);
      w.add('browDownRight', 0.07 * lidMean);
    }
    for (const [name, v] of w.entries()) if (v > 1) w.set(name, 1);
  }

  private lid(w: MorphWeights, side: 'Left' | 'Right', blink: number, rest: number, up: number, down: number, at: 0 | 2): void {
    const squint = w.get(`eyeSquint${side}`);
    const cheek = w.get(`cheekSquint${side}`);
    const close = lerp(rest, 1, blink);
    // Entrecerrar y parpadear no se suman: juntos atravesarían el globo.
    w.set(`eyeSquint${side}`, squint * (1 - blink));
    w.set(`eyeWide${side}`, w.get(`eyeWide${side}`) * (1 - blink));
    w.set(`eyeBlink${side}`, close);
    w.set(`eyeLookUp${side}`, up * (1 - blink));
    w.set(`eyeLookDown${side}`, down * (1 - blink) * 0.9);
    this.lidAngles[at] = 0.3 - 0.52 * close - 0.08 * squint + 0.16 * up - 0.2 * down + 0.12 * w.get(`eyeWide${side}`);
    this.lidAngles[at + 1] = -0.27 + 0.1 * squint + 0.06 * cheek - 0.06 * down;
  }
}
