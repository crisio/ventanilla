/**
 * Lo que hace que un rostro de fotos parezca vivo: respira, parpadea, busca los ojos de quien tiene
 * enfrente, cabecea al hablar y cambia de expresión de a poco. No sabe de dibujo: en cada cuadro dice
 * cuánto pesa cada foto y cómo están la cabeza y los ojos.
 */
import type { PhotoId } from '@ventanilla/core';
import { approach, bell, between, clamp, drift, lerp, Pulses, smooth, Spring } from '../avatar/motion.ts';
import type { AvatarGesture, AvatarMood } from '../avatar/types.ts';
import { VISEMES, type Viseme } from '../avatar/visemes-es.ts';

/** Cuánto pesa una foto en cada región: el resto de la cara, la boca, los ojos y las cejas. */
export type Weights = [rest: number, mouth: number, eyes: number, brows: number];

export interface Layer {
  id: PhotoId;
  /** Cuánto mueve la malla. */
  form: Weights;
  /** Cuánto se ve. */
  ink: Weights;
  /** Cuánto se ve dentro de la boca abierta. */
  hole: number;
}

/** De cada foto: si trae la boca abierta y hacia dónde mira. */
export interface Look {
  id: PhotoId;
  open: boolean;
  iris: readonly [number, number];
}

const MOUTHS = ['a', 'e', 'o', 'u', 'f', 's'] as const satisfies readonly PhotoId[];
type Mouth = (typeof MOUTHS)[number];
const FACES = ['sonrisa', 'alegre', 'preocupada', 'atenta', 'piensa'] as const satisfies readonly PhotoId[];
type Expression = (typeof FACES)[number];

/** De cada sonido a las bocas fotografiadas. Lo que no se nombra se queda cerrado. */
const SOUNDS: Record<Viseme, Partial<Record<Mouth, number>>> = {
  sil: {},
  PP: {},
  FF: { f: 0.95 },
  TH: { s: 0.55, e: 0.2 },
  DD: { e: 0.4, s: 0.15 },
  KK: { e: 0.35, a: 0.12 },
  CH: { u: 0.5, s: 0.35 },
  SS: { s: 0.9 },
  nn: { e: 0.3, s: 0.2 },
  RR: { e: 0.4 },
  aa: { a: 0.88 },
  E: { e: 0.95 },
  I: { s: 0.55, e: 0.4 },
  O: { o: 0.95 },
  U: { u: 0.95 },
};
const TABLE = VISEMES.map((v) => MOUTHS.map((m) => SOUNDS[v][m] ?? 0));
const PP = VISEMES.indexOf('PP');

/** Las fotos son caras completas; nadie anda así todo el tiempo. */
const MOODS: Record<AvatarMood, Partial<Record<Expression, number>>> = {
  neutral: { sonrisa: 0.16, atenta: 0.12 },
  warm: { sonrisa: 0.8, atenta: 0.12 },
  attentive: { atenta: 0.72, sonrisa: 0.12 },
  thinking: { piensa: 0.9 },
  concerned: { preocupada: 0.85 },
  joy: { alegre: 0.92 },
};
/** Una risa que no se apaga deja de ser alegría. */
const JOY_LASTS = 3.2;
const AFTER_JOY: Partial<Record<Expression, number>> = { sonrisa: 0.8, alegre: 0.16 };

/** Hasta dónde sigue a la persona, en radianes. La mitad la pone la cabeza y el resto los ojos. */
const FOLLOW = { x: 0.24, y: 0.13, head: 0.5 } as const;

export interface Heard {
  visemes: Float32Array;
  /** Volumen de su propia voz, 0–1. */
  level: number;
}

export class Life {
  /** Una por foto que trae el paquete, siempre en el mismo orden. */
  readonly layers: Layer[];
  readonly turn: [number, number, number] = [0, 0, 0];
  readonly head: [number, number] = [0, 0];
  readonly chest: [number, number] = [0, 0];
  readonly gaze: [number, number] = [0, 0];

  mood: AvatarMood = 'neutral';
  listening = false;
  /** Volumen del cliente, 0–1. */
  hearing = 0;
  target: { x: number; y: number } | null = null;
  /** Quien pidió menos movimiento: sin gestos y con la cabeza casi quieta. */
  calm = false;

