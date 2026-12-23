import type { ComponentChildren } from 'preact';
import { Ventanilla } from './fachada.tsx';
import { Asesor, DonRamon, Lucia, type Pose } from './gente.tsx';

/** La misma cuadra de principio a fin: cinco fachadas de 400, una acera. */
export const CALLE = { ancho: 2000, alto: 560 };
const PISO = 486;
const DIA: [string, string] = ['#fff6dc', '#fbd98a'];
const LUCIA: [string, string] = ['#eaf0fd', '#b9ccf6'];

function Casa({ i, alto, pared, zocalo, techo, children }: { i: number; alto: number; pared: string; zocalo: string; techo: [string, string]; children?: ComponentChildren }) {
  const y = PISO - alto;
  const tejas = Array.from({ length: 20 }, (_, k) => k * 20);
  return (
    <g transform={`translate(${i * 400} 0)`}>
      <rect width="400.500" y={y} height={alto} fill={pared} />
      <rect width="400.500" y={PISO - 54} height="54" fill={zocalo} />
      <path d={`M0 ${y} h400 v18 ${tejas.map(() => 'q-10 14 -20 0').join(' ')}z`} fill="#101b3b" opacity="0.300" />
      <rect y={y - 42} width="400.500" height="44" fill={techo[1]} />
      {tejas.map((x) => <path d={`M${x + 5} ${y - 42} h13 v44 a6.500 6 0 0 1 -13 0z`} fill={techo[0]} />)}
      {children}
    </g>
  );
}

const Ramon = ({ x, pose, y = 514 }: { x: number; pose: Pose; y?: number }) => (
  <>
    <path d={`M${x + 6} ${y + 8} l34 -14 h72 l-8 14z`} fill="#101b3b" opacity="0.220" />
    <g transform={`translate(${x} ${y - 310}) scale(0.620)`}><DonRamon pose={pose} /></g>
  </>
);

/** Globo con una o dos líneas. `cola` es la punta, en coordenadas de la casa. */
function Globo({ x, y, w, lineas, cola }: { x: number; y: number; w: number; lineas: string[]; cola: [number, number] }) {
  const h = 20 + lineas.length * 25;
  const abre = Math.min(Math.max(cola[0], x + 30), x + w - 30);
  return (
    <g>
      <path d={`M${abre - 13} ${y + h - 4} L${cola[0]} ${cola[1]} L${abre + 13} ${y + h - 4}z`} fill="#fff" />
      <rect x={x} y={y} width={w} height={h} rx="16" fill="#fff" />
      {lineas.map((l, k) => <text x={x + w / 2} y={y + 29 + k * 25} text-anchor="middle" font-size="21" font-weight="500" fill="#101b3b">{l}</text>)}
    </g>
  );
}

const V = { w: 156, h: 214 };

