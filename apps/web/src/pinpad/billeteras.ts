/**
 * Con qué se paga en un teléfono. Por ahora las tres son de prueba: no se habla con Apple ni con Google,
 * y nunca se pide el número de una tarjeta. Lo que falta para cobrar de verdad está en `docs/pagos.md`.
 */
export type Method = 'apple' | 'google' | 'tarjeta';

export const METHODS: Record<Method, { name: string; brand: string }> = {
  apple: { name: 'Apple Pay', brand: 'Apple Pay' },
  google: { name: 'Google Pay', brand: 'Google Pay' },
  tarjeta: { name: 'Tarjeta de prueba', brand: 'VISA' },
};
export const TEST_LAST4 = '4242';

/** Primero la de este teléfono. De verdad saldría solo esa; de prueba se ven las dos. */
export const WALLETS: Method[] = /apple/i.test(navigator.vendor) ? ['apple', 'google'] : ['google', 'apple'];
