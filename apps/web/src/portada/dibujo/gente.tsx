import type { JSX } from 'preact';

/**
 * Personajes de la portada. Pocas formas y una sola luz, que entra por arriba a la
 * derecha: todo lleva su plano de sombra a la izquierda.
 */
const PIEL = { viejo: ['#b9794f', '#97593a'], asesor: ['#c68a5f', '#a56b45'], lucia: ['#e0ae88', '#c48c66'] } as const;
const PELO = '#1f1a2c';
const CANAS = '#f3f1ea';
const PAJA = ['#f3d587', '#d9ae4e'] as const;

export type Pose = 'recibo' | 'camina' | 'habla' | 'tarjeta' | 'telefono';

const MARINO = ['#16297d', '#0b1b5e', '#2b45ab'] as const;

/** Don Ramón, de perfil. Mira a la derecha; pies en y=500, ala del sombrero en y≈70. */
export function DonRamon({ pose = 'recibo' }: { pose?: Pose }) {
  const [piel, sombra] = PIEL.viejo;
  const camina = pose === 'camina' || pose === 'telefono';
  const brazo = ARMS[pose];
  return (
    <g stroke-linejoin="round">
      {/* pierna de atrás */}
      <path d={camina ? 'M126 300 C140 350 156 392 172 452' : 'M130 300 C136 360 138 410 138 472'} fill="none" stroke="#222845" stroke-width="37" />
      <path d={camina ? 'M156 452 l34 -8 q16 8 26 24 l-2 10 l-52 6 z' : 'M120 470 h36 q22 6 28 22 v8 h-64 z'} fill="#4b2c1f" />
      {/* pierna de adelante */}
      <path d={camina ? 'M100 300 C92 354 78 400 54 446' : 'M100 300 C98 360 98 410 98 474'} fill="none" stroke="#30375c" stroke-width="41" />
      <path d={camina ? 'M34 440 l36 16 l20 26 q-2 12 -10 14 l-58 -30 z' : 'M77 472 h41 q24 6 32 20 v8 H77 z'} fill="#63402c" />

      {brazo.lejos && (
        <g fill="none" stroke-linecap="round">
          <path d={brazo.lejos} stroke={sombra} stroke-width="19" />
        </g>
      )}

      {/* cuello y camisa suelta */}
      <path d="M100 112 h32 l4 44 h-40 z" fill={sombra} />
      <path d="M97 138 C72 146 55 176 54 214 C53 256 66 286 66 326 C94 334 130 334 158 326 C166 288 172 252 163 212 C157 178 148 154 130 139 C120 150 106 149 97 138z" fill="#ffffff" />
      <path d="M97 138 C72 146 55 176 54 214 C53 256 66 286 66 326 C76 329 88 331 100 332 C92 280 78 236 86 188 C89 168 94 152 97 138z" fill="#cfd9ee" />
      <path d="M142 160 C152 200 152 270 146 328" fill="none" stroke="#dfe6f4" stroke-width="3" />

      {/* cabeza */}
      <path d="M98 128 C86 110 86 82 100 66 H144 C147 74 147 82 150 88 C156 96 162 101 161 105 C159 109 152 108 151 110 C152 118 151 128 145 134 C136 143 112 143 98 128z" fill={piel} />
      <path d="M98 128 C86 110 86 82 100 66 H144 C147 72 147 76 148 80 C130 88 116 90 112 104 C110 118 112 130 118 140 C110 138 104 135 98 128z" fill={sombra} />
      <path d="M91 78 C87 96 90 112 97 124 C104 118 106 106 104 96 C108 90 110 84 110 76z" fill={CANAS} />
      <ellipse cx="111" cy="99" rx="6.5" ry="9.500" fill={piel} />
      <path d="M113 94 q-4 5 0 10" fill="none" stroke={sombra} stroke-width="2.4" stroke-linecap="round" />
      <path d="M131 111 C139 102 152 104 160 113 C152 118 140 121 130 118z" fill={CANAS} />
      <path d="M135 84 q7 -4 12 0" fill="none" stroke={CANAS} stroke-width="4" stroke-linecap="round" />
      <ellipse cx="141.500" cy="92.500" rx="2.700" ry="3.200" fill="#1c1420" />
      <path d="M130 95 l-6 3 M130 91 l-6 -1" stroke="#8a4f33" stroke-width="1.800" stroke-linecap="round" />

      {/* sombrero de junco */}
      <g transform="rotate(-3 122 66)">
        <path d="M89 66 C89 42 95 25 109 24 C115 30 127 30 134 24 C149 26 155 44 156 66z" fill={PAJA[0]} />
        <path d="M89 66 C89 42 95 25 109 24 C110 25 112 27 114 28 C104 36 101 50 102 66z" fill={PAJA[1]} />
        <path d="M89 66 C89 61 89 57 90 52 C112 58 134 58 155 52 C156 57 156 61 156 66z" fill="#0b1b5e" />
        <path d="M54 64 C70 74 96 76 122 76 C150 76 176 72 190 60 C182 74 156 84 122 84 C88 84 62 78 54 64z" fill={PAJA[1]} />
        <path d="M54 64 C74 58 92 62 122 63 C152 62 172 56 190 60 C176 72 150 77 122 77 C96 77 70 74 54 64z" fill={PAJA[0]} />
      </g>

      {brazo.objeto}
      {/* brazo de adelante */}
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d={brazo.cerca} stroke={piel} stroke-width="20" />
        <path d={brazo.manga} stroke="#eef2fb" stroke-width="36" />
      </g>
      <circle cx={brazo.mano[0]} cy={brazo.mano[1]} r="12.500" fill={piel} />
      {brazo.dedos && <path d={brazo.dedos} fill="none" stroke={piel} stroke-width="7.500" stroke-linecap="round" />}
    </g>
  );
}

