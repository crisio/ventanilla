/**
 * De los visemas a una de las bocas filmadas. No sabe de imágenes: solo escoge cuál.
 *
 * El blanco se expresa contra lo que esa persona hizo de verdad en su toma: «abierta»
 * es lo más que ella abrió, «ancha» lo más que estiró. Así sirve igual para cualquiera.
 */
import type { HumanMouth } from '@ventanilla/core';
import { VISEMES, type Viseme } from '../avatar/visemes-es.ts';

/** Abierta, ancha, labios apretados, labio bajo los dientes: igual que en el paquete. */
export type Shape = [open: number, wide: number, pressed: number, teeth: number];

/**
 * Por visema. El ancho va de −1 (redonda) a 1 (estirada) entre las bocas que abren parecido:
 * al abrir, las comisuras se juntan solas, y la «a» más ancha es más angosta que una boca cerrada.
 */
const LOOK: Record<Viseme, Shape> = {
  sil: [0, 0, 0, 0],
  PP: [0, 0, 1, 0],
  FF: [0.12, 0, 0, 1],
  TH: [0.26, 0.2, 0, 0],
  DD: [0.24, 0.3, 0, 0],
  KK: [0.3, 0.1, 0, 0],
  CH: [0.24, -0.7, 0, 0],
  SS: [0.15, 0.5, 0, 0],
  nn: [0.24, 0.3, 0, 0],
  RR: [0.26, 0.1, 0, 0],
  aa: [1, 0.4, 0, 0],
  E: [0.5, 0.8, 0, 0],
  I: [0.26, 1, 0, 0],
  O: [0.55, -0.85, 0, 0],
  U: [0.24, -1, 0, 0],
};
const LOOKS = VISEMES.map((v) => LOOK[v]);
const PP = VISEMES.indexOf('PP');

/** Segundos entre una boca y la siguiente; en medio se funden. Es el paso de una cámara de cine. */
const STEP = 1 / 30;
/** Cuánto callada para que vuelva a verse la boca propia de la toma. */
const REST_AFTER = 0.12;
const SHOW = 0.06;
const HIDE = 0.14;

/** Cuánto pesa cada diferencia. Que se junten los labios importa más que nada. */
const WEIGHT = { open: 2.4, wide: 0.5, pressed: 1.6, teeth: 1.2 } as const;
/** Un cambio tiene que valer la pena: sin esto la boca tiembla entre dos casi iguales. */
const WORTH = 0.006;
/** Entre dos que sirven igual, la que más se parece a la que ya se ve. */
const LOYALTY = 0.1;
/** Dos cuadros vecinos de la filmación también se parecen en lo que no se mide: la lengua, los dientes. */
const NEIGHBOUR = 0.012;

