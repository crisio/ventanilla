import type { ComponentChildren } from 'preact';
import { Logo } from '../../ui/logo.tsx';
import { Contactless } from '../../ui/icons.tsx';

/** Las dos ondas del logo alrededor de un punto de radio `r`, con el mismo arco de 45 y 49 grados. */
export const waves = (r: number, a = 1.25, b = 1.53): [string, string] => {
  const arc = (k: number, degrees: number): string => {
    const x = r * k * Math.cos((degrees * Math.PI) / 180);
    const y = r * k * Math.sin((degrees * Math.PI) / 180);
    return `M${x.toFixed(1)} ${(-y).toFixed(1)} A${(r * k).toFixed(1)} ${(r * k).toFixed(1)} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`;
  };
  return [arc(a, 45), arc(b, 49)];
};

const [NEAR, FAR] = waves(100, 1.23, 1.51);

/**
 * El tótem en reposo: el mismo mueble de la demostración, con marco marino, base blanca
 * y el lector a un lado. Al tocarlo se abre el de prueba.
 */
export function Totem({ href }: { href: string }) {
  return (
    <a class="totem" href={href} target="_blank" rel="noopener" aria-label="Abrir el tótem de prueba. En la pantalla, Lucía pregunta: ¿Le ayudo?">
      <div class="totem-marco" aria-hidden="true">
        <span class="totem-camara" />
        <div class="totem-pantalla">
          <div class="totem-lema"><Logo alto="21cqw" tone="claro" /><b>ME CONECTO</b></div>
          <div class="totem-punto">
            <svg viewBox="-100 -100 200 200"><path d={NEAR} /><path d={FAR} /></svg>
            <span><img src={`${import.meta.env.BASE_URL}humanos/lucia/retrato.webp`} alt="" width="765" height="1360" fetchpriority="high" /></span>
          </div>
          <p class="totem-ayudo">¿Le ayudo?</p>
          <p class="totem-acerquese">Acérquese o toque la pantalla</p>
        </div>
      </div>
      <div class="totem-base" aria-hidden="true"><Logo alto="54%" /></div>
      <div class="totem-pie" aria-hidden="true" />
      <div class="totem-lector" aria-hidden="true">
        <span><Contactless size="0.13em" /></span>
        {Array.from({ length: 12 }, (_, i) => <i key={i} />)}
      </div>
    </a>
  );
}

/** Marco de 9:16 sobre su base, como el de la demostración. */
const FRAME = { w: 166, h: 293 };
const BASE = 62;
const TOP = -BASE - FRAME.h;
const SCREEN = { x: -77, y: TOP + 10, w: 154, h: 275 };

/** Lo que sube del borde de abajo de la pantalla: la hoja blanca con su raya amarilla. */
export const HojaEnCalle = ({ children }: { children: ComponentChildren }) => (
  <g transform={`translate(0 ${SCREEN.y + SCREEN.h})`}>
    <rect x="-90" y="-66" width="180" height="90" rx="16" fill="#ffc800" />
    <rect x="-90" y="-61" width="180" height="90" rx="14" fill="#ffffff" />
    <text y="-20" text-anchor="middle" font-size="33" font-weight="800" letter-spacing="-1" fill="#0b1b5e">{children}</text>
  </g>
);

/**
 * El tótem visto en la calle. Origen: centro de la base, en el piso. En reposo, quien
 * atiende va dentro del punto; `open`, el punto ya se abrió y llena la pantalla.
 */