export function Calle({ class: cls }: { class?: string }) {
  return (
    <svg class={cls} viewBox={`0 0 ${CALLE.ancho} ${CALLE.alto}`} role="img" aria-label="Una misma calle en cinco momentos: don Ramón llega y Lucía lo saluda; pide una persona; un asesor aparece en la ventanilla; paga 899 lempiras con su tarjeta; camina a su casa con el internet de vuelta.">
      <path d="M0 150 C160 84 300 70 470 120 C620 58 800 60 960 118 C1120 62 1290 66 1440 122 C1600 70 1820 76 2000 130 V560 H0z" fill="#a9c2e6" />
      <path d="M0 196 C180 134 330 138 520 176 C720 122 880 136 1060 178 C1240 128 1420 132 1580 172 C1720 136 1880 144 2000 176 V560 H0z" fill="#6fa08f" />

      <rect y={PISO} width="2000" height="50" fill="#ccd5d8" />
      <rect y={PISO + 44} width="2000" height="30" fill="#9fadb4" />

      <Casa i={0} alto={330} pared="#f3c0ae" zocalo="#b83a22" techo={['#c4452b', '#8c2a16']}>
        <g transform={`translate(276 ${PISO - 84})`}>
          <Ventanilla {...V} fondo={LUCIA} sombra="#f7e3da" lector="espera">
            <g transform="translate(-4 -104) scale(0.640)"><Lucia saluda /></g>
          </Ventanilla>
        </g>
        <Ramon x={16} pose="camina" />
        <Globo x={20} y={PISO - 312} w={176} lineas={['Buenas tardes.']} cola={[218, PISO - 224]} />
      </Casa>

      <Casa i={1} alto={352} pared="#f4ad1f" zocalo="#7f2412" techo={['#b83a22', '#7f2412']}>
        <g transform={`translate(276 ${PISO - 84})`}>
          <Ventanilla {...V} fondo={LUCIA} lector="espera" sombra="#e6d3a2">
            <g transform="translate(-6 -104) scale(0.640)"><Lucia /></g>
          </Ventanilla>
        </g>
        <Ramon x={58} pose="habla" />
        <Globo x={24} y={PISO - 340} w={206} lineas={['Quiero hablar', 'con una persona.']} cola={[150, PISO - 238]} />
      </Casa>

      <Casa i={2} alto={376} pared="#1f3fa8" zocalo="#142a72" techo={['#c4452b', '#8c2a16']}>
        <g transform={`translate(270 ${PISO - 84})`}>
          <Ventanilla w={176} h={246} fondo={DIA} lector="espera">
            <g transform="translate(-14 -118) scale(0.740)"><Asesor /></g>
          </Ventanilla>
        </g>
        <Ramon x={28} pose="recibo" />
        <Globo x={26} y={PISO - 362} w={158} lineas={['Con mucho', 'gusto, señor.']} cola={[214, PISO - 238]} />
      </Casa>

      <Casa i={3} alto={340} pared="#0b6e54" zocalo="#074a39" techo={['#b83a22', '#7f2412']}>
        <g transform={`translate(276 ${PISO - 84})`}>
          <Ventanilla {...V} fondo={DIA} lector="cobra" sombra="#bcdccf">
            <g transform="translate(-6 -104) scale(0.640)"><Asesor saluda={false} /></g>
          </Ventanilla>
        </g>
        <Ramon x={112} pose="tarjeta" />
        <Globo x={24} y={PISO - 322} w={176} lineas={['Son L 899.00.']} cola={[242, PISO - 250]} />
        <path d="M296 332 a16 16 0 0 1 0 22 M304 324 a27 27 0 0 1 0 38" fill="none" stroke="#f4ad1f" stroke-width="5" stroke-linecap="round" />
      </Casa>

      <Casa i={4} alto={286} pared="#ffffff" zocalo="#1f3fa8" techo={['#c4452b', '#8c2a16']}>
        {/* la casa de don Ramón, con luz adentro */}
        <rect x="246" y={PISO - 196} width="104" height="196" fill="#c9d5ee" />
        <rect x="256" y={PISO - 186} width="84" height="186" fill="#0b6e54" />
        <path d={`M256 ${PISO - 186} h42 v186 h-42z`} fill="#0a5a45" />
        <circle cx="328" cy={PISO - 92} r="5" fill="#f4ad1f" />
        <rect x="26" y={PISO - 200} width="112" height="98" fill="#c9d5ee" />
        <rect x="36" y={PISO - 190} width="92" height="78" fill="#fdeec9" />
        <path d={`M82 ${PISO - 190} v78 M36 ${PISO - 151} h92`} stroke="#c9d5ee" stroke-width="7" />
        <Ramon x={104} pose="telefono" />
        <g fill="none" stroke="#1f3fa8" stroke-width="11" stroke-linecap="round">
          <path d="M262 92 a50 50 0 0 1 72 0 M280 114 a25 25 0 0 1 36 0" />
        </g>
        <circle cx="298" cy="138" r="8" fill="#1f3fa8" />
      </Casa>

    </svg>
  );
}
