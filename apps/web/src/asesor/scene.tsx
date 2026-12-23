import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { KioskStatus } from '@ventanilla/core';

/**
 * Los dibujos de la consola. Todo parte del logo: la persona es el punto de la «i»
 * y de ahí salen las ondas. Un tótem sin nadie está callado; con alguien, transmite.
 */

export type KioskState = 'apagado' | 'solo' | 'gente' | 'lucia' | 'espera' | 'llamada';

export function kioskState(k: KioskStatus): KioskState {
  if (!k.online) return 'apagado';
  if (k.session === 'llamada') return 'llamada';
  if (k.session === 'espera') return 'espera';
  if (k.session === 'avatar' && k.present) return 'lucia';
  return k.present ? 'gente' : 'solo';
}

/** Un arco de `r` alrededor de (0, 0), abierto hacia la derecha como los del logo. */
const arc = (r: number, degrees: number): string => {
  const a = (degrees * Math.PI) / 180;
  const [x, y] = [r * Math.cos(a), r * Math.sin(a)].map((n) => Math.round(n * 10) / 10);
  return `M${x} ${-y!}A${r} ${r} 0 0 1 ${x} ${y}`;
};

/* ───────── hilos de fibra ───────── */

const HILOS = [...Array(13)].map((_, i) => {
  const t = i / 12 - 0.5;
  // Un desorden fijo: hilos parejos parecen un pentagrama.
  const loose = Math.sin(i * 2.4) * 30;
  const n = Math.round;
  return `M-60 ${n(740 + t * 460)}C200 ${n(720 + t * 300 + loose)} 360 ${n(520 + t * 90)} 600 ${n(452 + t * 52)}S1010 ${n(330 + t * 260 - loose)} 1260 ${n(90 + t * 520)}`;
});

/** Luz que cruza el fondo. `suave` va sobre claro; `luz`, sobre azul; `blanco`, sobre amarillo. */
export function Fibers({ tone = 'luz' }: { tone?: 'luz' | 'suave' | 'blanco' }) {
  const id = useId();
  return (
    <svg class={`hilos hilos-${tone}`} viewBox="0 0 1200 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="1200" y1="0" y2="0">
          <stop offset="0" stop-color="var(--hilo-1)" stop-opacity="0" />
          <stop offset=".26" stop-color="var(--hilo-1)" stop-opacity=".75" />
          <stop offset=".52" stop-color="var(--hilo-2)" />
          <stop offset=".78" stop-color="var(--hilo-1)" stop-opacity=".7" />
          <stop offset="1" stop-color="var(--hilo-1)" stop-opacity="0" />
        </linearGradient>
      </defs>
      {tone === 'luz' && <g class="hilos-brillo" stroke={`url(#${id})`}>{HILOS.filter((_, i) => i % 3 === 0).map((d) => <path key={d} d={d} />)}</g>}
      <g stroke={`url(#${id})`}>{HILOS.map((d, i) => <path key={d} d={d} stroke-width={[1.2, 2.4, 1.6][i % 3]} opacity={[0.55, 0.9, 0.7][i % 3]} />)}</g>
      {tone !== 'blanco' && <g class="hilos-pulso">{[1, 6, 10].map((i) => <path key={i} d={HILOS[i]} pathLength={100} />)}</g>}
    </svg>
  );
}

/* ───────── el punto de la i ───────── */

/** Alguien dentro del punto, con las ondas del logo. El tamaño lo pone `--d`. */
export function Dot({ children, waves = 'vivas', class: cls = '' }: { children?: ComponentChildren; waves?: 'vivas' | 'apagadas' | 'no'; class?: string }) {
  return (
    <div class={`punto ${cls}`} data-ondas={waves}>
      <div class="punto-cara">{children}</div>
      {waves !== 'no' && (
        <svg class="punto-ondas" viewBox="0 -170 214 340" aria-hidden="true">
          <path d={arc(148, 44.7)} />
          <path d={arc(200, 48.7)} />
        </svg>
      )}
    </div>
  );
}