  private t = Math.random() * 100;
  private readonly mouths = new Float32Array(MOUTHS.length);
  private closure = 0;
  private level = 0;
  private talking = 0;
  private readonly faces = new Map<Expression, Spring>(FACES.map((f) => [f, new Spring(0, 5)]));
  private moodAge = 0;
  private lastMood: AvatarMood = 'neutral';

  private blinkIn = 1.4;
  private blinkAge = 9;
  private readonly lids = new Pulses();
  private readonly brows = new Pulses();
  private readonly nods = new Pulses();
  private readonly tilts = new Pulses();
  private readonly smiles = new Pulses();
  private readonly drops = new Pulses();
  private readonly breaths = new Pulses();

  private readonly yaw = new Spring(0, 3);
  private readonly pitch = new Spring(0, 3);
  private readonly lean = new Spring(0, 1.8);
  private readonly eyeX = new Spring(0, 55);
  private readonly eyeY = new Spring(0, 55);
  /** Adónde miran los ojos, sin contar a la persona. */
  private away: [number, number] = [0, 0];
  private awayFor = 0;
  private nextAway = between(3, 6);
  private micro: [number, number] = [0, 0];
  private nextMicro = 0;
  private aim: [number, number] = [0, 0];
  /** Al buscar un dato: lee un rato y levanta la vista. */
  private reading = true;
  private readFor = 1.6;
  private nodIn = 3;
  /** Cuánto lleva hablando el cliente y hace cuánto calló. */
  private heardFor = 0;
  private quietFor = 0;

  /** `size`: ancho de la cara en píxeles. De ahí salen las demás medidas. */
  constructor(private readonly looks: readonly Look[], private readonly size: number) {
    this.layers = looks.map((l) => ({ id: l.id, form: [0, 0, 0, 0], ink: [0, 0, 0, 0], hole: 0 }));
  }

  /** Acento de la frase: las cejas suben y la cabeza marca el golpe. */
  accent(strength: number): void {
    this.brows.add(0.62, bell(0.14, 0.48, strength * 0.55));
    if (!this.calm) this.nods.add(0.6, bell(0.13, 0.42, strength * 0.034));
  }

  /** Antes de hablar se toma aire. */
  inhale(): void {
    this.breaths.add(1.7, bell(0.3, 1.3, 1.1));
  }

  gesture(name: AvatarGesture): void {
    if (this.calm) {
      if (name !== 'present') this.smiles.add(2.4, bell(0.4, 1.4, 0.35));
      return;
    }
    if (name === 'nod') {
      this.nod(0.075, 2);
    } else if (name === 'wave') {
      this.tilts.add(1.9, bell(0.45, 1.3, 0.075));
      this.smiles.add(3.2, bell(0.4, 2, 0.4));
      this.brows.add(1.3, bell(0.22, 0.9, 0.7));
      this.nods.add(0.9, bell(0.2, 0.6, -0.035));
    } else if (name === 'thanks') {
      this.nods.add(1.7, bell(0.5, 1.05, 0.13));
      this.lids.add(1.3, bell(0.4, 0.75, 0.6), 0.1);
      this.smiles.add(3, bell(0.5, 1.8, 0.4));
    } else {
      // Mira hacia donde está el lector de tarjetas y regresa.
      this.drops.add(1.5, bell(0.16, 0.5, 1));
      this.nods.add(1.6, bell(0.4, 0.9, 0.06), 0.06);
    }
  }

  private nod(depth: number, times: number): void {
    for (let i = 0; i < times; i++) this.nods.add(0.62, bell(0.2, 0.4, depth * (1 - i * 0.35)), i * 0.36);
  }

  blink(): void {
    if (this.blinkAge < 0.25) return;
    this.blinkAge = 0;
    const close = between(0.07, 0.09);
    const open = between(0.15, 0.21);
    this.lids.add(close + 0.03 + open, (t) => (t < close + 0.03 ? smooth(0, close, t) : 1 - smooth(close + 0.03, close + 0.03 + open, t)));
  }

  update(dt: number, heard: Heard | null): void {
    this.t += dt;
    this.speak(dt, heard);
    this.listen(dt);
    this.express(dt);
    this.move(dt);
    this.compose(dt);
  }

