/**
 * El logo de ASI Network, trazado sobre el original de asi.hn. No se estira, no se
 * gira y no cambia de colores: marino sobre claro, blanco sobre azul, y siempre el
 * punto y las ondas en amarillo.
 */
const LETRAS =
  'M0 219V164.2a56 56 0 0 1 56-56h141.8V219h-39.7v-28.4H43.1V219zM41.5 166.1h118.6v-31.8H62.4c-13.6 1.5-20.9 9.8-20.9 24z' +
  'M419.9 108.2H282.6a56 56 0 0 0-56 56v11.7l150.3-.7c.4 11-7.6 18.6-18.9 18.6H226.6V219h147.2a42 42 0 0 0 42-42v-23.8H264.5c.6-10.3 7.4-16.8 17.5-16.8h137.9z' +
  'M446.8 134.2h36.8V219h-36.8z';

/** Las dos ondas que salen del punto de la i. Centro del punto: 465.2, 103.7. */
export const ONDAS = ['M513.6 47.6a85.3 85.3 0 0 1 0 120', 'M549.2 5.4a133.7 133.7 0 0 1 0 201'] as const;

type Tone = 'color' | 'claro';

export function Logo({ alto = 32, tone = 'color', class: cls }: { alto?: number | string; tone?: Tone; class?: string }) {
  return (
    <svg class={cls} style={{ height: alto, width: 'auto', aspectRatio: '604 / 223', flex: 'none' }} viewBox="0 -2 604 223" role="img" aria-label="ASI">
      <path d={LETRAS} fill={tone === 'claro' ? '#fff' : 'var(--logo)'} />
      <g fill="none" stroke="var(--logo-punto)" stroke-width="10.6" stroke-linecap="round">
        <circle cx="465.2" cy="103.7" r="25.5" fill="var(--logo-punto)" stroke="none" />
        {ONDAS.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
}

/** El logo con el nombre del producto. `alto` es la altura del logo. */
export function Wordmark({ alto = 30, tone = 'color' }: { alto?: number; tone?: Tone }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'flex-end', gap: `${alto * 0.42}px`, lineHeight: 1 }}>
      <Logo alto={alto} tone={tone} />
      <span style={{ paddingLeft: `${alto * 0.42}px`, borderLeft: `${Math.max(1, alto / 22)}px solid ${tone === 'claro' ? 'rgb(255 255 255 / .4)' : 'var(--linea)'}`, fontWeight: 600, fontSize: `${alto * 0.56}px`, letterSpacing: '-0.01em', color: tone === 'claro' ? '#fff' : 'var(--marino)' }}>Ventanilla</span>
    </span>
  );
}
