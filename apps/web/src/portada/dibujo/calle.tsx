import type { ComponentChildren } from 'preact';
import { Logo, ONDAS } from '../../ui/logo.tsx';
import { Asesor, DonRamon, Lucia, Perro, PerroAndando, type Pose } from './gente.tsx';
import { TotemEnCalle } from './totem.tsx';

/** La misma cuadra de principio a fin: cuatro vanos de la tienda y la casa de don Ramón, cada uno de 400. */
const WIDTH = 2000;
const HEIGHT = 690;
const FLOOR = 596;
const ROOF = 78;
/** Cielo de sobra arriba, para que se pierda en el blanco de la página. */
const SKY = 170;
/** Aquí termina la tienda. */
const CORNER = 1572;

/** Del tótem donde se paga, por el borde del techo y el poste, hasta la casa. */
const LIGHT = `M1492 ${FLOOR - 358} V${ROOF - 4} H1556 C1580 ${ROOF - 4} 1600 60 1614 40 C1650 140 1740 214 1876 206`;

const Vano = ({ i, children }: { i: number; children: ComponentChildren }) => <g transform={`translate(${i * 400} 0)`}>{children}</g>;

const Ramon = ({ x, pose }: { x: number; pose: Pose }) => (
  <>
    <path d={`M${x + 6} ${FLOOR + 34} l34 -14 h72 l-8 14z`} fill="#0a1444" opacity="0.180" />
    <g transform={`translate(${x} ${FLOOR - 284}) scale(0.620)`}><DonRamon pose={pose} /></g>
  </>
);

/** Globo con una o dos líneas. `tail` es la punta, en coordenadas del vano. */
function Globo({ x, y, w, lines, tail }: { x: number; y: number; w: number; lines: string[]; tail: [number, number] }) {
  const h = 22 + lines.length * 29;
  const root = Math.min(Math.max(tail[0], x + 34), x + w - 34);
  return (
    <g>
      <path d={`M${root - 13} ${y + h - 4} L${tail[0]} ${tail[1]} L${root + 13} ${y + h - 4}z`} fill="#fff" />
      <rect x={x} y={y} width={w} height={h} rx="20" fill="#fff" />
      {lines.map((l, k) => <text key={l} x={x + w / 2} y={y + 33 + k * 29} text-anchor="middle" font-size="24" font-weight="600" letter-spacing="-0.300" fill="#0b1b5e">{l}</text>)}
    </g>
  );
}

/** Vidrio de la tienda. Adentro, el escritorio sin nadie: por eso existe la ventanilla. */
const Vidrio = ({ x, w, desk = false }: { x: number; w: number; desk?: boolean }) => (
  <g>
    <rect x={x} y={ROOF + 66} width={w} height={FLOOR - ROOF - 66 - 34} fill="url(#vidrio)" />
    {desk && (
      <g fill="#0b1b5e" opacity="0.200">
        <path d={`M${x + 20} ${FLOOR - 122} h150 v12 h-10 v76 h-10 v-76 h-110 v76 h-10 v-76 h-10z`} />
        <path d={`M${x + 92} ${FLOOR - 188} h64 v44 h-24 v22 h-16 v-22 h-24z`} />
        <path d={`M${x + 26} ${FLOOR - 176} q0 -10 10 -10 h18 q8 0 8 10 v54 h-36z`} />
      </g>
    )}
    <path d={`M${x} ${FLOOR - 90} L${x + Math.min(w, 190)} ${ROOF + 66} h${Math.min(46, w * 0.2)} L${x} ${FLOOR - 34}z`} fill="#fff" opacity="0.130" />
  </g>
);

const Columna = ({ x, w = 26 }: { x: number; w?: number }) => (
  <g>
    <rect x={x} y={ROOF + 60} width={w} height={FLOOR - ROOF - 60} fill="#ffffff" />
    <rect x={x} y={ROOF + 60} width={w * 0.34} height={FLOOR - ROOF - 60} fill="#d5dff5" />
  </g>
);