/** Quien atiende: polo marino de ASI y diadema. */
export function Operator() {
  const id = useId();
  return (
    <svg viewBox="0 0 400 400" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#eef3ff" />
          <stop offset="1" stop-color="#a9c6ff" />
        </linearGradient>
        <clipPath id={`${id}c`}><path d="M145 158c0-46 23-72 55-72s55 26 55 72c0 44-23 82-55 82s-55-38-55-82z" /></clipPath>
      </defs>
      <path d="M0 0h400v400H0z" fill={`url(#${id})`} />
      <path d="M250 0h150v400H60z" fill="#fff" opacity=".28" />
      {/* cuello y polo */}
      <path d="M173 212h54v58c0 18-12 32-27 32s-27-14-27-32z" fill="#a96c42" />
      <path d="M173 238c10 12 44 12 54 0v16c-12 14-42 14-54 0z" fill="#8f5733" />
      <path d="M40 410c0-84 42-116 124-138l36 40 36-40c82 22 124 54 124 138z" fill="var(--marino)" />
      <path d="M200 312v98h160c0-84-42-116-124-138z" fill="var(--noche)" opacity=".34" />
      <path d="M173 262h54l-27 50z" fill="#a96c42" />
      <path d="M173 262l27 50-31 25-23-55c5-8 15-15 27-20z" fill="#17308f" />
      <path d="M227 262l-27 50 31 25 23-55c-5-8-15-15-27-20z" fill="#142a80" />
      <path d="M146 282l23 55 31-25 31 25 23-55" fill="none" stroke="var(--amarillo)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" />
      <path d="M200 314v70" stroke="var(--noche)" stroke-width="3" opacity=".6" />
      <circle cx="207" cy="338" r="3" fill="#fff" opacity=".8" />
      <circle cx="207" cy="362" r="3" fill="#fff" opacity=".8" />
      <g fill="none" stroke="var(--amarillo)" stroke-width="3.600" stroke-linecap="round">
        <circle cx="268" cy="326" r="6.500" fill="var(--amarillo)" stroke="none" />
        <path d={arc(16, 44.7)} transform="translate(268 326)" />
        <path d={arc(25, 48.7)} transform="translate(268 326)" />
      </g>
      {/* cara */}
      <circle cx="144" cy="168" r="13" fill="#b87b4f" />
      <circle cx="256" cy="168" r="13" fill="#b87b4f" />
      <path d="M145 158c0-46 23-72 55-72s55 26 55 72c0 44-23 82-55 82s-55-38-55-82z" fill="#c98c5e" />
      <g clip-path={`url(#${id}c)`}>
        <path d="M218 80h50v170h-68c26-22 34-100 18-170z" fill="#b87b4f" opacity=".5" />
        <ellipse cx="168" cy="192" rx="12" ry="8" fill="#e08e6a" opacity=".5" />
        <ellipse cx="232" cy="192" rx="12" ry="8" fill="#e08e6a" opacity=".5" />
      </g>
      <path d="M141 164c-9-60 16-96 62-96 42 0 66 32 56 96-5-20-10-32-20-42-26 10-56 8-74-6-12 12-19 26-24 48z" fill="#191c33" />
      <path d="M166 146c6-5 16-6 22-2M212 144c6-4 16-3 22 2" fill="none" stroke="#191c33" stroke-width="5" stroke-linecap="round" />
      <ellipse cx="177" cy="164" rx="5.500" ry="6.500" fill="#191c33" />
      <ellipse cx="223" cy="164" rx="5.500" ry="6.500" fill="#191c33" />
      <circle cx="179" cy="161.500" r="1.800" fill="#fff" />
      <circle cx="225" cy="161.500" r="1.800" fill="#fff" />
      <path d="M200 168c-3 8-6 14-5 17 2 3 7 3 10 1" fill="none" stroke="#9a5f39" stroke-width="3.500" stroke-linecap="round" />
      <path d="M177 201c12 5 34 5 46 0-3 15-12 23-23 23s-20-8-23-23z" fill="#fff" />
      <path d="M176 200c12 6 36 6 48 0" fill="none" stroke="#8a4a35" stroke-width="3" stroke-linecap="round" />
      {/* diadema */}
      <path d="M137 156c-4-60 20-96 63-96s67 36 63 96" fill="none" stroke="var(--amarillo)" stroke-width="10" stroke-linecap="round" />
      <rect x="122" y="146" width="24" height="46" rx="11" fill="var(--amarillo)" />
      <rect x="254" y="146" width="24" height="46" rx="11" fill="var(--amarillo)" />
      <path d="M134 190c2 26 14 38 36 38" fill="none" stroke="var(--marino)" stroke-width="5" stroke-linecap="round" />
      <rect x="166" y="222" width="20" height="12" rx="6" fill="var(--marino)" />
    </svg>
  );
}

/* ───────── tótems ───────── */