const Recibo = () => (
  <g transform="translate(176 172) rotate(12)">
    <path d="M0 0 h46 v62 l-5.750 -5 l-5.750 5 l-5.750 -5 l-5.750 5 l-5.750 -5 l-5.750 5 l-5.750 -5 l-5.750 5z" fill="#fffdf6" />
    <path d="M7 9 h18" stroke="#1237d8" stroke-width="5" />
    <path d="M7 21 h32 M7 29 h32 M7 37 h20" stroke="#9aa6bd" stroke-width="2.800" />
    <path d="M27 46 h12" stroke="#c8281e" stroke-width="5" />
  </g>
);
const Tarjeta = () => (
  <g transform="translate(212 242) rotate(-4)">
    <rect width="44" height="28" rx="4" fill="#ffc800" />
    <rect y="6" width="44" height="6" fill="#0b1b5e" />
    <rect x="6" y="17" width="9" height="6" rx="1.500" fill="#ffffff" />
  </g>
);
const Telefono = () => (
  <g transform="translate(186 150) rotate(10)">
    <rect width="25" height="46" rx="5" fill="#0a1444" />
    <rect x="3" y="4" width="19" height="36" rx="2" fill="#d8f5e7" />
    <path d="m8 21 4 4 7 -8" fill="none" stroke="#087a4c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
  </g>
);

