import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

/** Arco de medio punto con la base recta. Origen: centro del alféizar. */
export const arco = (w: number, h: number): string => {
  const r = w / 2;
  return `M${-r} 0 V${-(h - r)} A${r} ${r} 0 0 1 ${r} ${-(h - r)} V0z`;
};

/** La ventanilla: marco de cal, pantalla en arco y alféizar con el lector de tarjetas. */
export function Ventanilla({ w = 250, h = 340, fondo, children, marco = '#ffffff', sombra = '#c9d5ee', lector = 'espera' }: {
  w?: number;
  h?: number;
  fondo: [string, string];
  children?: ComponentChildren;
  marco?: string;
  sombra?: string;
  lector?: 'espera' | 'cobra' | 'listo' | null;
}) {
  const id = useId();
  const m = w * 0.1;
  return (
    <g>
      <defs>
        <clipPath id={`${id}c`}><path d={arco(w, h)} /></clipPath>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color={fondo[0]} />
          <stop offset="1" stop-color={fondo[1]} />
        </linearGradient>
      </defs>
      <path d={arco(w + m * 2, h + m)} fill={marco} />
      {/* canto del marco que no recibe sol */}
      <path d={`M${-w / 2 - m} 0 V${-(h - w / 2)} A${w / 2 + m} ${w / 2 + m} 0 0 1 ${-w * 0.12} ${-(h + m * 0.93)} L${-w * 0.1} ${-h} A${w / 2} ${w / 2} 0 0 0 ${-w / 2} ${-(h - w / 2)} V0z`} fill={sombra} />
      <path d={arco(w, h)} fill={`url(#${id}g)`} />
      <g clip-path={`url(#${id}c)`}>
        {children}
        {/* sombra corta que el marco echa sobre la pantalla */}
        <path d={`M${w / 2} ${-(h - w / 2)} A${w / 2} ${w / 2} 0 0 0 ${-w / 2} ${-(h - w / 2)} V${-(h - w / 2) + 20} A${w / 2} ${w / 2} 0 0 1 ${w / 2} ${-(h - w / 2) + 20}z`} fill="#0b1840" opacity="0.160" />
      </g>
      <circle cx="0" cy={-h - m * 0.5} r="4.500" fill="#101b3b" />
      {/* alféizar */}
      <rect x={-w / 2 - m - 16} y="-2" width={w + m * 2 + 32} height="22" rx="4" fill={marco} />
      <rect x={-w / 2 - m - 16} y="13" width={w + m * 2 + 32} height="7" rx="3" fill={sombra} />
      {lector && <Lector x={w / 2 - 34} estado={lector} />}
    </g>
  );
}

