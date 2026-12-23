/**
 * Lo que trae un recibo y cómo viaja en el QR.
 *
 * - Con servidor: `recibo/?id=…&k=…` y la página lo pide a `GET /api/recibos/:id`.
 * - En la demo local no hay servidor: los datos van en el fragmento (`#…`), que el
 *   navegador nunca envía a ninguna parte.
 */
export interface ReceiptData {
  company: string;
  amountCents: number;
  currency: string;
  /** Milisegundos desde 1970. */
  decidedAt: number;
  customer: { code: string; displayName: string };
  /** "2026-12" */
  periods: string[];
  simulated: boolean;
  authCode?: string;
  brand?: string;
  last4?: string;
}

const base = (): string => import.meta.env.BASE_URL;

/** QR de la demo local: el recibo completo viaja dentro del enlace. */
export function receiptUrl(data: ReceiptData, origin: string): string {
  return `${origin.replace(/\/+$/, '')}${base()}recibo/#${encodeReceipt(data)}`;
}

/** QR con servidor: el enlace solo lleva el identificador y su llave. */
export function remoteReceiptUrl(paymentId: string, key: string): string {
  return `${location.origin}${base()}recibo/?id=${encodeURIComponent(paymentId)}&k=${encodeURIComponent(key)}`;
}

export function encodeReceipt(data: ReceiptData): string {
  let bin = '';
  for (const b of new TextEncoder().encode(JSON.stringify(data))) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Lee el fragmento. Cualquiera puede escribir un enlace así, de modo que un recibo
 * que no viene del servidor siempre se muestra como simulado, diga lo que diga.
 */
export function decodeReceipt(fragment: string): ReceiptData | null {
  const raw = fragment.replace(/^#/, '');
  if (!raw || raw.length > 8000 || !/^[\w-]+$/.test(raw)) return null;
  try {
    const bin = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const data = parseReceipt(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    return data && { ...data, simulated: true };
  } catch {
    return null;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null);

/** Nada se pinta sin pasar por aquí, venga del enlace o del servidor. */
export function parseReceipt(v: unknown): ReceiptData | null {
  if (!isObj(v) || !isObj(v.customer)) return null;
  const company = text(isObj(v.company) ? v.company.name : v.company, 80);
  const code = text(v.customer.code, 24);
  const displayName = text(v.customer.displayName, 80);
  const { amountCents, decidedAt } = v;
  if (!company || !code || !displayName) return null;
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) return null;
  // El límite es el de `Date`: un número más grande no es una fecha.
  if (typeof decidedAt !== 'number' || !(decidedAt > 0 && decidedAt < 8.64e15)) return null;

  const out: ReceiptData = {
    company,
    amountCents,
    currency: text(v.currency, 8) ?? 'HNL',
    decidedAt,
    customer: { code, displayName },
    periods: (Array.isArray(v.periods) ? v.periods : []).filter((p): p is string => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p)).slice(0, 24),
    // Si no lo dice con claridad, no se presenta como un comprobante real.
    simulated: v.simulated !== false,
  };
  const authCode = text(v.authCode, 24);
  const brand = text(v.brand, 24);
  if (authCode) out.authCode = authCode;
  if (brand) out.brand = brand;
  if (typeof v.last4 === 'string' && /^\d{4}$/.test(v.last4)) out.last4 = v.last4;
  return out;
}
