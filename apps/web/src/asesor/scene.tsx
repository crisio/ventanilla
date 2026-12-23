import type { ComponentChildren } from 'preact';
import type { KioskStatus } from '@ventanilla/core';

/**
 * La sala es una calle: cada tótem es una casa pintada con su ventanilla. De un
 * vistazo se ve si está cerrada, sola, con alguien enfrente o atendida.
 */

export type HouseState = 'apagado' | 'solo' | 'gente' | 'lucia' | 'espera' | 'llamada';

export function houseState(k: KioskStatus): HouseState {
  if (!k.online) return 'apagado';
  if (k.session === 'llamada') return 'llamada';
  if (k.session === 'espera') return 'espera';
  if (k.session === 'avatar' && k.present) return 'lucia';
  return k.present ? 'gente' : 'solo';
}

/** Cabeza y hombros, como en el logo. */
function Bust({ x, y, s = 1, body, head, children }: { x: number; y: number; s?: number; body: string; head: string; children?: ComponentChildren }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-27 40a27 27 0 0 1 54 0v14h-54z" fill={body} />
      <circle cy="-1" r="14.5" fill={head} />
      {children}
    </g>
  );
}

function Visitor({ kind, waving }: { kind: number; waving: boolean }) {
  return (
    <g class="casa-gente" transform="translate(196 152)">
      <ellipse cx="0" cy="82" rx="30" ry="4" fill="rgb(16 27 59 / 0.18)" />
      {waving && <path d="M-15 32c-8-6-15-18-17-33" fill="none" stroke="var(--tinta)" stroke-width="9" stroke-linecap="round" />}
      <path d="M-20 38a20 20 0 0 1 40 0v34a9 9 0 0 1-9 9h-22a9 9 0 0 1-9-9z" fill={kind === 1 ? 'var(--verde)' : 'var(--tinta)'} />
      <circle cy="2" r="12.500" fill="#c08457" />
      {kind === 0 && (
        <g fill="var(--fondo)">
          <ellipse cy="-4" rx="23" ry="4.500" />
          <path d="M-11-4c0-9 3-13 11-13s11 4 11 13z" />
          <path d="M-11.400-7.500h22.800" stroke="var(--rojo)" stroke-width="3" />
        </g>
      )}
      {kind === 1 && <path d="M-13 3a13 13 0 0 1 26 0c-6-4-20-4-26 0zM0-10.500a6 6 0 1 0 .1 0" fill="var(--tinta)" />}
      {kind === 2 && (
        <g fill="var(--amarillo)">
          <path d="M-13-1a13 12 0 0 1 26 0z" />
          <rect x="-24" y="-3.500" width="22" height="4" rx="2" />
        </g>
      )}
    </g>
  );
}

const WALLS = ['var(--casa-1)', 'var(--casa-2)', 'var(--casa-3)', 'var(--casa-4)'];

export function House({ state, index }: { state: HouseState; index: number }) {
  const off = state === 'apagado';
  const wall = off ? 'var(--casa-0)' : WALLS[index % WALLS.length]!;
  const shape = index % 3;
  const light = state === 'espera' ? 'var(--amarillo)' : state === 'llamada' ? 'var(--azul-claro)' : 'var(--amarillo-claro)';
  const people = state === 'gente' || state === 'lucia' || state === 'espera' || state === 'llamada';
  const id = `vano-${index}`;
  return (
    <svg class={`casa casa-${state}`} viewBox="0 0 240 236" aria-hidden="true">
      <defs>
        <clipPath id={id}><path d="M84 172v-54a36 36 0 0 1 72 0v54z" /></clipPath>
      </defs>
      {/* techo */}
      {shape === 0 && <path d="M2 66 34 28h172l32 38z" fill="var(--techo)" />}
      {shape === 1 && <path d="M12 44h216v20H12zM24 34h192v12H24z" fill={off ? 'var(--casa-0b)' : 'var(--fondo)'} />}
      {shape === 2 && <path d="M120 10 2 66h236z" fill="var(--techo)" />}
      {shape === 2 && <path d="M120 24 32 66h176z" fill={wall} />}
      {shape === 2 && <circle cx="120" cy="50" r="8" fill="rgb(16 27 59 / 0.28)" />}
      {/* pared y zócalo */}
      <path d="M18 64h204v172H18z" fill={wall} />
      <path d="M18 200h204v36H18z" fill="rgb(16 27 59 / 0.22)" />
      {shape === 0 && [...Array(14)].map((_, i) => <path key={i} d={`M${3 + i * 16.7} 65h16.7a8.35 8 0 0 1-16.7 0z`} fill="var(--techo-2)" />)}
      {/* ventanilla */}
      {state === 'espera' && <path class="casa-aura" d="M66 180v-62a54 54 0 0 1 108 0v62z" fill="var(--amarillo)" />}
      <path d="M77 172v-54a43 43 0 0 1 86 0v54z" fill={off ? 'var(--casa-0b)' : 'var(--blanco)'} />
      <g clip-path={`url(#${id})`}>
        <path d="M84 172v-54a36 36 0 0 1 72 0v54z" fill={off ? 'var(--casa-0c)' : light} />
        {!off && state !== 'llamada' && <Bust x={state === 'solo' ? 120 : 114} y={132} s={1.05} body="var(--rojo)" head="#c08457"><path d="M-15.500 4c-3-22 5-22 15.500-22s18.500 0 15.500 22c-2-9-8-12-15.500-12s-13.500 3-15.500 12z" fill="var(--tinta)" /></Bust>}
        {state === 'llamada' && <Bust x={116} y={130} s={1.150} body="var(--azul)" head="#a9714a"><path d="M-15-2a15 15 0 0 1 30 0" fill="none" stroke="var(--tinta)" stroke-width="4" /><rect x="-18" y="-4" width="6.500" height="11" rx="3" fill="var(--tinta)" /><path d="M-14 6c1 5 4 6 8 6" fill="none" stroke="var(--tinta)" stroke-width="2.500" /></Bust>}
        {off && [0, 1].map((s) => (
          <g key={s} transform={`translate(${s ? 121 : 84} 0)`}>
            {[...Array(9)].map((_, i) => <rect key={i} x="1.500" y={84 + i * 10} width="32" height="6.500" fill="rgb(16 27 59 / 0.2)" />)}
          </g>
        ))}
      </g>
      {!off && [44, 163].map((x) => (
        <g key={x}>
          <rect x={x} y="98" width="33" height="74" rx="2" fill="var(--verde)" />
          {[...Array(6)].map((_, i) => <rect key={i} x={x + 5} y={104 + i * 11} width="23" height="5" fill="rgb(255 255 255 / 0.22)" />)}
        </g>
      ))}
      <rect x="66" y="170" width="108" height="10" rx="3" fill={off ? 'var(--casa-0b)' : 'var(--marino)'} />
      {(state === 'lucia' || state === 'llamada') && (
        <g class="casa-habla">
          <path d="M150 78h38a10 10 0 0 1 10 10v12a10 10 0 0 1-10 10h-26l-13 10 2-12a10 10 0 0 1-9-10v-10a10 10 0 0 1 8-10z" fill="var(--blanco)" />
          {[158, 170, 182].map((cx, i) => <circle key={cx} class="casa-punto" style={{ animationDelay: `${i * 0.18}s` }} cx={cx} cy="94" r="3.400" fill="var(--tinta)" />)}
        </g>
      )}
      {people && <Visitor kind={index % 3} waving={state === 'espera'} />}
    </svg>
  );
}

