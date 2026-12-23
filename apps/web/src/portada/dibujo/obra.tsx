import { Logo } from '../../ui/logo.tsx';
import { DonRamonDeEspaldas } from './gente.tsx';

/** El cable que todavía no llega: el conector encendido de un lado y el puerto vacío del otro. */
export const Conector = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox="0 0 220 120" aria-hidden="true">
    <path d="M0 60 H56" stroke="#ffc800" stroke-width="10" />
    <path d="M40 48 h26 v24 h-26z" fill="#e0a600" />
    <rect x="62" y="30" width="62" height="60" rx="11" fill="#ffc800" />
    <path d="M62 41 q0 -11 11 -11 h7 v60 h-7 q-11 0 -11 -11z" fill="#e0a600" />
    <path d="M86 30 v-10 q0 -4 4 -4 h14 q4 0 4 4 v10z" fill="#e0a600" />
    <rect x="124" y="44" width="22" height="32" rx="4" fill="#0b1b5e" />
    <path d="M146 60 h10" stroke="#33c6ff" stroke-width="9" stroke-linecap="round" />
    <rect x="178" y="26" width="42" height="68" rx="10" fill="#0b1b5e" />
    <rect x="178" y="43" width="26" height="34" rx="4" fill="#8ea4de" />
  </svg>
);

/** El viaje que se ahorra: la camioneta con la maleta arriba, camino a otra oficina. */
export const Camino = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox="0 0 1440 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <rect y="184" width="1440" height="36" fill="#0b1b5e" />
    <path d="M0 202 H1440" stroke="#ffffff" stroke-width="4" stroke-dasharray="46 34" />
    {/* rótulo con oficinas de verdad */}
    <g class="via" transform="translate(1040 0)">
      <path d="M44 96 V186 M196 96 V186" stroke="#0b1b5e" stroke-width="9" />
      <rect x="0" y="6" width="240" height="104" rx="12" fill="#1237d8" />
      <rect x="6" y="12" width="228" height="92" rx="8" fill="none" stroke="#ffffff" stroke-width="3" />
      <text x="22" y="50" font-size="23" font-weight="700" fill="#ffffff">La Esperanza</text>
      <text x="22" y="85" font-size="23" font-weight="700" fill="#ffffff">Choluteca</text>
      <g fill="none" stroke="#ffc800" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M194 42 h22 m-9 -9 9 9 -9 9 M194 77 h22 m-9 -9 9 9 -9 9" /></g>
    </g>
    <g transform="translate(590 40)">
      {/* maleta y rejilla */}
      <path d="M84 24 h146" stroke="#0a1444" stroke-width="5" stroke-linecap="round" />
      <path d="M104 24 v8 M210 24 v8" stroke="#0a1444" stroke-width="5" />
      <rect x="118" y="-16" width="66" height="38" rx="7" fill="#c8281e" />
      <path d="M138 -16 v-8 h26 v8" fill="none" stroke="#c8281e" stroke-width="5" />
      <path d="M132 -16 v38 M170 -16 v38" stroke="#8f1a12" stroke-width="5" />
      {/* carrocería */}
      <path d="M8 60 q0 -28 28 -28 h194 q16 0 26 12 l28 34 30 8 q16 5 16 22 v30 q0 6 -6 6 H14 q-6 0 -6 -6z" fill="#ffffff" />
      <path d="M8 108 h322 v30 q0 6 -6 6 H14 q-6 0 -6 -6z" fill="#1237d8" />
      <path d="M8 60 q0 -28 28 -28 h14 q-22 4 -22 28 v84 H14 q-6 0 -6 -6z" fill="#0a1444" opacity="0.120" />
      <path d="M214 46 h16 q9 0 15 7 l22 26 h-53z" fill="#bcdcff" />
      <path d="M182 46 h20 v33 h-20z" fill="#bcdcff" />
      <path d="M208 40 v98" stroke="#d5dff5" stroke-width="3" />
      <rect x="318" y="94" width="13" height="12" rx="4" fill="#ffc800" />
      <svg x="50" y="50" width="112" height="42"><Logo alto={42} /></svg>
      {[72, 268].map((x) => (
        <g key={x}>
          <circle cx={x} cy="142" r="25" fill="#0a1444" />
          <circle cx={x} cy="142" r="11" fill="#cfd6e8" />
        </g>
      ))}
    </g>
  </svg>
);

/** Lo que alcanza a leer quien está detrás en la fila. */
export const SobreElHombro = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox="0 0 460 520" role="img" aria-label="La pantalla del tótem vista por encima del hombro de don Ramón: solo dice Ramón M. y L 999.99. El teléfono y la dirección no salen.">
    <defs>
      <linearGradient id="hombro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0a1a6e" /><stop offset="0.500" stop-color="#1237c4" /><stop offset="1" stop-color="#1a5cff" /></linearGradient>
      <clipPath id="hombro-c"><rect width="460" height="520" rx="28" /></clipPath>
    </defs>
    <g clip-path="url(#hombro-c)">
      <rect width="460" height="520" fill="url(#hombro)" />
      <g fill="none" stroke-linecap="round">
        {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M-10 ${70 + i * 22} C130 ${150 + i * 8} 300 ${20 + i * 6} 470 ${110 + i * 26}`} stroke={i % 2 ? '#ffffff' : '#33c6ff'} stroke-width={i % 2 ? 1.5 : 3} opacity="0.350" />)}
      </g>
      <rect x="44" y="40" width="372" height="330" rx="26" fill="#ffffff" />
      <text x="76" y="92" font-size="24" font-weight="600" fill="#475067">Buenas tardes,</text>
      <text x="76" y="136" font-size="42" font-weight="800" letter-spacing="-1" fill="#0b1b5e">Ramón M.</text>
      <path d="M76 162 H384" stroke="#cfd6e8" stroke-width="2" />
      <text x="76" y="200" font-size="24" font-weight="600" fill="#475067">Debe</text>
      <text x="76" y="254" font-size="56" font-weight="800" letter-spacing="-1.500" fill="#0b1b5e">L 999.99</text>
      <g transform="translate(236 606)"><DonRamonDeEspaldas /></g>
    </g>
  </svg>
);
