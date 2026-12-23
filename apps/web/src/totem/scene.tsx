import { useMemo } from 'preact/hooks';

/** El paisaje detrás de Lucía sigue la hora real: cerros del occidente, del alba a la noche. */

type Rgb = [number, number, number];
interface Light { h: number; sky: string; low: string; far: string; mid: string; near: string; wall: string; base: string; orb: string; glow: number }

const STOPS: Light[] = [
  { h: 0, sky: '#0a1538', low: '#26386e', far: '#1f2f5f', mid: '#172650', near: '#0f1b3c', wall: '#172e7a', base: '#6d2417', orb: '#f3f0dc', glow: 1 },
  { h: 4.8, sky: '#12204c', low: '#5a5a8c', far: '#38457a', mid: '#253766', near: '#16264c', wall: '#1a3388', base: '#7a2a1a', orb: '#f3f0dc', glow: 1 },
  { h: 6, sky: '#6f9bd1', low: '#ffd3a1', far: '#8b9cc4', mid: '#5f7fa0', near: '#3c6464', wall: '#2345b0', base: '#a93c24', orb: '#fff1c9', glow: 0.4 },
  { h: 8.5, sky: '#5fa8e0', low: '#dff0f4', far: '#8fb4cc', mid: '#5d9291', near: '#357058', wall: '#2247b8', base: '#b83f26', orb: '#fff7dc', glow: 0 },
  { h: 12.5, sky: '#3f97de', low: '#cfeaf6', far: '#86b3cf', mid: '#508e88', near: '#2c6c50', wall: '#234bc0', base: '#bd4228', orb: '#fffbe8', glow: 0 },
  { h: 16.3, sky: '#5a9fd6', low: '#fbe6bb', far: '#94aac4', mid: '#5d8a80', near: '#356a4e', wall: '#2246b2', base: '#b83d24', orb: '#ffe9a8', glow: 0 },
  { h: 17.7, sky: '#7a83bd', low: '#ffb27a', far: '#8d7fa6', mid: '#5c6488', near: '#374c5e', wall: '#2040a0', base: '#a63620', orb: '#ffc766', glow: 0.5 },
  { h: 18.7, sky: '#2f3f7e', low: '#c98a94', far: '#5a5686', mid: '#374570', near: '#1f3050', wall: '#1b378e', base: '#8a2d1b', orb: '#f3f0dc', glow: 0.9 },
  { h: 20, sky: '#0a1538', low: '#26386e', far: '#1f2f5f', mid: '#172650', near: '#0f1b3c', wall: '#172e7a', base: '#6d2417', orb: '#f3f0dc', glow: 1 },
  { h: 24, sky: '#0a1538', low: '#26386e', far: '#1f2f5f', mid: '#172650', near: '#0f1b3c', wall: '#172e7a', base: '#6d2417', orb: '#f3f0dc', glow: 1 },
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
  const c = (k: 'sky' | 'low' | 'far' | 'mid' | 'near' | 'wall' | 'base' | 'orb') => mix(a[k], b[k], t);
  return { h: hour, sky: c('sky'), low: c('low'), far: c('far'), mid: c('mid'), near: c('near'), wall: c('wall'), base: c('base'), orb: c('orb'), glow: a.glow + (b.glow - a.glow) * t };
}

const PINES = [[60, 1010, 1.2], [128, 1040, 0.9], [190, 1002, 1.35], [262, 1046, 1], [846, 1012, 1.25], [918, 1040, 0.95], [980, 996, 1.45], [1050, 1034, 1.1]] as const;
const HOUSES = [[330, 962, 74, '#f2efe6'], [414, 976, 58, '#e8b04a'], [642, 968, 66, '#7fa6d8'], [716, 958, 80, '#f2efe6'], [488, 984, 52, '#d98c6a']] as const;
const STARS = Array.from({ length: 46 }, (_, i) => [(i * 397) % 1080, (i * 211) % 620, 1.2 + ((i * 7) % 5) * 0.45] as const);

export function Scene({ hour }: { hour: number }) {
  const l = useMemo(() => lightAt(hour), [Math.round(hour * 20)]);
  const day = hour >= 5.6 && hour < 18.3;
  const t = day ? (hour - 5.6) / 12.7 : ((hour + (hour < 12 ? 24 : 0)) - 18.3) / 11.3;
  // El sol y la luna pasan a los lados: en el centro quedarían detrás de la cabeza de quien atiende.
  const ox = 540 + (t < 0.5 ? -1 : 1) * (250 + Math.abs(t - 0.5) * 340);
  const oy = 640 - Math.sin(Math.PI * t) * 470;
  return (
    <svg class="paisaje" viewBox="0 0 1080 1920" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      <defs>
        <linearGradient id="cielo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color={l.sky} />
          <stop offset="1" stop-color={l.low} />
        </linearGradient>
        <radialGradient id="halo">
          <stop offset="0" stop-color={l.orb} stop-opacity=".55" />
          <stop offset="1" stop-color={l.orb} stop-opacity="0" />
        </radialGradient>
      </defs>
      <rect width="1080" height="1000" fill="url(#cielo)" />
      {l.glow > 0.55 && STARS.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#fff" opacity={(l.glow - 0.55) * 1.6} />)}
      <circle cx={ox} cy={oy} r="230" fill="url(#halo)" />
      <circle cx={ox} cy={oy} r={day ? 58 : 44} fill={l.orb} />
      {day && (
        <g fill="#fff" opacity={0.75}>
          <path d="M96 330c10-40 62-52 92-24 26-34 92-30 108 14 34-6 62 14 62 40H70c-6-16 6-30 26-30z" />
          <path d="M742 214c8-30 46-40 68-18 20-26 70-22 82 12 26-4 46 10 46 30H722c-4-14 6-24 20-24z" opacity=".8" />
        </g>
      )}
      <path d="M0 790 120 690 214 742 352 604 470 706 566 650 690 742 806 628 930 720 1080 640V1100H0z" fill={l.far} />
      <path d="M0 880C120 800 236 846 330 806S560 868 664 822 900 792 1080 858V1200H0z" fill={l.mid} />
      {HOUSES.map(([x, y, w, c]) => (
        <g key={x}>
          <path d={`M${x} ${y}h${w}v60h-${w}z`} fill={c} opacity={1 - l.glow * 0.62} />
          <path d={`M${x - 7} ${y + 2}l${w / 2 + 7}-26 ${w / 2 + 7} 26z`} fill={l.base} />
          <path d={`M${x + w * 0.3} ${y + 14}h12v14h-12z`} fill={l.glow > 0.4 ? '#ffd27a' : '#31466b'} />
        </g>
      ))}
      <g opacity={1 - l.glow * 0.5}>
        <path d="M556 986v-76l26-30 26 30v76z" fill="#fbfaf4" />
        <path d="M578 912h8v22h-8zM582 862v18M576 869h12" stroke="#31466b" stroke-width="3" fill="#31466b" />
      </g>
      {PINES.map(([x, y, s]) => (
        <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0-150 26-92H14L38-46H22L48 6H7v26H-7V6h-41l26-52h-16l24-46h-12z" fill={l.near} stroke={l.mid} stroke-width="1.5" />
      ))}
      <path d="M0 1010C190 950 380 1016 560 990s360-30 520 24V1920H0z" fill={l.near} />
    </svg>
  );
}