const ARMS: Record<Pose, { manga: string; cerca: string; mano: [number, number]; dedos?: string; lejos?: string; objeto?: JSX.Element }> = {
  recibo: { manga: 'M103 172 C102 196 104 214 110 234', cerca: 'M110 240 C128 246 156 242 182 228', mano: [186, 226], dedos: 'M186 226 l12 -8', objeto: <Recibo /> },
  camina: { manga: 'M103 172 C98 196 88 214 78 230', cerca: 'M78 232 C78 252 86 270 98 286', mano: [101, 290], lejos: 'M128 190 C150 214 164 232 178 262' },
  habla: { manga: 'M103 172 C102 196 106 212 116 230', cerca: 'M116 234 C140 226 164 206 184 184', mano: [188, 180], dedos: 'M188 180 l16 -10 M190 184 l18 -2' },
  tarjeta: { manga: 'M103 172 C102 196 106 214 116 234', cerca: 'M116 240 C142 258 176 266 206 262', mano: [211, 262], objeto: <Tarjeta /> },
  telefono: { manga: 'M103 172 C102 196 108 212 118 228', cerca: 'M118 232 C142 226 168 206 188 192', mano: [193, 190], objeto: <Telefono />, lejos: 'M120 190 C104 216 92 236 84 262' },
};

/** Asesor con diadema. Origen: centro de la cara. Ocupa de y=-60 a y=230. */
export function Asesor({ saluda = true }: { saluda?: boolean }) {
  const [piel, sombra] = PIEL.asesor;
  return (
    <g>
      <path d="M-15 24 h30 v40 h-30z" fill={sombra} />
      {/* camisa polo: cuello con filo amarillo, dos botones y el punto con ondas en el pecho */}
      <path d="M-104 240 C-106 128 -84 88 -22 62 C-10 76 10 76 22 62 C84 88 106 128 104 240z" fill={MARINO[0]} />
      <path d="M-104 240 C-106 128 -84 88 -22 62 C-20 65 -17 68 -14 70 C-44 110 -56 170 -52 240z" fill={MARINO[1]} />
      <path d="M-9 74 h18 v58 h-18z" fill={MARINO[1]} />
      <circle cx="0" cy="104" r="2.600" fill="#fff" />
      <circle cx="0" cy="121" r="2.600" fill="#fff" />
      <path d="M-24 58 C-32 66 -38 78 -36 92 L-5 78 L0 98 L5 78 L36 92 C38 78 32 66 24 58 C12 74 -12 74 -24 58z" fill={MARINO[2]} />
      <path d="M-36 92 L-5 78 L0 98 L5 78 L36 92" fill="none" stroke="#ffc800" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="42" cy="132" r="5" fill="#ffc800" />
      <path d="M51 123 a13 13 0 0 1 0 18 M58 116 a23 23 0 0 1 0 32" fill="none" stroke="#ffc800" stroke-width="3.200" stroke-linecap="round" />
      {saluda && (
        <g class="saludo">
          <path d="M74 214 C104 180 112 140 106 96" fill="none" stroke={MARINO[0]} stroke-width="42" stroke-linecap="round" />
          <path d="M86.500 104 L128 98" fill="none" stroke="#ffc800" stroke-width="5" />
          <path d="M107 98 C107 82 107 66 106 52" fill="none" stroke={piel} stroke-width="21" />
          <circle cx="106" cy="38" r="17.500" fill={piel} />
          <path d="M94 30 L87 8 M102 24 L99 -1 M111 24 L113 0 M119 30 L126 11 M92 44 L79 34" fill="none" stroke={piel} stroke-width="8.500" stroke-linecap="round" />
          <path d="M96 46 q9 6 20 0" fill="none" stroke={sombra} stroke-width="2.500" stroke-linecap="round" />
        </g>
      )}
      <Cara piel={piel} sombra={sombra} />
      {/* barba corta */}
      <path d="M-31 2 C-30 30 -14 45 0 45 C14 45 30 30 31 2 C27 12 22 15 13 14 C6 10 -6 10 -13 14 C-22 15 -27 12 -31 2z" fill={PELO} />
      <path d="M-12 20 C-6 23 6 23 12 20 C9 31 -9 31 -12 20z" fill="#fff" />
      {/* pelo */}
      <path d="M-34 0 C-42 -44 -20 -62 6 -58 C32 -58 42 -34 34 0 C32 -12 29 -20 22 -27 C6 -20 -12 -22 -24 -30 C-31 -20 -32 -10 -34 0z" fill={PELO} />
      <Diadema />
    </g>
  );
}

