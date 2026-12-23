import { Fragment } from 'preact';
import { useMemo } from 'preact/hooks';

/**
 * El fondo de ASI Network: azul profundo con hilos de fibra. Sigue la hora real de la
 * oficina, así que de día es azul vivo y de noche, marino casi negro.
 */

type Rgb = [number, number, number];
interface Light {
  h: number;
  /** El degradado de la pared, de la esquina oscura a la clara. */
  sky: [string, string, string, string];
  /** Detrás de Lucía en 3D: arriba, abajo y el resplandor que le separa el cabello del fondo. */
  back: [string, string, string];
  /** Cuánto brillan los hilos, de 0 a 1. */
  glow: number;
}

const NIGHT: Omit<Light, 'h'> = { sky: ['#040924', '#0a1444', '#0b1b5e', '#1237b8'], back: ['#081038', '#0b1b5e', '#1c56d6'], glow: 1 };
const DAY: Omit<Light, 'h'> = { sky: ['#0a1a6e', '#0f2aa8', '#1647e6', '#1a5cff'], back: ['#0f3fc4', '#0e8df2', '#8fdcff'], glow: 0.72 };

const STOPS: Light[] = [
  { h: 0, ...NIGHT },
  { h: 4.8, ...NIGHT },
  { h: 6, sky: ['#081250', '#0f2590', '#1548d0', '#0e8df2'], back: ['#123aa8', '#2f86e0', '#bfe4ff'], glow: 0.85 },
  { h: 8, ...DAY },
  { h: 16, ...DAY },
  { h: 17.7, sky: ['#091760', '#0e2596', '#1237d8', '#0e8df2'], back: ['#102f9e', '#1560d8', '#6cc4ff'], glow: 0.85 },
  { h: 18.7, sky: ['#060d36', '#0b1b5e', '#102c94', '#1450d0'], back: ['#0a1850', '#123a9c', '#2f86e8'], glow: 0.95 },
  { h: 20, ...NIGHT },
  { h: 24, ...NIGHT },
];