const Lector = ({ x, estado }: { x: number; estado: 'espera' | 'cobra' | 'listo' }) => (
  <g transform={`translate(${x} -2)`}>
    <path d="M-20 0 L-15 -50 q1 -6 7 -6 h32 q6 0 7 6 L36 0z" fill="#101b3b" />
    <path d="M-20 0 L-15 -50 q1 -6 7 -6 h5 L-9 0z" fill="#0b1329" />
    <rect x="-7" y="-49" width="30" height="19" rx="2.500" fill={estado === 'espera' ? '#dfe6fa' : estado === 'cobra' ? '#fdeec9' : '#d3efe5'} />
    {estado === 'listo' && <path d="m2 -40 5 5 9 -10" fill="none" stroke="#0b6e54" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round" />}
    {estado === 'cobra' && <path d="M-2 -43 h20 M-2 -36 h13" stroke="#6b4400" stroke-width="3" />}
    <path d="M-4 -23 h4 M6 -23 h4 M16 -23 h4 M-5 -15 h4 M6 -15 h4 M17 -15 h4 M-6 -7 h4 M6 -7 h4 M18 -7 h4" stroke="#8fa0cf" stroke-width="4" stroke-linecap="round" />
  </g>
);

/** Teja curva vista de frente. Se repite a lo ancho sin deformarse. */
export function Alero({ alto = 64, sombra = '#142a72', tono = ['#c4452b', '#a5321c', '#7f2412'] as [string, string, string], class: cls = '' }: { alto?: number; sombra?: string; tono?: [string, string, string]; class?: string }) {
  const id = useId();
  return (
    <svg class={cls} width="100%" height={alto + 44} aria-hidden="true">
      <defs>
        <pattern id={id} width="34" height={alto + 44} patternUnits="userSpaceOnUse">
          {/* sombra dentada sobre la pared, corrida a la izquierda */}
          <path d={`M0 ${alto - 6} H34 V${alto + 20} A17 15 0 0 1 24 ${alto + 34} A17 15 0 0 1 0 ${alto + 24}z`} fill={sombra} />
          <rect width="34" height={alto} fill={tono[1]} />
          <path d={`M9 0 h20 v${alto} h-20z`} fill={tono[0]} />
          <path d={`M0 0 h7 v${alto} h-7z`} fill={tono[2]} />
          <path d={`M7 ${alto * 0.44} a14 11 0 0 0 27 0 v-4 h-27z`} fill={tono[2]} opacity="0.550" />
          <path d={`M7 ${alto} a13.500 12 0 0 0 27 0z`} fill={tono[0]} />
          <path d={`M12 ${alto} a8.500 7 0 0 0 17 0z`} fill={tono[2]} />
          <rect y={alto - 3} width="34" height="3" fill={tono[1]} />
        </pattern>
      </defs>
      <rect width="100%" height={alto + 44} fill={`url(#${id})`} />
    </svg>
  );
}

/** Cielo y cerros. `altura` baja los cerros cuando el cielo tiene poco alto. */
export function Cerros({ noche = false, sol = 1130, vista = 'todo', altura = 1 }: { noche?: boolean; sol?: number; vista?: 'todo' | 'izquierda' | 'derecha'; altura?: number }) {
  const [x, lado] = vista === 'izquierda' ? ['0 0 800', 'xMax'] : vista === 'derecha' ? ['800 0 800', 'xMin'] : ['0 0 1600', 'xMid'];
  const c = noche
    ? { cielo: ['#0b1840', '#1b2f74'], lejos: '#22397f', medio: '#182c68', cerca: '#112150', casa: '#263f86', techo: '#0b1840', luz: '#f4ad1f' }
    : { cielo: ['#c3d7f8', '#eef4fd'], lejos: '#a9c2e6', medio: '#6fa08f', cerca: '#2f7d62', casa: '#ffffff', techo: '#b83a22', luz: '#8fa0b8' };
  const id = useId();
  const y = (v: number) => 340 - (340 - v) * altura;
  return (
    <svg class="cerros" viewBox={`${x} 340`} preserveAspectRatio={`${lado}YMax slice`} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color={c.cielo[0]} /><stop offset="1" stop-color={c.cielo[1]} /></linearGradient>
      </defs>
      <rect width="1600" height="340" fill={`url(#${id})`} />
      {noche ? <Luna /> : <circle cx={sol} cy={y(118)} r="52" fill="#f4ad1f" />}
      <g transform={`translate(0 ${340 * (1 - altura)}) scale(1 ${altura})`}>
        <path d="M0 214 C120 150 210 120 330 168 C420 104 520 84 640 150 C760 96 880 118 980 176 C1090 128 1220 96 1330 158 C1430 118 1530 130 1600 168 V340 H0z" fill={c.lejos} />
        <path d="M0 262 C140 196 260 206 380 242 C520 176 640 190 760 236 C900 184 1020 206 1130 246 C1270 190 1420 184 1600 244 V340 H0z" fill={c.medio} />
        <path d="M0 306 C180 250 300 262 460 292 C640 244 800 256 960 296 C1140 250 1340 250 1600 300 V340 H0z" fill={c.cerca} />
      </g>
      {([[250, 274], [300, 282], [705, 272], [1240, 276], [1290, 274], [1420, 282]] as const).map(([cx, cy]) => (
        <g transform={`translate(${cx} ${y(cy) - 22})`}>
          <rect width="26" height="17" y="9" fill={c.casa} />
          <path d="M-4 10 L13 -2 L30 10z" fill={c.techo} />
          <rect x="10" y="14" width="6" height="8" fill={c.luz} />
        </g>
      ))}
    </svg>
  );
}

const Luna = () => (
  <g>
    <path d="M1108 22 a46 46 0 1 0 43 64 a38 38 0 1 1 -43 -64z" fill="#fdeec9" />
    {[[90, 60], [220, 100], [360, 40], [520, 70], [690, 36], [830, 84], [900, 30], [980, 70], [1240, 78], [1300, 34], [1400, 96], [1510, 52]].map(([x, y], i) => <circle cx={x} cy={y} r={i % 3 ? 2.2 : 3.4} fill="#dfe6fa" />)}
  </g>
);

/** Puerta de dos hojas cerrada, con su rótulo de almuerzo. 170 × 400, base en y=0. */
export const Puerta = () => (
  <g>
    <text x="85" y="-462" text-anchor="middle" font-size="31" font-weight="760" letter-spacing="-0.500" fill="#ffffff">Fibra del Valle</text>
    <text x="85" y="-436" text-anchor="middle" font-size="17" fill="#fdeec9">Internet para su casa</text>
    <rect x="-16" y="-416" width="202" height="416" fill="#ffffff" />
    <rect x="-16" y="-416" width="16" height="416" fill="#c9d5ee" />
    <rect width="170" height="400" y="-400" fill="#0b6e54" />
    <rect width="85" height="400" y="-400" fill="#0a6049" />
    {[0, 85].map((x) => (
      <g fill="none" stroke="#064434" stroke-width="4">
        <rect x={x + 14} y="-384" width="57" height="150" />
        <rect x={x + 14} y="-214" width="57" height="190" />
        <path d={`M${x + 14} -354 h57 M${x + 14} -324 h57 M${x + 14} -294 h57 M${x + 14} -264 h57`} stroke-width="3" />
      </g>
    ))}
    <path d="M0 -400 h170 v16 H18 L0 -368z" fill="#053a2c" opacity="0.550" />
    <circle cx="76" cy="-190" r="5" fill="#f4ad1f" />
    <circle cx="94" cy="-190" r="5" fill="#f4ad1f" />
    <path d="M52 -262 L85 -296 L118 -262" fill="none" stroke="#fff" stroke-width="2.500" />
    <circle cx="85" cy="-297" r="4" fill="#101b3b" />
    <rect x="21" y="-262" width="132" height="66" rx="4" fill="#053a2c" opacity="0.500" />
    <rect x="25" y="-264" width="130" height="64" rx="4" fill="#fdeec9" />
    <text x="90" y="-238" text-anchor="middle" font-size="19" font-weight="700" fill="#7f2412">Almuerzo</text>
    <text x="90" y="-215" text-anchor="middle" font-size="17" fill="#6b4400">Vuelvo a la 1:00</text>
  </g>
);
