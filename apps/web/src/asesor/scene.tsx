import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { KioskStatus } from '@ventanilla/core';
import { Logo } from '../ui/logo.tsx';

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
        <linearGradient id={`${id}d`}>
          <stop offset="0" stop-color="var(--hilo-1)" stop-opacity="0" />
          <stop offset=".7" stop-color="var(--hilo-1)" />
          <stop offset="1" stop-color="var(--hilo-2)" />
        </linearGradient>
      </defs>
      {tone === 'luz' && <g class="hilos-brillo" stroke={`url(#${id})`}>{HILOS.filter((_, i) => i % 3 === 0).map((d) => <path key={d} d={d} />)}</g>}
      <g stroke={`url(#${id})`}>{HILOS.map((d, i) => <path key={d} d={d} stroke-width={[1.2, 2.4, 1.6][i % 3]} opacity={[0.55, 0.9, 0.7][i % 3]} />)}</g>
      {/* Cada destello es una pieza que se desliza por su hilo: el navegador la mueve sin volver a pintar el fondo. */}
      {tone !== 'blanco' && (
        <g class="hilos-pulso" fill={`url(#${id}d)`}>
          {[1, 6, 10].map((i) => <path key={i} d="M-150 0C-90-1.400-40-2.200-2.200-2.200A2.200 2.200 0 0 1-2.200 2.200C-40 2.200-90 1.400-150 0z" style={{ offsetPath: `path('${HILOS[i]}')` }} />)}
        </g>
      )}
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