function Cara({ piel, sombra }: { piel: string; sombra: string }) {
  return (
    <>
      <ellipse cx="-32" cy="2" rx="6.500" ry="10" fill={sombra} />
      <ellipse cx="32" cy="2" rx="6.500" ry="10" fill={piel} />
      <path d="M-32 -12 C-32 -46 32 -46 32 -12 C32 14 25 30 13 39 C6 44 -6 44 -13 39 C-25 30 -32 14 -32 -12z" fill={piel} />
      <path d="M-32 -12 C-32 -30 -24 -38 -12 -39 C-20 -12 -19 18 -2 42 C-7 42 -10 41 -13 39 C-25 30 -32 14 -32 -12z" fill={sombra} opacity="0.550" />
      <path d="M-21 -12 C-17 -17 -11 -19 -6 -17 M6 -17 C11 -19 17 -17 21 -12" fill="none" stroke={PELO} stroke-width="3.200" stroke-linecap="round" />
      <ellipse cx="-13" cy="-3" rx="3.400" ry="4.200" fill={PELO} />
      <ellipse cx="13" cy="-3" rx="3.400" ry="4.200" fill={PELO} />
      <circle cx="-11.800" cy="-4.600" r="1.200" fill="#fff" />
      <circle cx="14.200" cy="-4.600" r="1.200" fill="#fff" />
      <path d="M2 -3 C7 6 7 10 -1 11" fill="none" stroke={sombra} stroke-width="2.800" stroke-linecap="round" />
    </>
  );
}

const Diadema = () => (
  <g fill="none" stroke-linecap="round">
    <path d="M-37 -4 C-46 -82 48 -82 37 -4" stroke="#ffc800" stroke-width="6" />
    <path d="M-36 10 C-34 28 -26 34 -16 35" stroke="#0a1444" stroke-width="3.5" />
    <rect x="-43" y="-12" width="13" height="26" rx="6" fill="#ffc800" />
    <rect x="30" y="-12" width="13" height="26" rx="6" fill="#ffc800" />
    <circle cx="-13" cy="35" r="4.5" fill="#0a1444" />
  </g>
);

/** Lucía, la asistente virtual: saco marino, blusa blanca y moño, como en su retrato. */
export function Lucia({ saluda = false }: { saluda?: boolean }) {
  const [piel, sombra] = PIEL.lucia;
  return (
    <g>
      {/* moño */}
      <circle cx="13" cy="-60" r="17" fill={PELO} />
      <path d="M-13 24 h26 v42 h-26z" fill={sombra} />
      <path d="M-26 62 L0 118 L26 62 L14 54 H-14z" fill="#fff" />
      <path d="M-96 240 C-98 132 -80 92 -24 64 L0 128 L24 64 C80 92 98 132 96 240z" fill="#33508f" />
      <path d="M-96 240 C-98 132 -80 92 -24 64 L-18 80 C-46 118 -52 176 -48 240z" fill="#263d76" />
      <path d="M-24 64 L-44 84 L-28 96 L-34 104 L0 150 L34 104 L28 96 L44 84 L24 64 L0 128z" fill="#4362a8" />
      <path d="M-2 128 h4 v112 h-4z" fill="#263d76" />
      {saluda && (
        <g class="saludo">
          <path d="M70 214 C98 180 106 140 102 98" fill="none" stroke="#33508f" stroke-width="38" stroke-linecap="round" />
          <path d="M102 98 V56" fill="none" stroke={piel} stroke-width="18" />
          <circle cx="102" cy="42" r="15.500" fill={piel} />
          <path d="M92 35 L86 15 M99 29 L97 6 M107 29 L109 7 M114 35 L121 18 M90 48 L78 39" fill="none" stroke={piel} stroke-width="7.500" stroke-linecap="round" />
        </g>
      )}
      <Cara piel={piel} sombra={sombra} />
      <path d="M-13 20 C-6 24 6 24 13 20 C9 30 -9 30 -13 20z" fill="#fff" />
      <path d="M-14 19.500 C-6 23.500 6 23.500 14 19.500" fill="none" stroke="#a8483c" stroke-width="2.600" stroke-linecap="round" />
      <path d="M-33 6 C-44 -40 -22 -60 4 -57 C32 -58 44 -34 33 6 C33 -10 28 -24 14 -34 C-2 -22 -24 -22 -30 -12 C-32 -6 -33 0 -33 6z" fill={PELO} />
      <circle cx="-32" cy="15" r="2.600" fill="#ffc800" />
      <circle cx="32" cy="15" r="2.600" fill="#ffc800" />
    </g>
  );
}

