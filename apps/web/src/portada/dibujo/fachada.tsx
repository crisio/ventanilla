import { useId } from 'preact/hooks';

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