/** De un poco abierta a cerrada hay más diferencia, a la vista, que de muy abierta a abierta. */
const seen = (open: number) => Math.sqrt(Math.max(0, open));
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export class Lips {
  /** La que se está yendo, la que está entrando y cuánto ha entrado. */
  from: number;
  to: number;
  mix = 1;
  /** Cuánto se ve el parche. En 0 no se dibuja. */
  alpha = 0;
  readonly target: Shape = [0, 0, 0, 0];

  /** Las del paquete, pero contra lo que dio esa filmación: 0–1, y el ancho de −1 a 1. */
  private readonly shapes: Shape[];
  private quietFor = 1;

  constructor(private readonly m: Pick<HumanMouth, 'shapes' | 'count' | 'rest'>) {
    const raw = Array.from({ length: m.count }, (_, i) => m.shapes.slice(i * 4, i * 4 + 4) as Shape);
    this.from = this.to = m.rest;
    // Sin los extremos: un solo cuadro raro no define hasta dónde abre la boca.
    const spread = [0, 2, 3].map((k) => {
      const v = raw.map((s) => s[k]!).sort((a, b) => a - b);
      return [v[Math.round(0.03 * (v.length - 1))]!, v[Math.round(0.97 * (v.length - 1))]!] as const;
    });
    const within = (v: number, [low, high]: readonly [number, number]) => (high - low < 0.02 ? 0 : clamp((v - low) / (high - low)));
    this.shapes = raw.map((s) => {
      const alike = [...raw]
        .sort((a, b) => Math.abs(a[0] - s[0]) - Math.abs(b[0] - s[0]))
        .slice(0, Math.max(9, Math.round(m.count * 0.18)))
        .map((o) => o[1])
        .sort((a, b) => a - b);
      const at = (p: number) => alike[Math.round(p * (alike.length - 1))]!;
      const [low, high] = [at(0.05), at(0.95)];
      const wide = high - low < 0.04 ? 0 : clamp((s[1] - low) / (high - low)) * 2 - 1;
      return [within(s[0], spread[0]!), wide, within(s[2], spread[1]!), within(s[3], spread[2]!)];
    });
  }

  /** Avanza `dt` segundos. `visemes` y `level` son los de `Speech.sample`; callada, `null`. */
  update(dt: number, visemes: Float32Array | null, level = 0): void {
    const still = !visemes || visemes[0]! > 0.97;
    this.quietFor = still ? this.quietFor + dt : 0;
    this.aim(visemes, level);
    this.mix = Math.min(1, this.mix + dt / STEP);
    if (this.mix === 1) {
      this.from = this.to;
      this.to = this.closest(visemes ? visemes[PP]! : 0, still);
      if (this.to !== this.from) this.mix = 0;
    }
    const show = this.quietFor < REST_AFTER;
    this.alpha = clamp(this.alpha + (show ? dt / SHOW : -dt / HIDE));
  }

  private aim(visemes: Float32Array | null, level: number): void {
    let open = 0;
    let wide = 0;
    let pressed = 0;
    let teeth = 0;
    if (visemes) {
      for (let k = 1; k < LOOKS.length; k++) {
        const w = visemes[k]!;
        const look = LOOKS[k]!;
        open += w * look[0];
        wide += w * look[1];
        pressed += w * look[2];
        teeth += w * look[3];
      }
      // Quien habla bajito abre menos. Las consonantes también bajan el volumen: por eso nunca llega a cero.
      open *= 0.62 + 0.38 * clamp(level * 1.4);
    }
    this.target[0] = clamp(open);
    this.target[1] = wide;
    this.target[2] = pressed;
    this.target[3] = teeth;
  }

  private distance(a: Shape, b: Shape): number {
    const open = seen(a[0]) - seen(b[0]);
    const wide = a[1] - b[1];
    const pressed = a[2] - b[2];
    const teeth = a[3] - b[3];
    // Con los labios casi juntos lo ancho no dice nada. Y los dientes asoman en muchos sonidos: solo estorban si se piden.
    return WEIGHT.open * open * open + WEIGHT.wide * wide * wide * clamp(0.15 + 3 * Math.min(a[0], b[0])) + WEIGHT.pressed * pressed * pressed + WEIGHT.teeth * teeth * teeth * (0.12 + 0.88 * Math.max(b[3], 0));
  }

  private closest(closing: number, silent: boolean): number {
    if (silent) return this.m.rest;
    const now = this.to;
    const current = this.shapes[now]!;
    // En una p, una b o una m no hay «casi»: o se tocan los labios o parece doblaje.
    const limit = closing > 0.5 ? 0.07 : Infinity;
    let best = -1;
    let least = Infinity;
    for (let i = 0; i < this.shapes.length; i++) {
      const s = this.shapes[i]!;
      let cost = this.distance(s, this.target) + LOYALTY * this.distance(s, current);
      if (s[0] > limit) cost += 10;
      if (i !== now) cost += WORTH + NEIGHBOUR * Math.min(1, Math.abs(i - now) / 12);
      if (cost < least) {
        least = cost;
        best = i;
      }
    }
    return best;
  }
}