/** Perro aguacatero en su siesta. Unos 150 de ancho, base en y=60. */
export const Perro = () => (
  <g>
    <path d="M14 60 C0 44 10 16 48 10 C88 4 126 16 134 42 C136 52 132 60 126 60z" fill="#c98a4b" />
    <path d="M14 60 C0 44 10 16 48 10 C34 24 34 46 50 60z" fill="#a76c35" />
    <path d="M100 60 C92 40 104 26 124 26 C142 26 156 38 160 50 C162 57 156 60 150 60z" fill="#dba364" />
    <path d="M110 28 C104 34 102 46 108 54 C118 50 122 38 120 27z" fill="#8a5526" />
    <path d="M134 43 q5 4 10 1" fill="none" stroke="#4a2c14" stroke-width="2.600" stroke-linecap="round" />
    <circle cx="158" cy="50" r="4" fill="#2d1c12" />
    <path d="M40 60 h44 q10 0 12 -8 q-26 -10 -56 8z" fill="#dba364" />
  </g>
);

/** El mismo perro, despierto: va detrás de don Ramón. Unos 170 de ancho, patas en y=110. */
export const PerroAndando = () => (
  <g stroke-linecap="round" stroke-linejoin="round">
    <path d="M52 66 L34 104 h10 M118 66 L132 104 h10" fill="none" stroke="#a76c35" stroke-width="12" />
    <path d="M24 46 C6 38 0 22 6 6" fill="none" stroke="#c98a4b" stroke-width="10" />
    <path d="M20 44 C40 32 92 34 122 28 C140 34 138 66 122 72 C96 78 60 74 34 74 C20 70 14 54 20 44z" fill="#c98a4b" />
    <path d="M20 44 C28 39 40 37 54 36 C40 50 42 64 52 75 C46 75 40 74 34 74 C20 70 14 54 20 44z" fill="#a76c35" />
    <path d="M42 68 L56 104 h10 M108 66 L100 104 h10" fill="none" stroke="#c98a4b" stroke-width="13" />
    <path d="M112 44 C108 22 122 6 142 8 C152 9 158 16 170 22 C178 26 178 34 170 37 C156 40 148 44 140 52 C128 58 116 56 112 44z" fill="#dba364" />
    <path d="M128 10 C120 16 116 30 122 40 C132 38 138 26 138 14z" fill="#8a5526" />
    <circle cx="149" cy="21" r="2.800" fill="#2d1c12" />
    <circle cx="174" cy="27" r="4" fill="#2d1c12" />
  </g>
);

/**
 * Don Ramón de espaldas, de los hombros para arriba. Centro en x=0, base en y=0. El
 * cabello sale de debajo del ala, sin piel encima, y se afina sobre una nuca
 * ancha: con piel arriba o el cuello angosto parecería una mascarilla.
 */
