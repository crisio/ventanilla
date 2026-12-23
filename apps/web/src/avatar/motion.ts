/** Piezas de movimiento: resortes, pulsos y azar con forma humana. */

export const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Fracción que hay que avanzar en `dt` para acercarse con constante de tiempo `tau`. */
export const approach = (dt: number, tau: number): number => 1 - Math.exp(-dt / tau);
export const between = (a: number, b: number): number => a + Math.random() * (b - a);

/** Resorte con amortiguamiento crítico: llega sin rebotar y sin escalones de velocidad. */
export class Spring {
  value: number;
  velocity = 0;
  constructor(
    initial = 0,
    /** Rapidez, en rad/s. Tarda unos 4.7/omega en asentarse. */
    public omega = 6,
  ) {
    this.value = initial;
  }
  update(target: number, dt: number): number {
    // Solución exacta del crítico: estable con cualquier dt.
    const w = this.omega;
    const x = this.value - target;
    const e = Math.exp(-w * dt);
    const k = (this.velocity + w * x) * dt;
    this.value = target + (x + k) * e;
    this.velocity = (this.velocity - w * k) * e;
    return this.value;
  }
  snap(v: number): void {
    this.value = v;
    this.velocity = 0;
  }
}

/** Una curva que ocurre una vez: valor en función del tiempo desde que empezó. */
interface Pulse {
  t: number;
  length: number;
  curve: (t: number) => number;
}

/** Suma de pulsos en marcha: cabeceos, cejas, respiraciones hondas. */
export class Pulses {
  private items: Pulse[] = [];
  add(length: number, curve: (t: number) => number, delay = 0): void {
    this.items.push({ t: -delay, length, curve });
  }
  update(dt: number): number {
    let sum = 0;
    for (const p of this.items) {
      p.t += dt;
      if (p.t >= 0 && p.t < p.length) sum += p.curve(p.t);
    }
    if (this.items.some((p) => p.t >= p.length)) this.items = this.items.filter((p) => p.t < p.length);
    return sum;
  }
}

/** Campana asimétrica: sube en `up`, baja en `down`. */
export const bell = (up: number, down: number, height = 1) => (t: number): number =>
  height * (t < up ? smooth(0, up, t) : 1 - smooth(up, up + down, t));

/** Vaivén lento sin repetición evidente: tres senos con razones irracionales. */
export function drift(t: number, seed: number): number {
  return (
    (Math.sin(t * 0.61 + seed) + 0.6 * Math.sin(t * 1.137 + seed * 2.3) + 0.35 * Math.sin(t * 1.93 + seed * 4.1)) / 1.95
  );
}