const Smile = () => (
  <>
    <circle cx="-3.400" cy="1" r="1.050" fill="#191c33" />
    <circle cx="3.400" cy="1" r="1.050" fill="#191c33" />
    <path d="M-3 5.200c1.500 1.700 4.500 1.700 6 0" fill="none" stroke="#7d3f2c" stroke-width="1.200" stroke-linecap="round" />
  </>
);
function Lucia() {
  return (
    <>
      <path d="M-14.500 6c-3-27 32-27 29 0l2 17h-33z" fill="#2c1b20" />
      <path d="M-21 32c0-13 9-18 21-18s21 5 21 18z" fill="var(--marino)" />
      <path d="M-4 6h8v8a4 4 0 0 1-8 0z" fill="#b0764c" />
      <ellipse rx="8.800" ry="10.500" cy="0" fill="#cf9566" />
      <path d="M-9.500 1c-2-16 21-17 19 0-2-6-5-8-8-9-3 4-8 5-11 9z" fill="#2c1b20" />
      <Smile />
    </>
  );
}
function Headset() {
  return (
    <>
      <path d="M-21 32c0-13 9-18 21-18s21 5 21 18z" fill="var(--marino)" />
      <path d="M-6 13.500 0 21l6-7.500" fill="none" stroke="var(--amarillo)" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M-4 6h8v8a4 4 0 0 1-8 0z" fill="#a96c42" />
      <ellipse rx="9" ry="10.500" cy="0" fill="#c98c5e" />
      <path d="M-9.500-1c-2-15 21-15 19 0-2-5-4-6-6-7-4 2-9 2-13 7z" fill="#191c33" />
      <Smile />
      <path d="M-10.500 0c-2-18 23-18 21 0" fill="none" stroke="var(--amarillo)" stroke-width="2.600" />
      <rect x="-13" y="-2" width="5" height="9" rx="2.500" fill="var(--amarillo)" />
      <path d="M-10.500 6c1 5 3 6 7 6" fill="none" stroke="var(--marino)" stroke-width="1.800" stroke-linecap="round" />
    </>
  );
}

/** Quien llega al tótem, de espaldas: está mirando la pantalla. */
function Visitor({ kind, waving }: { kind: number; waving: boolean }) {
  const [shirt, sleeve, legs, skin] = ([
    ['#3f7bff', '#2f66e6', '#26304f', '#b87b4f'],
    ['#f7f9ff', '#dfe7fb', 'var(--azul)', '#cf9566'],
    ['#ffffff', '#dfe7fb', '#33406b', '#a96c42'],
  ] as const)[kind]!;
  return (
    <g class="totem-gente">
      <ellipse cy="235" rx="30" ry="4" fill="rgb(11 27 94 / 0.16)" />
      <path d={waving ? 'M17 120c13-6 17-20 18-37' : 'M17 122c10 12 18 12 28 1'} fill="none" stroke={skin} stroke-width="9" stroke-linecap="round" class={waving ? 'totem-saludo' : undefined} />
      <path d="M-14 172h12.500v56a4 4 0 0 1-4 4H-12a4 4 0 0 1-4-4zM1.500 172H14l2 56a4 4 0 0 1-4 4H5.500a4 4 0 0 1-4-4z" fill={kind === 1 ? skin : legs} />
      <path d="M-17 228h14.500v7H-20a3 3 0 0 1 3-7zM2.500 228H17a3 3 0 0 1 3 7H2.500z" fill="#141a33" />
      <path d="M-19 119c0-10 7-16 15-16h8c8 0 15 6 15 16v55c0 4-3 7-7 7h-24c-4 0-7-3-7-7z" fill={shirt} />
      {kind === 1 && <path d="M-19 160h38l6 45c-14 7-36 7-50 0z" fill={legs} />}
      <path d="M-18 121c-7 14-8 26-6 41" fill="none" stroke={sleeve} stroke-width="9.500" stroke-linecap="round" />
      <path d="M-24 158v8" stroke={skin} stroke-width="8" stroke-linecap="round" />
      <path d="M-5.500 92h11v13c-3 3-8 3-11 0z" fill={skin} />
      <circle cy="83" r="14.500" fill={skin} />
      {kind === 0 && (
        <>
          <circle cx="-14" cy="86" r="3.200" fill={skin} />
          <circle cx="14" cy="86" r="3.200" fill={skin} />
          <path d="M-13 80h26v5c0 5-5 8-13 8s-13-3-13-8z" fill="#dfe3ec" />
          <path d="M-13 78c-1-13 2-19 7-19 3 0 4 2 6 2s3-2 6-2c5 0 8 6 7 19z" fill="#f6ecd2" />
          <path d="M-13.300 71h26.600l.2 6h-27z" fill="var(--marino)" />
          <ellipse cy="79" rx="27" ry="5.500" fill="#fff6df" />
          <path d="M-27 79a27 5.500 0 0 0 54 0c-10 4-44 4-54 0z" fill="#e2d3ab" />
        </>
      )}
      {kind === 1 && (
        <>
          <path d="M-15.500 84c0-10 6-17 15.500-17s15.500 7 15.500 17c0 11-7 16-15.500 16s-15.500-5-15.500-16z" fill="#3a2530" />
          <circle cy="65" r="8.500" fill="#3a2530" />
          <path d="M-8 71.500c5 2.500 11 2.500 16 0" fill="none" stroke="var(--cian)" stroke-width="3" stroke-linecap="round" />
        </>
      )}
      {kind === 2 && (
        <>
          <path d="M-14 84h28c1 7-3 12-6 12H-8c-3 0-7-5-6-12z" fill="#191c33" />
          <path d="M-15.500 85c-1-13 6-19 15.500-19 9 0 16 6 15.500 17l11-1c2 3 0 5-2 5z" fill="var(--azul)" />
          <rect x="-14" y="112" width="28" height="42" rx="9" fill="var(--marino)" />
          <path d="M-8 138h16" stroke="var(--amarillo)" stroke-width="3" stroke-linecap="round" />
        </>
      )}
    </g>
  );
}