export const DonRamonDeEspaldas = () => {
  const [piel, sombra] = PIEL.viejo;
  return (
    <g>
      <path d="M-196 0 C-196 -66 -150 -92 -62 -104 H62 C150 -92 196 -66 196 0z" fill="#ffffff" />
      <path d="M-196 0 C-196 -66 -150 -92 -62 -104 h30 C-90 -84 -118 -50 -120 0z" fill="#cfd9ee" />
      <path d="M0 -84 V0" stroke="#dfe6f4" stroke-width="5" />
      {/* nuca: casi tan ancha como la cabeza, con sus dos pliegues */}
      <path d="M-58 -190 H58 L56 -130 C57 -116 64 -106 74 -100 L56 -70 H-56 L-74 -100 C-64 -106 -57 -116 -56 -130z" fill={piel} />
      <path d="M-58 -190 H-24 C-32 -150 -32 -108 -26 -70 H-56 L-74 -100 C-64 -106 -57 -116 -56 -130z" fill={sombra} />
      <path d="M-32 -113 C-12 -107 14 -107 34 -113 M-22 -100 C-8 -96 10 -96 24 -100" fill="none" stroke="#8a4f33" stroke-width="3.5" stroke-linecap="round" opacity="0.6" />
      <path d="M-78 -108 C-38 -84 38 -84 78 -108 l14 20 C40 -54 -40 -54 -92 -88z" fill="#f7f9fe" />
      <path d="M-78 -108 C-62 -98 -46 -93 -30 -91 L-38 -65 C-58 -70 -76 -78 -92 -88z" fill="#cfd9ee" />
      {/* orejas, detrás del cabello */}
      <ellipse cx="-72" cy="-190" rx="13" ry="22" fill={sombra} />
      <ellipse cx="72" cy="-190" rx="13" ry="22" fill={piel} />
      {/* cabello corto: nace bajo el ala, rodea las orejas y se afina hacia la nuca */}
      <path d="M-70 -234 H70 C73 -210 70 -190 61 -174 C60 -160 57 -150 50 -142 C38 -134 24 -138 14 -130 C8 -125 -8 -125 -14 -130 C-24 -138 -38 -134 -50 -142 C-57 -150 -60 -160 -61 -174 C-70 -190 -73 -210 -70 -234z" fill="#dcdfe8" />
      <path d="M-70 -234 H-26 C-38 -204 -38 -168 -27 -136 C-35 -136 -43 -137 -50 -142 C-57 -150 -60 -160 -61 -174 C-70 -190 -73 -210 -70 -234z" fill="#b1b7ca" />
      <path d="M-12 -194 C-16 -174 -14 -156 -8 -142 M8 -188 C9 -170 8 -158 5 -146 M30 -194 C31 -174 27 -158 19 -146 M50 -190 C50 -174 46 -162 38 -152" fill="none" stroke="#b9bfd0" stroke-width="3.5" stroke-linecap="round" />
      {/* sombrero de junco, inclinado un poco hacia adelante */}
      <path d="M-74 -226 C-76 -290 -54 -326 -22 -328 C-10 -318 10 -318 22 -328 C54 -326 76 -290 74 -226z" fill={PAJA[0]} />
      <path d="M-74 -226 C-76 -290 -54 -326 -22 -328 C-18 -325 -14 -323 -10 -321 C-34 -302 -40 -268 -36 -226z" fill={PAJA[1]} />
      <path d="M-74 -226 C-75 -238 -74 -248 -73 -258 C-40 -246 40 -246 73 -258 C74 -248 75 -238 74 -226z" fill="#0b1b5e" />
      <path d="M-164 -236 C-120 -208 -60 -200 0 -200 C60 -200 120 -208 164 -236 C146 -262 104 -240 0 -238 C-104 -240 -146 -262 -164 -236z" fill={PAJA[0]} />
      <path d="M-164 -236 C-120 -208 -60 -200 0 -200 C60 -200 120 -208 164 -236 C120 -222 60 -216 0 -216 C-60 -216 -120 -222 -164 -236z" fill={PAJA[1]} />
    </g>
  );
};