/** Cerros y árboles del fondo; con un solo tótem la calle no se ve vacía. */
export function Hills() {
  return (
    <svg class="cerros" viewBox="0 0 1440 240" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path d="M0 150c120-70 230-96 350-50s190 50 330-14 270-92 420-20 220 60 340 14v160H0z" fill="var(--cerro-1)" />
      <path d="M0 196c160-46 300-40 460-8s330 26 500-14 330-30 480 4v62H0z" fill="var(--cerro-2)" />
    </svg>
  );
}

/** La casa grande de la entrada, con la ventanilla abierta. */
export function Facade({ children }: { children?: ComponentChildren }) {
  return (
    <svg class="fachada" viewBox="0 0 720 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="720" height="900" fill="var(--azul)" />
      <rect y="742" width="720" height="158" fill="var(--marino)" />
      <rect y="0" width="720" height="70" fill="var(--rojo)" />
      {[...Array(13)].map((_, i) => <path key={i} d={`M${-12 + i * 58} 68h58a29 27 0 0 1-58 0z`} fill="color-mix(in oklab, var(--rojo) 82%, black)" />)}
      {/* postigos */}
      {[70, 510].map((x) => (
        <g key={x}>
          <rect x={x} y="330" width="140" height="330" rx="5" fill="var(--verde)" />
          {[...Array(11)].map((_, i) => <rect key={i} x={x + 18} y={350 + i * 27.500} width="104" height="13" rx="2" fill="rgb(255 255 255 / 0.16)" />)}
        </g>
      ))}
      <path d="M210 672V340a150 150 0 0 1 300 0v332z" fill="var(--fondo)" />
      <clipPath id="vano-grande"><path d="M230 672V340a130 130 0 0 1 260 0v332z" /></clipPath>
      <g clip-path="url(#vano-grande)">
        <rect x="230" y="200" width="260" height="480" fill="var(--amarillo-claro)" />
        <circle cx="430" cy="300" r="44" fill="var(--amarillo)" />
        {children}
      </g>
      <rect x="176" y="664" width="368" height="30" rx="8" fill="var(--fondo)" />
      <rect x="196" y="694" width="328" height="10" fill="rgb(11 24 64 / 0.4)" />
    </svg>
  );
}

export function FacadePerson() {
  return (
    <g transform="translate(360 474) scale(1.16)">
      <path d="M-104 190c0-84 40-126 104-126s104 42 104 126z" fill="var(--azul)" />
      <path d="M-26 40h52v34c0 14-12 26-26 26s-26-12-26-26z" fill="#a96f45" />
      <circle r="62" fill="#c08457" />
      <path d="M-64 6c-10-62 24-84 64-84s74 22 64 84c-8-34-24-46-64-46s-56 12-64 46z" fill="var(--tinta)" />
      <path d="M-67-2c0-56 26-84 67-84 24 0 42 10 53 27" fill="none" stroke="var(--amarillo)" stroke-width="9" stroke-linecap="round" />
      <rect x="-80" y="-14" width="25" height="44" rx="11" fill="var(--amarillo)" />
      <path d="M-67 28c4 18 14 25 31 26" fill="none" stroke="var(--amarillo)" stroke-width="6" stroke-linecap="round" />
      <path d="M-18 24c10 10 26 10 36 0" fill="none" stroke="var(--tinta)" stroke-width="5" stroke-linecap="round" />
      <circle cx="-21" cy="-2" r="5" fill="var(--tinta)" />
      <circle cx="21" cy="-2" r="5" fill="var(--tinta)" />
    </g>
  );
}
