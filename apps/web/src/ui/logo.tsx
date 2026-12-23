/** Una persona asomada a la ventanilla: arco, sol y alféizar. */
export function Logo({ size = 32, tone = 'color' }: { size?: number; tone?: 'color' | 'claro' }) {
  const wall = tone === 'claro' ? '#ffffff' : 'var(--anil)';
  const person = tone === 'claro' ? 'var(--anil)' : '#ffffff';
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M8 39V21a16 16 0 0 1 32 0v18z" fill={wall} />
      <path d="M13.5 39a10.5 10.5 0 0 1 21 0z" fill={person} />
      <circle cx="24" cy="20.5" r="5.6" fill="var(--ocre)" />
      <rect x="3.5" y="38" width="41" height="5.5" rx="2.2" fill={tone === 'claro' ? '#ffffff' : 'var(--anil-hondo)'} />
    </svg>
  );
}

export function Wordmark({ size = 28, tone = 'color' }: { size?: number; tone?: 'color' | 'claro' }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.32, fontWeight: 720, fontSize: size * 0.78, letterSpacing: '-0.02em', color: tone === 'claro' ? '#fff' : 'var(--tinta)', lineHeight: 1 }}>
      <Logo size={size} tone={tone} />
      Ventanilla
    </span>
  );
}