export function Calle({ class: cls }: { class?: string }) {
  return (
    <svg class={cls} viewBox={`0 ${-SKY} ${WIDTH} ${HEIGHT + SKY}`} role="img" aria-label="La misma tienda de ASI en cinco momentos: don Ramón llega, la puerta está cerrada por almuerzo y Lucía lo saluda desde el tótem; pide una persona; un asesor llena la pantalla; paga 999 lempiras con 99 centavos con su tarjeta; y la luz corre por el cable hasta su casa, a donde él camina con su perro y el recibo en el teléfono.">
      <defs>
        <linearGradient id="vidrio" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2354cf" /><stop offset="0.550" stop-color="#5c91ea" /><stop offset="1" stop-color="#b4d2fa" /></linearGradient>
        <linearGradient id="muro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a1a6e" /><stop offset="0.500" stop-color="#1237c4" /><stop offset="1" stop-color="#1a5cff" /></linearGradient>
        <linearGradient id="tarde" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#d6e6ff" /><stop offset="0.500" stop-color="#c3dcff" /><stop offset="0.800" stop-color="#3f9df8" /><stop offset="1" stop-color="#1564e6" /></linearGradient>
        <linearGradient id="baja" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" /><stop offset="0.600" stop-color="#fff" /></linearGradient>
        <mask id="cielo-tarde" maskUnits="userSpaceOnUse" x="0" y={-SKY} width={WIDTH} height={FLOOR + SKY}><rect y={-SKY} width={WIDTH} height={FLOOR + SKY} fill="url(#baja)" /></mask>
      </defs>

      {/* el cielo se enciende hacia el final, igual que el servicio */}
      <rect y={-SKY} width={WIDTH} height={FLOOR + SKY} fill="url(#tarde)" mask="url(#cielo-tarde)" />
      <rect y={FLOOR} width={WIDTH} height="58" fill="#dfe5f2" />
      <path d={`M0 ${FLOOR + 28} H${WIDTH}`} stroke="#c9d2e6" stroke-width="2" />
      <path d={`M${Array.from({ length: 21 }, (_, i) => `${i * 100 + 30} ${FLOOR + 28} l-26 30`).join(' M')}`} stroke="#c9d2e6" stroke-width="2" />
      <rect y={FLOOR + 58} width={WIDTH} height="12" fill="#ffc800" />
      <path d={`M${Array.from({ length: 13 }, (_, i) => `${i * 160} ${FLOOR + 58} h80 v12 h-80z`).join(' M')}`} fill="#ffffff" />
      <rect y={FLOOR + 70} width={WIDTH} height="30" fill="#2a3564" />

      {/* ───── la tienda ───── */}
      <Vidrio x={0} w={CORNER} />
      <Vidrio x={430} w={352} desk />
      <rect x="800" y={ROOF + 60} width="400" height={FLOOR - ROOF - 60} fill="url(#muro)" />
      <g fill="none" stroke="#33c6ff" stroke-linecap="round">
        {[0, 1, 2, 3, 4, 5].map((i) => <path key={i} d={`M800 ${230 + i * 26} C920 ${300 + i * 9} 1040 ${230 - i * 4} 1200 ${330 + i * 22}`} stroke-width={i % 2 ? 2 : 3.5} stroke={i % 3 === 1 ? '#fff' : '#33c6ff'} opacity={0.22 + (i % 3) * 0.12} />)}
      </g>
      <rect y={FLOOR - 34} width={CORNER} height="34" fill="#0b1b5e" />
      {[404, 786, 1186, CORNER - 30].map((x) => <Columna key={x} x={x} w={30} />)}
      <rect y={ROOF + 66} width={CORNER} height="14" fill="#0a1444" opacity="0.220" />
      <rect y={ROOF} width={CORNER} height="66" fill="#ffffff" />
      <rect y={ROOF + 50} width={CORNER} height="16" fill="#dbe4f8" />
      {/* el hilo de fibra: apagado hasta que se paga, encendido hasta la casa */}
      <path d={`M0 ${ROOF - 4} H1492`} stroke="#8ea4de" stroke-width="7" />
      {/* rótulo de la tienda */}
      <g>
        <path d={`M70 ${ROOF + 82} h250 l-10 12 h-230z`} fill="#0a1444" opacity="0.180" />
        <rect x="62" y={ROOF - 52} width="262" height="132" rx="14" fill="url(#muro)" />
        <svg x="102" y={ROOF - 26} width="182" height="67"><Logo alto={67} tone="claro" /></svg>
      </g>
      <text x="1000" y={ROOF + 44} text-anchor="middle" font-size="34" font-weight="800" letter-spacing="0.500" fill="#0b1b5e">ASI ME CONECTO</text>

      <rect x="1608" y="20" width="13" height={FLOOR - 18} rx="4" fill="#8a96bd" />
      <rect x="1608" y="20" width="5" height={FLOOR - 18} rx="2" fill="#6d7aa6" />
      <path d="M1592 42 h46" stroke="#6d7aa6" stroke-width="8" stroke-linecap="round" />
      <g fill="none" stroke-linejoin="round" stroke-linecap="round">
        <path d={LIGHT} stroke="#ffe27a" stroke-width="16" opacity="0.450" />
        <path d={LIGHT} stroke="#ffc800" stroke-width="7" />
        <path class="pulso corto" d={LIGHT} pathLength={100} stroke="#ffffff" stroke-width="7" />
      </g>

      <Vano i={0}>
        {/* puerta de vidrio, cerrada */}
        <g>
          <rect x="6" y="222" width="160" height={FLOOR - 222} fill="#ffffff" />
          <rect x="16" y="232" width="67" height={FLOOR - 232} fill="#8fb6f1" />
          <rect x="89" y="232" width="67" height={FLOOR - 232} fill="#a7c7f6" />
          <path d="M16 480 L83 350 v52 L16 532z" fill="#fff" opacity="0.350" />
          <path d="M77 430 v66 M95 430 v66" stroke="#0b1b5e" stroke-width="6" stroke-linecap="round" />
          <path d="M44 290 L86 264 L128 290" fill="none" stroke="#0b1b5e" stroke-width="2.500" />
          <rect x="20" y="288" width="132" height="78" rx="12" fill="#ffc800" />
          <text x="86" y="321" text-anchor="middle" font-size="24" font-weight="700" letter-spacing="-0.400" fill="#0b1b5e">Vuelvo</text>
          <text x="86" y="349" text-anchor="middle" font-size="24" font-weight="700" letter-spacing="-0.400" fill="#0b1b5e">a la 1:00</text>
        </g>
        <g transform={`translate(302 ${FLOOR + 6})`}><TotemEnCalle id="v1"><Lucia /></TotemEnCalle></g>
        <Ramon x={106} pose="camina" />
        <path d={`M8 ${FLOOR + 46} h128 l-10 8 h-126z`} fill="#0a1444" opacity="0.160" />
        <g transform={`translate(0 ${FLOOR + 3}) scale(0.760)`}><Perro /></g>
      </Vano>

      <Vano i={1}>
        <g transform={`translate(292 ${FLOOR + 6})`}><TotemEnCalle id="v2"><Lucia /></TotemEnCalle></g>
        <Ramon x={56} pose="habla" />
        <Globo x={44} y={152} w={234} lines={['Quiero hablar', 'con una persona']} tail={[154, 300]} />
      </Vano>

      <Vano i={2}>
        <g transform={`translate(298 ${FLOOR + 6}) scale(1.040)`}><TotemEnCalle id="v3" open waving><Asesor /></TotemEnCalle></g>
        <Ramon x={36} pose="recibo" />
        <Globo x={28} y={152} w={176} lines={['Con mucho', 'gusto, señor']} tail={[226, 276]} />
      </Vano>

      <Vano i={3}>
        <g transform={`translate(292 ${FLOOR + 6})`}>
          <TotemEnCalle id="v4" open reader="charging" footer={(
            <g transform="translate(-68 -174)">
              <rect width="136" height="44" rx="14" fill="#ffc800" />
              <text x="68" y="31" text-anchor="middle" font-size="26" font-weight="800" letter-spacing="-0.500" fill="#0b1b5e">L 999.99</text>
            </g>
          )}><Asesor saluda={false} /></TotemEnCalle>
        </g>
        <Ramon x={72} pose="tarjeta" />
        <Globo x={30} y={166} w={176} lines={['Son L 999.99']} tail={[226, 276]} />
      </Vano>

      <Vano i={4}>
        {/* la casa, con luz adentro */}
        <path d={`M176 330 h206 v${FLOOR - 330} h-206z`} fill="#ffffff" />
        <path d={`M176 330 h34 v${FLOOR - 330} h-34z`} fill="#d5dff5" />
        <path d="M152 338 L276 244 L406 338 v14 H152z" fill="#0b1b5e" />
        <path d="M152 338 L276 244 L300 261 L206 352 H152z" fill="#16297d" />
        <path d="M176 352 h206 v10 h-206z" fill="#0a1444" opacity="0.150" />
        <rect x="294" y={FLOOR - 176} width="70" height="176" fill="#1237d8" />
        <rect x="294" y={FLOOR - 176} width="22" height="176" fill="#0f2aa8" />
        <circle cx="352" cy={FLOOR - 84} r="5" fill="#ffc800" />
        <rect x="206" y="396" width="72" height="68" rx="6" fill="#ffe27a" />
        <path d="M242 396 v68 M206 430 h72" stroke="#ffffff" stroke-width="6" />
        <rect x="206" y="396" width="72" height="68" rx="6" fill="none" stroke="#a9b9e6" stroke-width="5" />
        <Ramon x={104} pose="telefono" />
        <path d={`M20 ${FLOOR + 40} h92 l-10 8 h-90z`} fill="#0a1444" opacity="0.160" />
        <g transform={`translate(8 ${FLOOR - 34}) scale(0.660)`}><PerroAndando /></g>
        {/* el punto y las ondas del logo salen del techo */}
        <g transform="translate(276 206) scale(0.700) translate(-465.200 -103.700)" fill="none" stroke="#ffc800" stroke-width="12" stroke-linecap="round">
          <circle cx="465.2" cy="103.7" r="27" fill="#ffc800" stroke="none" />
          {ONDAS.map((d) => <path key={d} d={d} />)}
        </g>
      </Vano>
    </svg>
  );
}