  /** Asiente en las pausas de quien habla, no encima de sus palabras. */
  private listen(dt: number): void {
    if (!this.listening) {
      this.nodIn = 1.5;
      this.heardFor = this.quietFor = 0;
      return;
    }
    this.nodIn -= dt;
    if (this.hearing > 0.1) {
      this.heardFor += dt;
      this.quietFor = 0;
    } else this.quietFor += dt;
    const pause = this.heardFor > 0.7 && this.quietFor > 0.18;
    if (this.calm || this.nodIn > 0 || !(pause || this.nodIn < -5)) return;
    this.nod(between(0.035, 0.06), Math.random() < 0.4 ? 2 : 1);
    if (Math.random() < 0.4) this.brows.add(1.1, bell(0.25, 0.85, 0.4));
    this.nodIn = between(2.6, 5.5);
    this.heardFor = 0;
  }

  private speak(dt: number, heard: Heard | null): void {
    this.talking += ((heard ? 1 : 0) - this.talking) * approach(dt, heard ? 0.1 : 0.25);
    this.level += ((heard?.level ?? 0) - this.level) * approach(dt, 0.05);
    // Un filtro muy corto quita el temblor sin comerse una «p».
    const k = approach(dt, heard ? 0.018 : 0.07);
    const loud = lerp(0.78, 1.08, this.level);
    for (let m = 0; m < MOUTHS.length; m++) {
      let want = 0;
      if (heard) for (let v = 0; v < TABLE.length; v++) want += heard.visemes[v]! * TABLE[v]![m]!;
      this.mouths[m]! += (Math.min(1, want * loud) - this.mouths[m]!) * k;
    }
    this.closure += ((heard?.visemes[PP] ?? 0) - this.closure) * k;
  }

  private express(dt: number): void {
    if (this.mood !== this.lastMood) {
      this.lastMood = this.mood;
      this.moodAge = 0;
      this.reading = true;
      this.readFor = between(1.4, 2.4);
      // Los cambios de cara suelen venir con un parpadeo.
      if (this.blinkAge > 0.8) this.blinkIn = Math.min(this.blinkIn, between(0.04, 0.25));
    }
    this.moodAge += dt;
    if (this.mood === 'thinking' && (this.readFor -= dt) < 0) {
      this.reading = !this.reading;
      this.readFor = this.reading ? between(1.6, 3) : between(0.7, 1.3);
    }
    const settled = this.mood === 'joy' && this.moodAge > JOY_LASTS;
    const want = settled ? AFTER_JOY : MOODS[this.mood];
    const extra = this.smiles.update(dt);
    // Ninguna cara se queda congelada: sube y baja un poco todo el tiempo.
    const alive = 1 + 0.09 * drift(this.t * 0.55, 4);
    for (const [f, s] of this.faces) {
      let goal = (want[f] ?? 0) * alive;
      if (f === 'sonrisa' && this.mood !== 'joy' && this.mood !== 'concerned') goal += extra;
      if (f === 'atenta' && this.listening) goal = Math.max(goal, 0.5);
      if (f === 'piensa' && !this.reading) goal *= 0.12;
      s.omega = f === 'piensa' ? 9 : 5;
      s.update(clamp(goal, 0, 1), dt);
    }
  }

  private move(dt: number): void {
    const { t, calm, talking } = this;
    const person = this.target;
    const [toX, toY] = person ? [person.x * FOLLOW.x, person.y * FOLLOW.y] : [0, 0];

    // Los ojos saltan; nunca se deslizan. Al escuchar casi no se apartan.
    if ((this.nextMicro -= dt) < 0) {
      this.nextMicro = between(0.4, 1.7);
      this.micro = [between(-0.022, 0.022), between(-0.012, 0.012)];
    }
    this.awayFor -= dt;
    if (this.awayFor < 0) this.away = [0, 0];
    if ((this.nextAway -= dt) < 0) {
      this.nextAway = this.listening ? between(7, 12) : between(3.5, 7.5);
      this.awayFor = between(0.5, 1.2);
      this.away = [between(0.1, 0.2) * (Math.random() < 0.5 ? -1 : 1), between(-0.1, 0.05)];
    }
    const drop = this.drops.update(dt);
    const aim: [number, number] = [toX + this.away[0] + this.micro[0], toY + this.away[1] + this.micro[1] - drop * 0.34];
    const jump = Math.hypot(aim[0] - this.aim[0], aim[1] - this.aim[1]);
    if (jump > 0.12 && Math.random() < 0.5) this.blink();
    this.aim = aim;

    const sway = (calm ? 0.3 : 1) * (1 + 0.7 * talking);
    const nod = this.nods.update(dt);
    this.yaw.update(toX * FOLLOW.head + this.away[0] * 0.18, dt);
    this.pitch.update(toY * FOLLOW.head, dt);
    this.lean.update(this.listening && !calm ? 0.045 : 0, dt);
    this.turn[0] = this.yaw.value + 0.02 * sway * drift(t * 0.9, 1);
    this.turn[1] = this.pitch.value - nod + 0.012 * sway * drift(t * 1.05, 2);
    this.turn[2] = this.lean.value + this.tilts.update(dt) + 0.013 * sway * drift(t * 0.7, 3);

    // La cabeza llega tarde y los ojos compensan: por eso el contacto no se pierde al cabecear.
    this.eyeX.update(aim[0], dt);
    this.eyeY.update(aim[1], dt);
    const ball = this.size * 0.086;
    this.gaze[0] = clamp(this.eyeX.value - this.turn[0], -0.3, 0.3) * ball;
    this.gaze[1] = -clamp(this.eyeY.value - this.turn[1], -0.34, 0.2) * ball;

    // Se inhala más rápido de lo que se exhala.
    const beat = t * 1.5;
    const air = Math.sin(beat + 0.45 * Math.sin(beat)) + this.breaths.update(dt) * 1.4;
    const unit = this.size / 229;
    this.chest[0] = 0;
    this.chest[1] = -1.5 * unit * air;
    this.head[0] = 1.8 * unit * sway * drift(t * 0.6, 7);
    this.head[1] = -0.55 * unit * air + 0.9 * unit * sway * drift(t * 0.8, 9);
  }