const rgb = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as Rgb;
const mix = (a: string, b: string, t: number): string => {
  const [x, y] = [rgb(a), rgb(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i]! - v) * t)).join(' ')})`;
};

export function lightAt(hour: number): Light {
  const i = Math.max(1, STOPS.findIndex((s) => s.h > hour));
  const a = STOPS[i - 1]!;
  const b = STOPS[i] ?? STOPS[STOPS.length - 1]!;
  const t = b.h === a.h ? 0 : (hour - a.h) / (b.h - a.h);
  return {
    h: hour,
    sky: a.sky.map((c, n) => mix(c, b.sky[n]!, t)) as Light['sky'],
    back: a.back.map((c, n) => mix(c, b.back[n]!, t)) as Light['back'],
    glow: a.glow + (b.glow - a.glow) * t,
  };
}

/** Los colores de la hora, para el CSS. */
export function skyVars(hour: number): Record<string, string | number> {
  const l = lightAt(hour);
  return { '--c1': l.sky[0], '--c2': l.sky[1], '--c3': l.sky[2], '--c4': l.sky[3], '--hilos': l.glow };
}

/* ─────────────── hilos de fibra ─────────────── */

interface Bundle {
  /** Dónde se juntan todos los hilos: ahí está la persona. */
  x: number;
  y: number;
  /** Cuánto sube el haz de lado a lado. */
  rise: number;
  /** Qué tanto se abre en las orillas. */
  open: number;
  sway: number;
}

const point = (n: number): string => n.toFixed(1);

// Sobra por los dos lados: el haz se corre junto con el círculo.
const [FROM, TO] = [-420, 1470];
const COUNT = 17;

/** La altura del hilo `i` en cada `x`: el 0 es el de más arriba. */
function strand(i: number, b: Bundle): (x: number) => number {
  const u = (i / (COUNT - 1)) * 2 - 1;
  const seed = (i * 0.618) % 1;
  return (x) => {
    const t = (x - b.x) / 1080;
    const far = Math.min(1, Math.abs(t) * 2.4);
    return b.y - Math.tanh(t * 2.1) * b.rise + u * (12 + b.open * Math.abs(t) ** 1.35) + Math.sin(x / 205 + seed * 5.1) * b.sway * far;
  };
}

/** Una curva que pasa por todos los puntos, sin esquinas. */
function curve(y: (x: number) => number): string {
  const p = Array.from({ length: 19 }, (_, i) => [FROM + i * 105, y(FROM + i * 105)] as const);
  let d = `M${point(p[0]![0])} ${point(p[0]![1])}`;
  for (let i = 0; i < p.length - 1; i++) {
    const [a, q, r, z] = [p[i - 1] ?? p[i]!, p[i]!, p[i + 1]!, p[i + 2] ?? p[i + 1]!];
    d += `C${point(q[0] + (r[0] - a[0]) / 6)} ${point(q[1] + (r[1] - a[1]) / 6)} ${point(r[0] - (z[0] - q[0]) / 6)} ${point(r[1] - (z[1] - q[1]) / 6)} ${point(r[0])} ${point(r[1])}`;
  }
  return d;
}

const bundle = (b: Bundle) => Array.from({ length: COUNT }, (_, i) => ({ d: curve(strand(i, b)), i }));

/** Por estos hilos corre la luz: cuál, cada cuántos segundos y cuándo sale. Cruza en una parte de ese tiempo y descansa el resto. */
const LIGHTS = [[2, 34, -3], [5, 26, -14], [8, 38, -27], [10, 29, -22], [13, 42, -9], [15, 31, -8]] as const;
const CROSSES = 0.38;
/** Largo de la luz, en las mismas unidades del dibujo. En el CSS, `--k`. */
const LONG = 130;

/**
 * Cada luz es un trocito que el navegador solo cambia de lugar, sin repintar nada. Animar el
 * trazo repintaba la pantalla entera y, sin tarjeta gráfica, la dejaba en 17 cuadros por segundo.
 */
function flights(name: string, b: Bundle, middle: number): string {
  return LIGHTS.map(([i]) => {
    const y = strand(i, b);
    const steps = Array.from({ length: 37 }, (_, n) => {
      const x = FROM + LONG + (n / 36) * (TO - FROM - LONG);
      // De la cola a la cabeza: así las dos puntas van siempre sobre el hilo.
      const turn = Math.atan2(y(x) - y(x - LONG), LONG);
      // Al llegar a la otra orilla se queda ahí hasta que le vuelve a tocar.
      return `${((n / 36) * CROSSES * 100).toFixed(2)}%${n === 36 ? ',100%' : ''}{transform:translate(calc(var(--k)*${point(x - 540)}),calc(var(--k)*${point(y(x) - middle)})) rotate(${turn.toFixed(4)}rad)}`;
    });
    return `@keyframes ${name}-${i}{${steps.join('')}}`;
  }).join('');
}

function Fibers({ name, box, strands }: { name: string; box: string; strands: ReturnType<typeof bundle> }) {
  return (
    <div class="hilos" aria-hidden="true">
      <svg viewBox={box} preserveAspectRatio="xMidYMid slice" fill="none" stroke-linecap="round">
        {strands.map(({ d, i }) => {
          const bright = i % 3 === 1;
          return (
            <Fragment key={i}>
              {bright && <path d={d} stroke="var(--cian)" stroke-width="26" opacity=".08" />}
              {bright && <path d={d} stroke="var(--cian)" stroke-width="9" opacity=".22" />}
              <path d={d} stroke={bright ? '#c9f1ff' : 'var(--cian)'} stroke-width={bright ? 3.2 : 1.7} opacity={bright ? 0.9 : 0.34 + (i % 4) * 0.09} />
            </Fragment>
          );
        })}
      </svg>
      {LIGHTS.map(([i, every, start]) => <i key={i} class="luz" style={{ '--vuelo': `${name}-${i}`, '--cada': `${every}s`, '--sale': `${start}s` }} />)}
    </div>
  );
}

const WALL: Bundle = { x: 454, y: 884, rise: 440, open: 620, sway: 34 };
const CABLE: Bundle = { x: 540, y: 0, rise: 34, open: 560, sway: 30 };
const [wall, cable] = [bundle(WALL), bundle(CABLE)];
document.head.append(Object.assign(document.createElement('style'), { textContent: flights('pared', WALL, 960) + flights('cable', CABLE, 0) }));

/** La pared: el degradado lo pone el CSS con `skyVars`. */
export const Sky = () => <Fibers name="pared" box="0 0 1080 1920" strands={wall} />;

/** El haz que cruza las dos hojas que se cierran: cada hoja dibuja su mitad, y al juntarse el hilo queda entero. */
export const Cable = () => <Fibers name="cable" box="0 -640 1080 1280" strands={cable} />;

/* ─────────────── el punto de la i y sus ondas ─────────────── */

const arc = (r: number, deg: number): string => {
  const a = (deg * Math.PI) / 180;
  const [x, y] = [point(r * Math.cos(a)), point(r * Math.sin(a))];
  return `M${x} -${y}A${r} ${r} 0 0 1 ${x} ${y}`;
};

/**
 * El aro (o el punto lleno) y las dos ondas del logo. El centro es 0,0 y el radio del punto, 100.
 * Las ondas nunca se apagan, como en el logo: lo que late es un eco de luz que sale de ellas.
 */
export function Signal({ solid = false, class: cls }: { solid?: boolean; class: string }) {
  return (
    <svg class={cls} viewBox="-100 -100 200 200" aria-hidden="true">
      <g fill="none" stroke="var(--amarillo)" stroke-linecap="round">
        {solid ? <circle r="100" fill="var(--amarillo)" stroke="none" /> : <circle r="106" stroke-width="5" />}
        <path class="eco" d={arc(solid ? 222 : 163, 33)} stroke="#8fe3ff" stroke-width={solid ? 10 : 4} />
        <path class="onda onda-1" d={arc(solid ? 158 : 132, 45)} stroke-width={solid ? 21 : 9} />
        <path class="onda onda-2" d={arc(solid ? 218 : 160, 47)} stroke-width={solid ? 21 : 9} />
      </g>
    </svg>
  );
}

/* ─────────────── detrás de Lucía en 3D ─────────────── */

/** Sobrio y desenfocado: el protagonismo es de quien atiende. Con un rostro realista no se ve. */
export function Scene({ hour }: { hour: number }) {
  const l = useMemo(() => lightAt(hour), [Math.round(hour * 20)]);
  const strands = useMemo(() => bundle({ x: 540, y: 760, rise: 250, open: 900, sway: 40 }), []);
  return (
    <svg class="paisaje" viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="fondo-asi" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stop-color={l.back[0]} />
          <stop offset="1" stop-color={l.back[1]} />
        </linearGradient>
        <radialGradient id="halo-asi">
          <stop offset="0" stop-color={l.back[2]} stop-opacity=".95" />
          <stop offset=".55" stop-color={l.back[2]} stop-opacity=".42" />
          <stop offset="1" stop-color={l.back[2]} stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1920" fill="url(#fondo-asi)" />
      <ellipse cx="540" cy="800" rx="820" ry="900" fill="url(#halo-asi)" />
      <g fill="none" stroke="#fff" stroke-linecap="round" opacity={0.2 + l.glow * 0.25}>
        {strands.map(({ d, i }) => <path key={i} d={d} stroke-width={i % 4 === 1 ? 9 : 3} opacity={i % 4 === 1 ? 0.55 : 0.4} />)}
      </g>
    </svg>
  );
}
