import type { JSX } from 'preact';

/**
 * Personajes de la portada. Pocas formas, una sola luz: el sol de mediodía entra
 * por arriba a la derecha, así que todo lleva su plano de sombra a la izquierda.
 */
const PIEL = { viejo: ['#b9794f', '#97593a'], asesor: ['#c68a5f', '#a56b45'], lucia: ['#e0ae88', '#c48c66'] } as const;
const PELO = '#1f1a2c';
const CANAS = '#f3f1ea';
const PAJA = ['#f3d587', '#d9ae4e'] as const;

export type Pose = 'recibo' | 'camina' | 'habla' | 'tarjeta' | 'telefono';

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
        <path d="M89 66 C89 61 89 57 90 52 C112 58 134 58 155 52 C156 57 156 61 156 66z" fill="#7a2415" />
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
    <path d="M7 9 h18" stroke="#1f3fa8" stroke-width="5" />
    <path d="M7 21 h32 M7 29 h32 M7 37 h20" stroke="#9aa6bd" stroke-width="2.800" />
    <path d="M27 46 h12" stroke="#b83a22" stroke-width="5" />
  </g>
);
const Tarjeta = () => (
  <g transform="translate(212 216) rotate(-8)">
    <rect width="44" height="28" rx="4" fill="#f4ad1f" />
    <rect y="6" width="44" height="6" fill="#6b4400" />
    <rect x="6" y="17" width="9" height="6" rx="1.500" fill="#fff6dd" />
  </g>
);
const Telefono = () => (
  <g transform="translate(186 150) rotate(10)">
    <rect width="25" height="46" rx="5" fill="#101b3b" />
    <rect x="3" y="4" width="19" height="36" rx="2" fill="#d3efe5" />
  </g>
);

const ARMS: Record<Pose, { manga: string; cerca: string; mano: [number, number]; dedos?: string; lejos?: string; objeto?: JSX.Element }> = {
  recibo: { manga: 'M103 172 C102 196 104 214 110 234', cerca: 'M110 240 C128 246 156 242 182 228', mano: [186, 226], dedos: 'M186 226 l12 -8', objeto: <Recibo /> },
  camina: { manga: 'M103 172 C98 196 88 214 78 230', cerca: 'M78 232 C78 252 86 270 98 286', mano: [101, 290], lejos: 'M128 190 C150 214 164 232 178 262' },
  habla: { manga: 'M103 172 C102 196 106 212 116 230', cerca: 'M116 234 C140 226 164 206 184 184', mano: [188, 180], dedos: 'M188 180 l16 -10 M190 184 l18 -2' },
  tarjeta: { manga: 'M103 172 C102 196 106 214 116 234', cerca: 'M116 240 C144 250 178 248 208 238', mano: [213, 237], objeto: <Tarjeta /> },
  telefono: { manga: 'M103 172 C102 196 108 212 118 228', cerca: 'M118 232 C142 226 168 206 188 192', mano: [193, 190], objeto: <Telefono />, lejos: 'M120 190 C104 216 92 236 84 262' },
};

/** Asesor con diadema. Origen: centro de la cara. Ocupa de y=-60 a y=230. */
export function Asesor({ saluda = true }: { saluda?: boolean }) {
  const [piel, sombra] = PIEL.asesor;
  return (
    <g>
      <path d="M-15 24 h30 v40 h-30z" fill={sombra} />
      {/* camisa */}
      <path d="M-104 240 C-106 128 -84 88 -22 62 C-10 76 10 76 22 62 C84 88 106 128 104 240z" fill="#0b6e54" />
      <path d="M-104 240 C-106 128 -84 88 -22 62 C-20 65 -17 68 -14 70 C-44 110 -56 170 -52 240z" fill="#085743" />
      <path d="M-24 58 C-32 66 -36 76 -34 88 L-4 76 L0 96 L4 76 L34 88 C36 76 32 66 24 58 C12 74 -12 74 -24 58z" fill="#0f8a69" />
      {saluda && (
        <g class="saludo">
          <path d="M74 214 C104 180 112 140 106 96" fill="none" stroke="#0b6e54" stroke-width="42" stroke-linecap="round" />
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
    <path d="M-37 -4 C-46 -82 48 -82 37 -4" stroke="#f4ad1f" stroke-width="6" />
    <path d="M-36 10 C-34 28 -26 34 -16 35" stroke="#101b3b" stroke-width="3.500" />
    <rect x="-43" y="-12" width="13" height="26" rx="6" fill="#f4ad1f" />
    <rect x="30" y="-12" width="13" height="26" rx="6" fill="#f4ad1f" />
    <circle cx="-13" cy="35" r="4.500" fill="#101b3b" />
  </g>
);

/** Lucía, la asistente virtual: saco azul, camisa blanca y moño, como en el tótem. */
export function Lucia({ saluda = false }: { saluda?: boolean }) {
  const [piel, sombra] = PIEL.lucia;
  return (
    <g>
      {/* moño */}
      <circle cx="13" cy="-60" r="17" fill={PELO} />
      <path d="M-13 24 h26 v42 h-26z" fill={sombra} />
      <path d="M-26 62 L0 118 L26 62 L14 54 H-14z" fill="#fff" />
      <path d="M-96 240 C-98 132 -80 92 -24 64 L0 128 L24 64 C80 92 98 132 96 240z" fill="#2c50c4" />
      <path d="M-96 240 C-98 132 -80 92 -24 64 L-18 80 C-46 118 -52 176 -48 240z" fill="#1f3fa8" />
      <path d="M-24 64 L-44 84 L-28 96 L-34 104 L0 150 L34 104 L28 96 L44 84 L24 64 L0 128z" fill="#3b60d8" />
      <path d="M-2 128 h4 v112 h-4z" fill="#1f3fa8" />
      {saluda && (
        <g class="saludo">
          <path d="M70 214 C98 180 106 140 102 98" fill="none" stroke="#2c50c4" stroke-width="38" stroke-linecap="round" />
          <path d="M102 98 V56" fill="none" stroke={piel} stroke-width="18" />
          <circle cx="102" cy="42" r="15.500" fill={piel} />
          <path d="M92 35 L86 15 M99 29 L97 6 M107 29 L109 7 M114 35 L121 18 M90 48 L78 39" fill="none" stroke={piel} stroke-width="7.500" stroke-linecap="round" />
        </g>
      )}
      <Cara piel={piel} sombra={sombra} />
      <path d="M-13 20 C-6 24 6 24 13 20 C9 30 -9 30 -13 20z" fill="#fff" />
      <path d="M-14 19.500 C-6 23.500 6 23.500 14 19.500" fill="none" stroke="#a8483c" stroke-width="2.600" stroke-linecap="round" />
      <path d="M-33 6 C-44 -40 -22 -60 4 -57 C32 -58 44 -34 33 6 C33 -10 28 -24 14 -34 C-2 -22 -24 -22 -30 -12 C-32 -6 -33 0 -33 6z" fill={PELO} />
      <circle cx="-32" cy="15" r="2.600" fill="#f4ad1f" />
      <circle cx="32" cy="15" r="2.600" fill="#f4ad1f" />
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