export function TotemEnCalle({ id, open = false, waving = false, reader = 'idle', footer, children }: { id: string; open?: boolean; waving?: boolean; reader?: 'idle' | 'charging'; footer?: ComponentChildren; children: ComponentChildren }) {
  const { x, y, w, h } = SCREEN;
  const face = y + 124;
  const [o1, o2] = waves(50, 1.24, 1.48);
  return (
    <g>
      <defs>
        <clipPath id={`${id}p`}><rect x={x} y={y} width={w} height={h} rx="5" /></clipPath>
        <clipPath id={`${id}c`}><circle cx="-14" cy={face} r="47" /></clipPath>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a1a6e" /><stop offset="0.550" stop-color="#1237c4" /><stop offset="1" stop-color="#1a5cff" /></linearGradient>
        <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef4ff" /><stop offset="1" stop-color="#9cc8fb" /></linearGradient>
        <linearGradient id={`${id}m`}><stop offset="0" stop-color="#22358c" /><stop offset="0.100" stop-color="#0a1444" /><stop offset="0.900" stop-color="#0a1444" /><stop offset="1" stop-color="#1f3288" /></linearGradient>
        <linearGradient id={`${id}b`}><stop offset="0" stop-color="#b3c1e4" /><stop offset="0.160" stop-color="#ffffff" /><stop offset="0.800" stop-color="#ffffff" /><stop offset="1" stop-color="#d3dcf1" /></linearGradient>
      </defs>
      <path d="M-112 12 L-84 -4 H92 L76 12z" fill="#0a1444" opacity="0.200" />
      <rect x="-69" y={-BASE - 4} width="138" height={BASE - 6} fill={`url(#${id}b)`} />
      <rect x="-69" y={-BASE} width="138" height="7" fill="#0b1b5e" opacity="0.200" />
      <rect x="-87" y="-13" width="174" height="14" rx="5" fill="#e6ecf9" />
      <rect x="-87" y="-6" width="174" height="7" rx="3" fill="#a9b8dc" />
      <svg x="-31" y={-BASE + 13} width="62" height="23"><Logo alto={23} /></svg>

      {/* lector de tarjetas, en su brazo, a la altura de la mano */}
      <path d="M80 -146 h14 v17 h-14z" fill="#1c2f82" />
      <rect x="89" y="-176" width="44" height="80" rx="9" fill={`url(#${id}m)`} />
      <rect x="95" y="-169" width="32" height="24" rx="4" fill={reader === 'charging' ? '#ffc800' : '#dbe6fb'} />
      <g stroke="#c3d0f2" stroke-width="4.500" stroke-linecap="round"><path d="M98.500 -134 h4 M109 -134 h4 M119.500 -134 h4 M98.500 -123 h4 M109 -123 h4 M119.500 -123 h4" /><path d="M98.500 -109 h4" stroke="#ff6b5e" /><path d="M109 -109 h4" stroke="#ffc800" /><path d="M119.500 -109 h4" stroke="#35c98b" /></g>

      <rect x={-FRAME.w / 2} y={TOP} width={FRAME.w} height={FRAME.h} rx="11" fill={`url(#${id}m)`} />
      <circle cy={TOP + 5} r="2" fill="#7f95e6" />
      <g clip-path={`url(#${id}p)`}>
        <rect x={x} y={y} width={w} height={h} fill={open ? `url(#${id}l)` : `url(#${id}f)`} />
        {open ? <g transform={waving ? `translate(-18 ${y + 96}) scale(0.780)` : `translate(-2 ${y + 92}) scale(0.860)`}>{children}</g> : (
          <>
            <svg x={x + 13} y={y + 11} width="79" height="29"><Logo alto={29} tone="claro" /></svg>
            <text x={x + 13} y={y + 53} font-size="12.400" font-weight="800" textLength="78" fill="#ffc800">ME CONECTO</text>
            <circle cx="-14" cy={face} r="51" fill="#ffc800" />
            <circle cx="-14" cy={face} r="47" fill={`url(#${id}l)`} />
            <g clip-path={`url(#${id}c)`}><g transform={`translate(-14 ${face}) scale(0.650)`}>{children}</g></g>
            <g transform={`translate(-14 ${face})`} fill="none" stroke="#ffc800" stroke-width="5" stroke-linecap="round"><path d={o1} /><path d={o2} /></g>
            <text x="0" y={y + 213} text-anchor="middle" font-size="25.500" font-weight="800" letter-spacing="-0.700" fill="#ffffff">¿Le ayudo?</text>
            <rect x="-61" y={y + 228} width="122" height="24" rx="12" fill="#ffc800" />
            <path d={`M-40 ${y + 240} h80`} stroke="#0b1b5e" stroke-width="5" stroke-linecap="round" />
          </>
        )}
        {footer}
      </g>
    </g>
  );
}
