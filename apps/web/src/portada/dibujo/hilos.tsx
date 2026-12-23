type Point = [number, number];

/** Número parejo entre 0 y 1 que siempre sale igual: los hilos no cambian de lugar al recargar. */
const noise = (i: number, k: number): number => {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** Cuánto se aprietan los hilos a medio camino. */
const PINCH = 0.16;

/**
 * Un haz de hilos de fibra: entran abiertos, se juntan a medio camino y salen otra vez
 * abiertos. `spread` es cuánto se separan en cada punta. Tres llevan un pulso de luz.
 */
export function Hilos({ box, curve, spread, count = 16, class: cls }: { box: Point; curve: [Point, Point, Point, Point]; spread: Point; count?: number; class?: string }) {
  const [a, b, c, d] = curve;
  const strands = Array.from({ length: count }, (_, i) => {
    const t = (i / (count - 1)) * 2 - 1 + (noise(i, 1) - 0.5) * 0.12;
    const at = ([x, y]: Point, away: number): string => `${x} ${(y + t * away).toFixed(1)}`;
    return `M${at(a, spread[0])} C${at(b, spread[0] * PINCH)} ${at(c, spread[1] * PINCH)} ${at(d, spread[1])}`;
  });
  return (
    <svg class={`hilos ${cls ?? ''}`} viewBox={`0 0 ${box[0]} ${box[1]}`} preserveAspectRatio="xMidYMid slice" fill="none" stroke-linecap="round" aria-hidden="true">
      {strands.filter((_, i) => i % 4 === 1).map((s) => <path key={s} d={s} stroke="#33c6ff" stroke-width="16" opacity="0.070" />)}
      {strands.map((s, i) => <path key={s} d={s} stroke={noise(i, 2) > 0.62 ? '#ffffff' : noise(i, 3) > 0.35 ? '#33c6ff' : '#0e8df2'} stroke-width={(1 + noise(i, 4) * 2).toFixed(1)} opacity={(0.28 + noise(i, 5) * 0.55).toFixed(2)} />)}
      {[0.2, 0.52, 0.8].map((f, k) => <path key={f} class="pulso" d={strands[Math.floor(f * count)]} pathLength={100} stroke={k === 1 ? '#ffc800' : '#ffffff'} stroke-width="4" style={{ animationDelay: `${k * -2.3}s` }} />)}
    </svg>
  );
}
