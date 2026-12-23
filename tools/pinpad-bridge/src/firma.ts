import { createHmac, timingSafeEqual } from 'node:crypto';

export interface Outcome {
  approved: boolean;
  authCode?: string;
  last4?: string;
  brand?: string;
  declineReason?: string;
  signature: string;
}

/**
 * Lo mismo que calcula el Worker con SU copia del monto y del nonce: si alguien cambió
 * el monto en la pantalla, o reusa un resultado viejo, la firma no coincide.
 */
export function sign(secret: string, p: { id: string; nonce: string; amountCents: number }, o: { approved: boolean; authCode?: string; last4?: string }): string {
  return createHmac('sha256', secret)
    .update([p.id, p.nonce, p.amountCents, o.approved ? '1' : '0', o.authCode ?? '', o.last4 ?? ''].join('|'))
    .digest('hex');
}

/** Compara sin revelar, por el tiempo que tarda, cuántos caracteres acertó. */
export function sameText(a: string, b: string): boolean {
  const h = (s: string) => createHmac('sha256', 'comparar').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}