/**
 * El tótem es la «i» de ASI: el cuerpo es el palo y en la pantalla va el punto.
 * `grande` es el dibujo de cuando alguien espera: sus ondas llegan hasta la orilla.
 */
export function Kiosk({ state, index = 0, grande = false }: { state: KioskState | 'vacio'; index?: number; grande?: boolean }) {
  const id = useId();
  const off = state === 'apagado';
  const people = state === 'gente' || state === 'lucia' || state === 'espera' || state === 'llamada';
  const talks = state === 'lucia' || state === 'espera' || state === 'llamada';
  if (state === 'vacio') {
    return (
      <svg class="totem totem-vacio" viewBox="0 0 240 240" aria-hidden="true">
        <g fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="7 8" stroke-linecap="round">
          <rect x="82" y="8" width="76" height="220" rx="16" />
          <circle cx="120" cy="60" r="24" />
        </g>
      </svg>
    );
  }
  return (
    <svg class={`totem totem-${state} ${grande ? 'totem-grande' : ''}`} viewBox={grande ? '26 0 206 240' : '0 0 240 240'} preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#1a5cff" /><stop offset="1" stop-color="#0d1f86" /></linearGradient>
        <linearGradient id={`${id}b`} x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#1c3392" /><stop offset=".22" stop-color="#0b1b5e" /><stop offset="1" stop-color="#0a1444" /></linearGradient>
        <clipPath id={`${id}c`}><circle r="24" /></clipPath>
      </defs>
      <g transform={`translate(${people ? 140 : 120} 0)`}>
        {talks && (
          <g class="totem-ondas" transform="translate(0 60)">
            {(grande ? [58, 84, 112] : [58, 80]).map((r, i) => <path key={r} d={arc(r, 44.7 + i * 3)} style={{ animationDelay: `${i * 0.16}s` }} />)}
          </g>
        )}
        <ellipse cy="235" rx="52" ry="4" fill="rgb(11 27 94 / 0.16)" />
        <rect x="-44" y="225" width="88" height="10" rx="5" fill={off ? '#76809b' : 'var(--noche)'} />
        <rect x="-38" y="6" width="76" height="222" rx="16" fill={off ? '#8d97b0' : `url(#${id}b)`} />
        <rect x="-32" y="12" width="64" height="142" rx="11" fill={off ? '#3c4562' : `url(#${id}p)`} />
        {off ? (
          <g transform="translate(0 74)" fill="none" stroke="#a9b2c9" stroke-width="4" stroke-linecap="round">
            <path d="M-15-3a22 22 0 0 1 30 0M-8 6a12 12 0 0 1 16 0M-15-14l30 32" /><circle cy="14" r="1.500" fill="#a9b2c9" />
          </g>
        ) : (
          <>
            <path d="M-32 104c22-8 38-34 64-38M-32 116c26-10 40-38 64-44" fill="none" stroke="var(--cian)" stroke-width="1.300" opacity=".6" />
            <g transform="translate(0 60)">
              <circle r="24" fill="#dfe9ff" />
              <g clip-path={`url(#${id}c)`}><g transform="translate(0 -1)">{state === 'llamada' ? <Headset /> : <Lucia />}</g></g>
              <circle r="25" fill="none" stroke="var(--amarillo)" stroke-width="4" />
            </g>
            <rect x="-23" y="100" width="46" height="13" rx="6.500" fill="var(--amarillo)" />
            <rect x="-23" y="118" width="46" height="13" rx="6.500" fill="#fff" />
            <rect x="-12" y="138" width="24" height="4" rx="2" fill="#fff" opacity=".45" />
          </>
        )}
        {/* lector de tarjetas */}
        <rect x="-16" y="166" width="32" height="42" rx="7" fill={off ? '#5f6a86' : '#050b2b'} />
        <rect x="-11" y="171" width="22" height="12" rx="3" fill={off ? '#76809b' : 'var(--cian)'} />
        <path d="M-9 191h4M-2 191h4M5 191h4M-9 199h4M-2 199h4M5 199h4" stroke={off ? '#8d97b0' : '#8fa3e6'} stroke-width="3" stroke-linecap="round" />
      </g>
      {people && <g transform="translate(60 0)"><Visitor kind={index % 3} waving={state === 'espera'} /></g>}
    </svg>
  );
}