/** Quien atiende: polo marino de ASI y diadema. `bare`, sin el fondo. */
export function Operator({ bare = false }: { bare?: boolean } = {}) {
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
      {!bare && <path d="M0 0h400v400H0z" fill={`url(#${id})`} />}
      {!bare && <path d="M250 0h150v400H60z" fill="#fff" opacity=".28" />}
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

/** Lucía como en su foto: moño, saco azul y blusa blanca. Origen: centro de la cara. */
function Lucia() {
  return (
    <>
      <circle cx="11" cy="-55" r="17" fill="#2b1c1c" />
      <path d="M-13 22h26v42h-26z" fill="#b97f58" />
      <path d="M-24 60 0 122 24 60z" fill="#fff" />
      <path d="M-104 250C-106 134-84 92-24 62L0 128 24 62C84 92 106 134 104 250z" fill="#33508f" />
      <path d="M-104 250C-106 134-84 92-24 62l5 18c-30 38-42 100-38 170z" fill="#263d76" />
      <path d="M-24 62-46 86l17 10-7 9L0 152 36 105l-7-9 17-10L24 62 0 128z" fill="#4362a8" />
      <ellipse cx="-32" cy="3" rx="6.500" ry="10" fill="#b97f58" />
      <ellipse cx="32" cy="3" rx="6.500" ry="10" fill="#d59d76" />
      <path d="M-32-12c0-34 64-34 64 0C32 14 25 30 13 39 6 44-6 44-13 39-25 30-32 14-32-12z" fill="#d59d76" />
      <path d="M-32-12c0-18 8-26 20-27-8 27-7 57 10 81-5 0-8-1-11-3C-25 30-32 14-32-12z" fill="#b97f58" opacity=".5" />
      <path d="M-22-12c4-3.500 10-4.500 15-3M7-15c5-1.500 11-.5 15 3" fill="none" stroke="#2b1c1c" stroke-width="3.400" stroke-linecap="round" />
      <ellipse cx="-13" cy="-2" rx="3.600" ry="4.400" fill="#2b1c1c" />
      <ellipse cx="13" cy="-2" rx="3.600" ry="4.400" fill="#2b1c1c" />
      <path d="M1-1c4 8 4 11-2 12" fill="none" stroke="#b97f58" stroke-width="2.800" stroke-linecap="round" />
      <path d="M-14 20c5 1 9-1.500 14 .5 5-2 9 .5 14-.5-5 8-23 8-28 0z" fill="#c0665a" />
      <path d="M-16 18.500c4 3 27 3 32 0" fill="none" stroke="#8c3f38" stroke-width="2.200" stroke-linecap="round" />
      <path d="M-34 4C-45-42-22-60 4-58 34-59 45-34 34 4c0-15-5-27-19-37C-1-24-24-23-30-12c-2 6-4 10-4 16z" fill="#2b1c1c" />
      <path d="M-22-34c8-9 20-14 34-13M4-30c8-3 16-3 22 1" fill="none" stroke="#5a3d34" stroke-width="2.400" stroke-linecap="round" />
    </>
  );
}

/** Quien llega al tótem, de espaldas: está mirando la pantalla. */
function Visitor({ kind, waving }: { kind: number; waving: boolean }) {
  const [shirt, shade, legs, skin] = ([
    ['#ffffff', '#cfdaf0', '#43538c', '#a96c42'],
    ['#8fd3ff', '#64b6ee', '#1d3aa8', '#cf9566'],
    ['#3f7bff', '#2a5fdb', '#43538c', '#a96c42'],
  ] as const)[kind]!;
  return (
    <g class="totem-gente">
      <ellipse cy="235" rx="30" ry="4" fill="rgb(11 27 94 / 0.16)" />
      <g class={waving ? 'totem-saludo' : undefined} fill="none" stroke-linecap="round">
        <path d={waving ? 'M17 121c13-7 18-21 19-38' : 'M17 122c10 12 18 13 30 3'} stroke={skin} stroke-width="9" />
        <path d={waving ? 'M14 120c6-1.500 9.500-4 12.500-8' : 'M14 117c3 5 5.500 8.500 9 11.500'} stroke={shade} stroke-width="12.500" stroke-linecap="butt" />
      </g>
      <path d="M-14 172h12.500v56a4 4 0 0 1-4 4H-12a4 4 0 0 1-4-4zM1.500 172H14l2 56a4 4 0 0 1-4 4H5.500a4 4 0 0 1-4-4z" fill={kind === 1 ? skin : legs} />
      <path d="M-17 228h14.500v7H-20a3 3 0 0 1 3-7zM2.500 228H17a3 3 0 0 1 3 7H2.500z" fill="#141a33" />
      <path d="M-19 119c0-10 7-16 15-16h8c8 0 15 6 15 16v55c0 4-3 7-7 7h-24c-4 0-7-3-7-7z" fill={shirt} />
      <path d="M-19 119c0-10 7-16 15-16h4c-8 5-10 12-10 22v56h-2c-4 0-7-3-7-7z" fill={shade} />
      {kind === 1 && <path d="M-19 158h38l7 47c-14 7-38 7-52 0z" fill={legs} />}
      {/* brazo de este lado, con manga corta */}
      <path d="M-23 140v24" stroke={skin} stroke-width="8" stroke-linecap="round" />
      <path d="M-18 121c-4 8-5 14-5 22" fill="none" stroke={shade} stroke-width="11" stroke-linecap="round" />
      <path d="M-6 92H6l1.500 13c-4 4-11 4-15 0z" fill={skin} />
      {kind === 0 && (
        <>
          {/* cuello de la camisa y pliegue de la espalda */}
          <path d="M-9 104c5 4 13 4 18 0l2 4c-6 5-16 5-22 0z" fill="#fff" stroke={shade} stroke-width="1.200" />
          <path d="M-13 118c8 3 18 3 26 0M0 120v56" fill="none" stroke={shade} stroke-width="1.600" stroke-linecap="round" />
          {/* la cabeza: orejas, nuca y las canas que nacen bajo el sombrero */}
          <ellipse cx="-14" cy="87" rx="3" ry="4.500" fill={skin} />
          <ellipse cx="14" cy="87" rx="3" ry="4.500" fill={skin} />
          <path d="M-13.500 78h27v7c0 7-4 11.500-9 13v5h-9v-5c-5-1.500-9-6-9-13z" fill={skin} />
          <path d="M-13.500 78h7c-1 9 0 15 2 20-5-1.500-9-6-9-13z" fill="#965d38" />
          <path d="M-13 78h26c.5 4-.6 7-2.800 8.600-3 2.200-6.200 3.400-10.200 3.400s-7.200-1.200-10.200-3.400C-12.400 85-13.500 82-13 78z" fill="#d5dae5" />
          <path d="M-13 78h6.500c-.8 4-.2 8 1.600 11.300-2-.5-3.700-1.500-5.300-2.700C-12.400 85-13.500 82-13 78z" fill="#aeb6c7" />
          <path d="M-13 78c-1-13 2-19 7-19 3 0 4 2 6 2s3-2 6-2c5 0 8 6 7 19z" fill="#f6e7bd" />
          <path d="M-13 78c-1-13 2-19 7-19 1 0 2 .2 2.600.6C-7 64-8 70-7.500 78z" fill="#dcc588" />
          <path d="M-13.300 70c8 2.400 18.600 2.400 26.600 0l.2 8h-27z" fill="var(--marino)" />
          <path d="M-28 76c8 5 48 5 56 0 1 5-12 9.500-28 9.500S-29 81-28 76z" fill="#dcc588" />
          <path d="M-28 76c4-3 11-2 15 0 8 2 18 2 26 0 4-2 11-3 15 0-6 5-50 5-56 0z" fill="#f9eecb" />
        </>
      )}
      {kind === 1 && (
        <>
          <path d="M-9 104c5 4 13 4 18 0" fill="none" stroke={shade} stroke-width="2" stroke-linecap="round" />
          <path d="M-15 84c0-10 6-17.500 15-17.500S15 74 15 84c0 10-5 15.500-15 15.500S-15 94-15 84z" fill="#3a2530" />
          <path d="M0 68v30" stroke="#5d4350" stroke-width="1.300" />
          {/* trenza */}
          <path d="M-5 97h10l-1 9 1 8-1.500 8 .5 8-4 6-4-6 .5-8-1.500-8 1-8z" fill="#3a2530" />
          <path d="M-4 104l8 5M4 112l-8 5M-3.500 120l7 5" stroke="#6b4f5c" stroke-width="1.300" stroke-linecap="round" />
          <path d="M-3.500 130h7" stroke="var(--amarillo)" stroke-width="4" stroke-linecap="round" />
        </>
      )}
      {kind === 2 && (
        <>
          <ellipse cx="-14" cy="87" rx="3" ry="4.500" fill={skin} />
          <ellipse cx="14" cy="87" rx="3" ry="4.500" fill={skin} />
          <path d="M-13.500 80h27v6c0 8-5 14-13.500 14s-13.500-6-13.500-14z" fill={skin} />
          <path d="M-14 78h28v7c0 5-3 10-7 10H-7c-4 0-7-5-7-10z" fill="#191c33" />
          <path d="M-15 82c-1-11 5-16.500 15-16.500S16 71 15 82c-8 2.500-22 2.500-30 0z" fill="var(--marino)" />
          <path d="M-6 82c0-7 12-7 12 0z" fill="#191c33" />
          <path d="M-6 82.800h12" stroke="var(--amarillo)" stroke-width="2" />
          <path d="M-13 106v14M13 106v14" stroke="var(--noche)" stroke-width="4" />
          <rect x="-14" y="112" width="28" height="44" rx="9" fill="var(--marino)" />
          <path d="M-9 138H9" stroke="var(--amarillo)" stroke-width="3" stroke-linecap="round" />
        </>
      )}
    </g>
  );
}

/** Lo que mide el tótem del dibujo. La pantalla es de 9 por 16, como la de verdad. */
const SCREEN = { x: -48.5, y: 18, w: 97, h: 172 };

/** La pantalla en reposo: el logo, Lucía dentro del punto y la invitación. */
const Resting = ({ id }: { id: string }) => (
  <>
    <rect {...rect(SCREEN)} fill={`url(#${id}p)`} />
    <path d="M-49 142C-16 132 8 84 49 62M-49 152C-14 136 12 100 49 78M-49 132C-20 126 6 76 49 48" fill="none" stroke="var(--cian)" stroke-width="1" opacity=".55" />
    <svg x="-41" y="25" width="54" height="20"><Logo alto="100%" tone="claro" /></svg>
    <g transform="translate(-9 95)">
      <circle r="33" fill="#cfe0ff" />
      <g clip-path={`url(#${id}c)`}><g transform="translate(0 2) scale(.5)"><Lucia /></g></g>
      <g fill="none" stroke="var(--amarillo)" stroke-width="3.400" stroke-linecap="round"><circle r="33" /><path d={arc(42, 44.7)} /><path d={arc(51.500, 48.7)} /></g>
    </g>
    <text y="148.500" text-anchor="middle" font-size="14.500" font-weight="800" letter-spacing="-.6" fill="#fff">¿Le ayudo?</text>
    <rect x="-41" y="157" width="82" height="13" rx="6.500" fill="var(--amarillo)" />
    <path d="M-34 163.500h68" stroke="var(--marino)" stroke-width="2.600" stroke-linecap="round" opacity=".75" />
    <path d="M-26 178h52" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".4" />
  </>
);

/** La pantalla con alguien enfrente: el punto se abrió y quien atiende la llena. Abajo, la hoja con los botones. */
const Talking = ({ state }: { state: 'lucia' | 'espera' | 'llamada' }) => (
  <>
    <rect {...rect(SCREEN)} fill="#a9c9f5" />
    <path d="M8 18h41v172H-34z" fill="#fff" opacity=".22" />
    {state === 'llamada'
      ? <svg x="-66" y="16" width="132" height="150" viewBox="20 30 360 410"><Operator bare /></svg>
      : <g transform="translate(3 60) scale(.54)"><Lucia /></g>}
    <path d="M-45 18h27v10a4.500 4.500 0 0 1-4.500 4.500h-18A4.500 4.500 0 0 1-45 28z" fill="#fff" />
    <svg x="-42" y="20.500" width="21" height="8"><Logo alto="100%" /></svg>
    {state === 'espera' && (
      <>
        <path d="M-49 113a8 8 0 0 1 8-8h82a8 8 0 0 1 8 8v24h-98z" fill="var(--marino)" />
        <circle cx="-36" cy="115.500" r="5.500" fill="var(--amarillo)" />
        <text x="-26.500" y="118.500" font-size="8.500" font-weight="700" letter-spacing="-.2" fill="#fff">Es el siguiente</text>
      </>
    )}
    <path d={state === 'llamada' ? 'M-49 160a8 8 0 0 1 8-8h82a8 8 0 0 1 8 8v31h-98z' : 'M-49 134a8 8 0 0 1 8-8h82a8 8 0 0 1 8 8v57h-98z'} fill="#fff" />
    {state === 'llamada' ? (
      <>
        <path d="M-49 160a8 8 0 0 1 8-8h82a8 8 0 0 1 8 8" fill="none" stroke="var(--amarillo)" stroke-width="2.400" />
        <circle cx="-24" cy="171" r="8.500" fill="#fff" stroke="var(--marino)" stroke-width="1.600" />
        <rect x="-8" y="162.500" width="48" height="17" rx="8.500" fill="var(--rojo)" />
        <path d="M4 171h24" stroke="#fff" stroke-width="3" stroke-linecap="round" />
      </>
    ) : (
      <>
        <path d="M-39 137h62M-39 144h44" stroke="#8792b3" stroke-width="3" stroke-linecap="round" />
        <rect x="-41" y="151" width="82" height="15" rx="7.500" fill="var(--amarillo)" />
        <path d="M-22 158.500h44" stroke="var(--marino)" stroke-width="3" stroke-linecap="round" />
        <rect x="-40.200" y="170.800" width="38.400" height="12.400" rx="6.200" fill="#fff" stroke="var(--marino)" stroke-width="1.600" />
        <rect x="1" y="170" width="40" height="14" rx="7" fill="var(--marino)" />
      </>
    )}
  </>
);

const rect = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x, y: r.y, width: r.w, height: r.h });

