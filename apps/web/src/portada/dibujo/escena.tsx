import { Puerta, Ventanilla } from './fachada.tsx';
import { Asesor, DonRamon, Lucia, Perro } from './gente.tsx';

/** Medidas que también usa el CSS: pared, zócalo y acera siguen esta escala. */
const ANCHO = 860;
const ALTO = 640;
const ACERA = 74;
const PISO = ALTO - ACERA;

/** Mediodía en la oficina: la puerta cerrada por almuerzo y alguien en la ventanilla. */
export const Escena = ({ class: cls }: { class?: string }) => (
  <svg class={cls} viewBox={`0 0 ${ANCHO} ${ALTO}`} role="img" aria-label="Fachada de una oficina a mediodía. La puerta está cerrada por almuerzo y, en la ventanilla de al lado, un asesor saluda por video a un señor de sombrero que trae su recibo.">
    <path d={`M36 ${PISO + 38} L96 ${PISO + 14} H210 L196 ${PISO + 38}z`} fill="#101b3b" opacity="0.220" />
    <g transform={`translate(408 ${PISO - 128})`}>
      <path d="M-168 20 L-186 34 H140 L166 20z" fill="#0b1840" opacity="0.350" />
      <Ventanilla w={262} h={356} fondo={['#fff6dc', '#fbd98a']}>
        <g transform="translate(-20 -182) scale(1.100)"><Asesor /></g>
      </Ventanilla>
    </g>
    <g transform={`translate(640 ${PISO})`}><Puerta /></g>
    <g transform={`translate(56 ${PISO - 478})`}><DonRamon /></g>
    <path d={`M590 ${PISO + 44} h170 l-14 10 h-164z`} fill="#101b3b" opacity="0.200" />
    <g transform={`translate(588 ${PISO - 14})`}><Perro /></g>
  </svg>
);

/** La misma ventanilla a dos horas distintas. Base (y=440) sobre el zócalo. */
export const Turno = ({ noche = false, class: cls }: { noche?: boolean; class?: string }) => (
  <svg class={cls} viewBox="0 0 400 470" aria-hidden="true">
    {noche && (
      <>
        <defs>
          <radialGradient id="resplandor"><stop offset="0" stop-color="#8fb0ff" stop-opacity="0.550" /><stop offset="1" stop-color="#8fb0ff" stop-opacity="0" /></radialGradient>
        </defs>
        <ellipse cx="200" cy="250" rx="200" ry="235" fill="url(#resplandor)" />
      </>
    )}
    <g transform="translate(200 436)">
      <path d="M-178 20 L-194 34 H150 L176 20z" fill="#0b1840" opacity={noche ? 0.5 : 0.35} />
      <Ventanilla w={284} h={388} fondo={noche ? ['#eaf0fd', '#9db7f2'] : ['#fff6dc', '#fbd98a']} marco={noche ? '#7f95d6' : '#ffffff'} sombra={noche ? '#4c62a8' : '#c9d5ee'}>
        <g transform="translate(-20 -196) scale(1.200)">{noche ? <Lucia saluda /> : <Asesor />}</g>
      </Ventanilla>
    </g>
  </svg>
);
