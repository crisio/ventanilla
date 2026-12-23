/** Pared a medio pintar: bloque de obra gris con la brocha detenida en el borde. */
export const Bloques = ({ class: cls }: { class?: string }) => (
  <svg class={cls} width="100%" height="100%" aria-hidden="true">
    <defs>
      <pattern id="bloques" width="152" height="112" patternUnits="userSpaceOnUse">
        <rect width="152" height="112" fill="#d7dcdc" />
        <path d="M0 55 H152 M0 111 H152 M75 0 V55 M1 56 V112 M151 56 V112" stroke="#cbd1d1" stroke-width="4" />
        <path d="M78 58 h70 v50 h-70z" fill="#d3d9d9" />
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#bloques)" />
  </svg>
);

/** Borde de pintura: brochazos verticales que terminan a distinta altura. */
export const Borde = ({ class: cls, color }: { class?: string; color: string }) => (
  <svg class={cls} viewBox="0 0 80 700" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 0 H52 C60 30 44 58 50 92 C58 120 74 130 66 170 C58 200 40 214 48 256 C54 290 72 300 64 342 C56 372 38 380 46 420 C52 452 70 462 62 506 C54 540 42 552 52 594 C60 628 66 640 54 700 H0z" fill={color} />
  </svg>
);

export const Rodillo = ({ class: cls, color }: { class?: string; color: string }) => (
  <svg class={cls} viewBox="0 0 150 210" aria-hidden="true">
    <path d="M118 34 H134 Q142 34 142 44 V84 Q142 94 132 94 H78 Q70 94 70 104 V122" fill="none" stroke="#46506e" stroke-width="7" stroke-linecap="round" />
    <path d="M58 120 h24 l-3 80 q-1 8 -9 8 q-8 0 -9 -8z" fill="#f4ad1f" />
    <path d="M58 120 h9 l-1 88 q-4 -2 -5 -8z" fill="#c98509" />
    <rect x="6" y="10" width="112" height="48" rx="12" fill={color} />
    <path d="M18 10 h88 q12 0 12 12 v2 H6 v-2 q0 -12 12 -12z" fill="#fff" opacity="0.220" />
  </svg>
);

/** Postigos entornados: la ventanilla cuando no está en uso. */
export const Postigos = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox="0 0 380 520" aria-hidden="true">
    <defs><clipPath id="arco-postigo"><path d="M50 470 V190 A140 140 0 0 1 330 190 V470z" /></clipPath></defs>
    <path d="M24 470 V190 A166 166 0 0 1 356 190 V470z" fill="#ffffff" />
    <path d="M24 470 V190 A166 166 0 0 1 170 25 L174 51 A140 140 0 0 0 50 190 V470z" fill="#c4ddd4" />
    <g clip-path="url(#arco-postigo)">
      <rect x="50" y="40" width="280" height="440" fill="#1f3fa8" />
      <rect x="50" y="40" width="138" height="440" fill="#1a3591" />
      {[0, 142].map((x) => (
        <g>
          {Array.from({ length: 11 }, (_, i) => (
            <path d={`M${x + 66} ${92 + i * 34} h106 v18 h-106z`} fill={x ? '#2c50c4' : '#2546b4'} />
          ))}
          {Array.from({ length: 11 }, (_, i) => <path d={`M${x + 66} ${110 + i * 34} h106 v6 h-106z`} fill="#142a72" />)}
        </g>
      ))}
      <rect x="186" y="40" width="8" height="440" fill="#0b1840" />
    </g>
    <g transform="translate(190 286)">
      <path d="M-17 -8 V-24 A17 17 0 0 1 17 -24 V-8" fill="none" stroke="#fdeec9" stroke-width="8" />
      <rect x="-28" y="-10" width="56" height="46" rx="8" fill="#f4ad1f" />
      <path d="M-28 -2 q0 -8 8 -8 h8 v46 h-8 q-8 0 -8 -8z" fill="#c98509" />
      <circle cx="0" cy="10" r="6" fill="#101b3b" />
      <path d="M0 12 v10" stroke="#101b3b" stroke-width="5" stroke-linecap="round" />
    </g>
    <rect x="4" y="468" width="372" height="26" rx="5" fill="#ffffff" />
    <rect x="4" y="486" width="372" height="8" rx="3" fill="#c4ddd4" />
  </svg>
);

/** La carretera: una paila con la valija atrás, camino a la siguiente oficina. */
export const Camino = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox="0 0 1600 210" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <path d="M0 96 C170 34 330 40 500 92 C690 26 900 30 1080 88 C1250 40 1440 44 1600 84 V210 H0z" fill="#e69c0d" />
    <path d="M0 142 C240 92 470 100 700 138 C960 96 1280 98 1600 140 V210 H0z" fill="#cf8805" />
    <rect y="172" width="1600" height="38" fill="#46506e" />
    <path d="M0 192 H1600" stroke="#fdeec9" stroke-width="4" stroke-dasharray="44 34" />
    <g transform="translate(690 86)">
      <path d="M4 96 h236 l-12 8 H-8z" fill="#101b3b" opacity="0.350" />
      <rect x="22" y="14" width="46" height="34" rx="4" fill="#7f2412" />
      <path d="M36 14 v-6 h18 v6" fill="none" stroke="#7f2412" stroke-width="5" />
      <path d="M30 14 v34 M60 14 v34" stroke="#5a180b" stroke-width="4" />
      <path d="M0 44 H98 L112 6 q3 -8 12 -8 h42 q8 0 13 7 l23 35 l28 8 q10 3 10 13 v23 H0z" fill="#1f3fa8" />
      <path d="M0 44 H98 L112 6 q3 -8 12 -8 l-14 46 v40 H0z" fill="#142a72" opacity="0.550" />
      <path d="M120 40 L130 9 h20 v31z M157 9 h8 q4 0 7 4 l18 27 h-33z" fill="#dfe6fa" />
      <circle cx="141" cy="27" r="9" fill="#7a4a2e" />
      <path d="M150 48 v36" stroke="#142a72" stroke-width="3" />
      <rect x="226" y="54" width="14" height="10" rx="3" fill="#fdeec9" />
      <rect x="0" y="78" width="240" height="8" fill="#101b3b" />
      {[50, 194].map((x) => (
        <g>
          <circle cx={x} cy="82" r="21" fill="#101b3b" />
          <circle cx={x} cy="82" r="9" fill="#ccd5d8" />
        </g>
      ))}
    </g>
  </svg>
);