/**
 * El tótem de verdad, dibujado: la pantalla con su marco marino, la base blanca con el logo
 * y el lector al lado. Con alguien enfrente, de la pantalla salen las ondas.
 * `grande` es el dibujo de cuando alguien espera: sus ondas llegan hasta la orilla.
 * `app`: llama desde su teléfono, así que es solo la pantalla, sin base, lector ni nadie enfrente.
 */
export function Kiosk({ state, index = 0, grande = false, app = false }: { state: KioskState | 'vacio'; index?: number; grande?: boolean; app?: boolean }) {
  const id = useId();
  const off = state === 'apagado';
  const talks = state === 'lucia' || state === 'espera' || state === 'llamada';
  const people = !app && (talks || state === 'gente');
  if (state === 'vacio') {
    return (
      <svg class="totem totem-vacio" viewBox="0 0 240 240" aria-hidden="true">
        <g fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="7 8" stroke-linecap="round">
          <rect x="68" y="12" width="104" height="184" rx="10" />
          <path d="M78 196v29M162 196v29M66 230h108" />
          <circle cx="111" cy="95" r="33" />
          <rect x="176" y="128" width="25" height="47" rx="6" />
        </g>
      </svg>
    );
  }
  return (
    <svg class={`totem totem-${state} ${grande ? 'totem-grande' : ''}`} viewBox={grande ? '22 0 214 240' : '0 0 240 240'} preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#0a1a6e" /><stop offset=".55" stop-color="#1237c4" /><stop offset="1" stop-color="#1a5cff" /></linearGradient>
        <linearGradient id={`${id}m`}><stop offset="0" stop-color="#22358c" /><stop offset=".12" stop-color="#0a1444" /><stop offset=".88" stop-color="#0a1444" /><stop offset="1" stop-color="#1f3288" /></linearGradient>
        <linearGradient id={`${id}b`}><stop offset="0" stop-color="#bccaea" /><stop offset=".16" stop-color="#fff" /><stop offset=".78" stop-color="#fff" /><stop offset="1" stop-color="#cbd6ef" /></linearGradient>
        <clipPath id={`${id}s`}><rect {...rect(SCREEN)} rx={app ? 12 : 3} /></clipPath>
        <clipPath id={`${id}c`}><circle r="33" /></clipPath>
      </defs>
      {people && <g transform="translate(54 0)"><Visitor kind={index % 3} waving={state === 'espera'} /></g>}
      <g transform={app ? 'translate(114 38)' : `translate(${people ? 152 : 114} 0)`}>
        {talks && (
          <g class="totem-ondas" transform="translate(0 64)">
            {(grande ? [70, 92, 116] : [70, 91]).map((r, i) => <path key={r} d={arc(r, 38)} style={{ animationDelay: `${i * 0.16}s` }} />)}
          </g>
        )}
        {app ? <ellipse cy="197" rx="56" ry="4" fill="rgb(11 27 94 / 0.16)" /> : <>
        <ellipse cy="235" rx="60" ry="4" fill="rgb(11 27 94 / 0.16)" />
        {/* base */}
        <path d="M-43 194h86v32h-86z" fill={off ? '#c4cbdb' : `url(#${id}b)`} />
        <path d="M-43 196h86v5h-86z" fill="rgb(11 27 94 / 0.2)" />
        <rect x="-54" y="225" width="108" height="9" rx="4" fill={off ? '#a4adc2' : '#dbe4f6'} />
        <rect x="-54" y="230" width="108" height="4" rx="2" fill={off ? '#8d97b0' : '#a9b8dc'} />
        <svg x="-15" y="206" width="30" height="13" opacity={off ? 0.45 : 1}><Logo alto="100%" /></svg>
        {/* lector, en su brazo, a la altura de la mano */}
        <path d="M50 146h10v10H50z" fill={off ? '#6b7590' : '#1c2f82'} />
        <rect x="56" y="128" width="27" height="48" rx="5.500" fill={off ? '#76809b' : `url(#${id}m)`} />
        <rect x="59.500" y="132" width="20" height="14" rx="2.500" fill={off ? '#a9b2c9' : '#dbe6fb'} />
        <path d="M61.500 152h3M68 152h3M74.500 152h3M61.500 158.500h3M68 158.500h3M74.500 158.500h3" stroke={off ? '#a9b2c9' : '#c3d0f2'} stroke-width="3" stroke-linecap="round" />
        {off ? <path d="M61.500 167h16" stroke="#a9b2c9" stroke-width="3" stroke-linecap="round" /> : (
          <g stroke-width="3" stroke-linecap="round"><path d="M61.500 167h3" stroke="#ff6b5e" /><path d="M68 167h3" stroke="var(--amarillo)" /><path d="M74.500 167h3" stroke="#35c98b" /></g>
        )}
        </>}
        {/* marco y pantalla */}
        <rect x="-52" y="12" width="104" height="184" rx={app ? 16 : 7} fill={off ? '#8d97b0' : `url(#${id}m)`} />
        <circle cy="15" r="1.200" fill={off ? '#5f6a86' : '#7f95e6'} />
        <g clip-path={`url(#${id}s)`}>
          {off ? (
            <>
              <rect {...rect(SCREEN)} fill="#3c4562" />
              <g transform="translate(0 100)" fill="none" stroke="#a9b2c9" stroke-width="5" stroke-linecap="round">
                <path d="M-22-6a32 32 0 0 1 44 0M-12 6a17 17 0 0 1 24 0M-21-22l42 46" /><circle cy="17" r="1.500" fill="#a9b2c9" />
              </g>
            </>
          ) : state === 'lucia' || state === 'espera' || state === 'llamada' ? <Talking state={state} /> : <Resting id={id} />}
        </g>
      </g>
    </svg>
  );
}
