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

/** El tótem en reposo, como se ve en la tienda. Al tocarlo se abre el de prueba. */
export function Totem({ href }: { href: string }) {
  return (
    <a class="totem" href={href} target="_blank" rel="noopener" aria-label="Abrir el tótem de prueba. En la pantalla, Lucía pregunta: ¿Le ayudo?">
      <div class="totem-cuerpo" aria-hidden="true">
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
        <div class="totem-mostrador">
          <span class="totem-lector"><i><Contactless size="100%" /></i><u /></span>
        </div>
      </div>
      <div class="totem-pie" aria-hidden="true" />
    </a>
  );
}

const BODY = { w: 176, h: 364 };

/**
 * El tótem visto en la calle. Origen: centro de la base, en el piso. En reposo, quien
 * atiende va dentro del punto; `open`, el punto ya se abrió y llena la pantalla.
 */
export function TotemEnCalle({ id, open = false, waving = false, reader = 'idle', footer, children }: { id: string; open?: boolean; waving?: boolean; reader?: 'idle' | 'charging'; footer?: ComponentChildren; children: ComponentChildren }) {
  const { w, h } = BODY;
  const p = { x: -w / 2 + 10, y: -h + 12, w: w - 20, h: 232 };
  const [o1, o2] = waves(51, 1.24, 1.5);
  return (
    <g>
      <defs>
        <clipPath id={`${id}p`}><rect x={p.x} y={p.y} width={p.w} height={p.h} rx="11" /></clipPath>
        <clipPath id={`${id}c`}><circle cx="-6" cy={p.y + 112} r="48" /></clipPath>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a1a6e" /><stop offset="0.550" stop-color="#1237c4" /><stop offset="1" stop-color="#1a5cff" /></linearGradient>
        <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef4ff" /><stop offset="1" stop-color="#9cc8fb" /></linearGradient>
      </defs>
      <path d={`M${-w / 2 - 30} 12 L${-w / 2 + 6} -4 H${w / 2 - 2} L${w / 2 - 22} 12z`} fill="#0a1444" opacity="0.200" />
      <path d="M-50 -92 h100 l8 88 h-116z" fill="#dfe6f7" />
      <path d="M-50 -92 h26 l-6 88 h-28z" fill="#b9c5e4" />
      <rect x="-66" y="-9" width="132" height="10" rx="4" fill="#0b1b5e" />
      <rect x={-w / 2} y={-h} width={w} height={h - 76} rx="18" fill="#ffffff" />
      <path d={`M${-w / 2 + 18} ${-h} h5 a13 13 0 0 0 -13 13 V-89 a13 13 0 0 0 13 13 h-5 a18 18 0 0 1 -18 -18 V${-h + 18} a18 18 0 0 1 18 -18z`} fill="#c3cdea" />
      <g clip-path={`url(#${id}p)`}>
        <rect x={p.x} y={p.y} width={p.w} height={p.h} fill={open ? `url(#${id}l)` : `url(#${id}f)`} />
        {open ? <g transform={waving ? `translate(-20 ${p.y + 82}) scale(0.740)` : `translate(-4 ${p.y + 86}) scale(0.820)`}>{children}</g> : (
          <>
            <svg x="-62" y={p.y + 14} width="73" height="27"><Logo alto={27} tone="claro" /></svg>
            <circle cx="-6" cy={p.y + 112} r="52" fill="#ffc800" />
            <circle cx="-6" cy={p.y + 112} r="48" fill={`url(#${id}l)`} />
            <g clip-path={`url(#${id}c)`}><g transform={`translate(-6 ${p.y + 112}) scale(0.660)`}>{children}</g></g>
            <g transform={`translate(-6 ${p.y + 112})`} fill="none" stroke="#ffc800" stroke-width="5" stroke-linecap="round"><path d={o1} /><path d={o2} /></g>
            <text x="0" y={p.y + 203} text-anchor="middle" font-size="25" font-weight="800" letter-spacing="-0.500" fill="#fff">¿Le ayudo?</text>
          </>
        )}
        {footer}
      </g>
      {/* lector de tarjetas, a la altura de la mano */}
      <g transform={`translate(${-w / 2 + 34} -118)`}>
        <path d="M-25 36 L-19 -8 q1 -6 7 -6 h26 q6 0 7 6 L25 36 q0 5 -5 5 h-40 q-5 0 -5 -5z" fill="#0a1444" />
        <rect x="-12" y="-7" width="26" height="17" rx="3" fill={reader === 'charging' ? '#ffc800' : '#5b74c9'} />
        <path d="M-9 19 h5 M-1 19 h5 M7 19 h5 M-10 28 h5 M-1 28 h5 M8 28 h5" stroke="#8fa3e6" stroke-width="4" stroke-linecap="round" />
      </g>
    </g>
  );
}