  private compose(dt: number): void {
    this.blinkAge += dt;
    if ((this.blinkIn -= dt) < 0) {
      this.blink();
      // A veces parpadea dos veces seguidas.
      this.blinkIn = Math.random() < 0.12 ? 0.34 : between(1.8, 5.2) * (this.talking > 0.5 ? 0.8 : 1);
    }
    const shut = clamp(this.lids.update(dt), 0, 1);
    // El párpado acompaña a la mirada: baja cuando mira abajo y se abre un poco cuando mira arriba.
    const lower = clamp((this.gaze[1] / this.size) * 14, -0.12, 0.5);
    const lid = clamp(shut + lower * (1 - shut), -0.12, 1);
    // La línea de pestañas de los ojos abiertos se conserva hasta casi cerrar.
    const lidInk = smooth(0.42, 0.95, lid);

    const sum = this.mouths.reduce((s, v) => s + v, 0);
    const spoken = Math.min(1, sum);
    const over = Math.max(1, sum);
    // Al hablar la sonrisa cede la boca, pero se queda en los ojos y las mejillas.
    const free = (1 - 0.6 * this.talking) * (1 - this.closure);
    const brow = clamp(this.brows.update(dt), 0, 1);

    let total = 0;
    for (const s of this.faces.values()) total += s.value;
    const share = 1 / Math.max(1, total);
    let [gx, gy] = this.gaze;
    this.layers.forEach((layer, i) => {
      const { form, ink } = layer;
      const look = this.looks[i]!;
      const mouth = MOUTHS.indexOf(layer.id as Mouth);
      if (mouth >= 0) {
        const w = this.mouths[mouth]! / over;
        form[1] = ink[1] = w;
        layer.hole = look.open ? w * w : 0;
      } else if (layer.id === 'cerrados') {
        form[2] = lid;
        ink[2] = lidInk;
      } else {
        const w = Math.max(0, this.faces.get(layer.id as Expression)!.value) * share;
        const lips = w * (layer.id === 'alegre' ? Math.min(free, 1 - 0.75 * this.talking) : free);
        const lift = layer.id === 'atenta' ? brow * (1 - w) : 0;
        form[0] = ink[0] = w;
        form[1] = lips;
        ink[1] = Math.min(lips, w * (1 - spoken));
        form[2] = w * (1 - Math.max(0, lid));
        ink[2] = w * (1 - lidInk);
        form[3] = ink[3] = w + lift * share;
        layer.hole = look.open ? lips * lips : 0;
        gx += look.iris[0] * w;
        gy += look.iris[1] * w;
      }
    });
    // Las cejas de una expresión y el acento de la voz no pueden pasar juntas de una foto entera.
    const browInk = this.layers.reduce((s, l) => s + l.ink[3], 0);
    if (browInk > 1) for (const l of this.layers) l.ink[3] /= browInk;
    this.gaze[0] = gx;
    this.gaze[1] = gy;
  }
}
