import { Asesor, Lucia } from './gente.tsx';
import { waves } from './totem.tsx';

const R = 172;
const [NEAR, FAR] = waves(R, 1.23, 1.45);

/** Quien atiende, dentro del punto. */
export const Turno = ({ night = false, class: cls }: { night?: boolean; class?: string }) => {
  const id = night ? 'turno-n' : 'turno-d';
  return (
    <svg class={cls} viewBox="-186 -200 450 400" aria-hidden="true">
      <defs>
        <clipPath id={id}><circle r={R - 1} /></clipPath>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stop-color={night ? '#1c48e0' : '#ffffff'} />
          <stop offset="1" stop-color={night ? '#33c6ff' : '#c4e2ff'} />
        </linearGradient>
      </defs>
      <circle r={R + 9} fill="#ffc800" />
      <circle r={R} fill={`url(#${id}f)`} />
      <g clip-path={`url(#${id})`}><g transform="translate(-24 -40) scale(1.300)">{night ? <Lucia saluda /> : <Asesor />}</g></g>
      <g fill="none" stroke="#ffc800" stroke-width="13" stroke-linecap="round"><path class="onda" d={NEAR} /><path class="onda" d={FAR} /></g>
    </svg>
  );
};
