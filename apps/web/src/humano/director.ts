/**
 * Decide qué toma se ve y cuándo se cambia. No sabe de video ni de pantalla: recibe
 * lo que está pasando y contesta «ahora esta».
 *
 * Todas las tomas empiezan y terminan en el retrato, así que lo natural es cambiar al
 * final. Pero nadie espera a terminar un gesto para ponerse a hablar: cuando algo no
 * puede esperar, se corta a la mitad y el dibujo une las dos cabezas.
 */
import type { ClipId } from '@ventanilla/core';
import type { AvatarGesture, AvatarMood } from '../avatar/types.ts';

export interface Moment {
  mood: AvatarMood;
  speaking: boolean;
  listening: boolean;
}
export interface Showing {
  clip: ClipId;
  /** Segundos que faltan para que termine. */
  left: number;
}
export interface Cut {
  clip: ClipId;
  /** Segundos que dura la unión. */
  fade: number;
}

/** Al final de una toma las dos poses ya son la misma; a la mitad hay que acercarlas. */
export const JOIN = { end: 0.18, middle: 0.24 } as const;
/** Entre una frase y la siguiente puede haber un instante: no se deja de hablar por eso. */
const GRACE = 0.3;
/** Si ya casi termina, mejor que termine. */
const ALMOST = 0.55;

const REST: readonly ClipId[] = ['reposo', 'reposo2'];
/** La primera es la de ese ánimo; las demás, para que no se note la repetición. */
const TALK: Record<AvatarMood, readonly ClipId[]> = {
  neutral: ['habla', 'habla2'],
  attentive: ['habla', 'habla2'],
  thinking: ['habla2', 'habla'],
  warm: ['habla-calida', 'habla2', 'habla'],
  concerned: ['habla-preocupada', 'habla2', 'habla'],
  joy: ['habla-alegre', 'habla-calida', 'habla'],
};
/** Una sonrisa repetida cada cinco segundos es un tic: se hace una vez y se vuelve al reposo. */
const FEELING: Partial<Record<AvatarMood, { clip: ClipId; times: number }>> = {
  warm: { clip: 'calida', times: 1 },
  joy: { clip: 'alegre', times: 1 },
  concerned: { clip: 'preocupada', times: 2 },
  thinking: { clip: 'piensa', times: 2 },
};
const GESTURE: Record<AvatarGesture, ClipId> = { wave: 'saluda', nod: 'asiente', present: 'presenta', thanks: 'agradece' };

const isTalk = (c: ClipId) => c.startsWith('habla');
const isGesture = (c: ClipId) => Object.values(GESTURE).includes(c);

export class Director {
  /** Lo que se está haciendo: cambia al empezar a hablar, al callar o con el ánimo. */
  private doing = '';
  private since = 0;
  /** Tomas que ya empezaron desde que se está en lo mismo. */
  private started = 0;
  private upcoming: ClipId | null = null;
  private wanted: ClipId | null = null;
  private last: ClipId = 'reposo';
  private repeats = 0;
  private turn = 0;
  private readonly used = new Map<ClipId, number>();

  constructor(
    /** Si esa toma existe y ya está cargada. `reposo` siempre está. */
    private readonly has: (id: ClipId) => boolean,
    private readonly random: () => number = Math.random,
  ) {}

  gesture(name: AvatarGesture): void {
    if (this.has(GESTURE[name])) this.wanted = GESTURE[name];
  }

  /** Se pregunta en cada cuadro mientras no haya una unión en marcha. `null`: así está bien. */
  next(now: Showing, m: Moment, dt: number): Cut | null {
    this.notice(m, dt);
    const ending = now.left <= JOIN.end;
    if (this.wanted && (ending || !isGesture(now.clip))) {
      const clip = this.wanted;
      this.wanted = null;
      return this.go(clip, ending);
    }
    if (ending) return this.go(this.plan(m), true);
    // Un gesto se termina siempre: una mano que desaparece se nota más que cualquier otra cosa.
    if (isGesture(now.clip) || this.fits(now, m)) return null;
    const clip = this.plan(m);
    return clip === now.clip ? null : this.go(clip, false);
  }

  /** Lo que conviene tener listo, en orden: lo que sigue y lo que podría pedirse de golpe. */
  likely(m: Moment): ClipId[] {
    this.notice(m, 0);
    const sudden = m.speaking ? 'escucha' : (TALK[m.mood].find(this.has) ?? 'reposo');
    const all = [this.wanted, this.plan(m), sudden].filter((c): c is ClipId => c !== null && this.has(c));
    return [...new Set(all)];
  }

  private notice(m: Moment, dt: number): void {
    const doing = m.speaking ? `habla ${m.mood}` : m.listening ? 'escucha' : m.mood;
    this.since += dt;
    if (doing === this.doing) return;
    this.doing = doing;
    this.since = this.started = 0;
    this.upcoming = null;
  }

  private go(clip: ClipId, ending: boolean): Cut {
    this.repeats = clip === this.last ? this.repeats + 1 : 0;
    this.last = clip;
    this.used.set(clip, ++this.turn);
    // Un gesto no gasta el turno de la cara: después de saludar todavía toca sonreír.
    if (!isGesture(clip)) this.started++;
    this.upcoming = null;
    return { clip, fade: ending ? JOIN.end : JOIN.middle };
  }

  /** ¿Se puede dejar terminar lo que se ve? */
  private fits({ clip, left }: Showing, m: Moment): boolean {
    if (m.speaking) {
      const own = TALK[m.mood].find(this.has);
      if (!isTalk(clip)) return !own;
      // Cambió el ánimo a media frase: la cara no puede quedarse atrás de las palabras.
      return this.started > 0 || !FEELING[m.mood] || clip === own || left < ALMOST;
    }
    if (left < ALMOST) return true;
    if (isTalk(clip)) return this.since < GRACE;
    // Con alguien hablándole no se mira para abajo.
    if (m.listening) return clip !== 'piensa';
    const f = FEELING[m.mood];
    return !f || this.started > 0 || !this.has(f.clip) || clip === f.clip;
  }

  private plan(m: Moment): ClipId {
    if (this.upcoming && this.has(this.upcoming)) return this.upcoming;
    return (this.upcoming = this.choose(m));
  }

  private choose(m: Moment): ClipId {
    if (m.speaking) {
      const list = TALK[m.mood].filter(this.has);
      if (!list.length) return this.rest();
      if (this.started === 0 && FEELING[m.mood]) return list[0]!;
      // La que lleva más tiempo sin verse.
      return list.reduce((a, b) => ((this.used.get(b) ?? 0) < (this.used.get(a) ?? 0) ? b : a));
    }
    if (m.listening || m.mood === 'attentive') return this.has('escucha') && this.last !== 'escucha' ? 'escucha' : this.rest();
    const f = FEELING[m.mood];
    return f && this.started < f.times && this.has(f.clip) ? f.clip : this.rest();
  }

  private rest(): ClipId {
    if (!this.has('reposo2')) return 'reposo';
    // Al azar, pero nunca tres veces la misma.
    if (REST.includes(this.last) && this.repeats >= 1) return this.last === 'reposo' ? 'reposo2' : 'reposo';
    return this.random() < 0.55 ? 'reposo' : 'reposo2';
  }
}
