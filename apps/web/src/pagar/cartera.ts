import { DEMO_COMPANY, formatMoney, freshDemoStore, MemoryData, toPublic, type CustomerAccount, type DemoStore, type Payment, type PublicAccount } from '@ventanilla/core';
import { receiptUrl } from '../recibo/link.ts';
import { KEY_CODE, KEY_STORE } from './llaves.ts';

/**
 * Lo que guarda la app de pagos en el teléfono: de quién es y los clientes inventados.
 * El tótem que se abre desde aquí usa los mismos datos (`lib/local-hub.ts`), así que lo que
 * se paga con Lucía también queda pagado en la app.
 */
const TEST_CARD = { brand: 'VISA', last4: '4242' };

type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class Wallet {
  private data: MemoryData;
  code: string | null;

  constructor(private readonly shelf: Shelf) {
    this.data = this.open();
    this.code = shelf.getItem(KEY_CODE);
    if (this.code && !this.account) this.forget();
  }

  private open(): MemoryData {
    let store: DemoStore | null = null;
    try {
      store = JSON.parse(this.shelf.getItem(KEY_STORE) ?? 'null') as DemoStore | null;
    } catch {
      // Lo guardado se dañó: se empieza con los clientes de siempre.
    }
    return new MemoryData(Array.isArray(store?.customers) ? store : freshDemoStore(), (s) => this.shelf.setItem(KEY_STORE, JSON.stringify(s)));
  }
  /** Vuelve a leer lo guardado: el tótem pudo haber cobrado. */
  reload(): void {
    this.data = this.open();
  }

  private get customer(): CustomerAccount | undefined {
    return this.data.store.customers.find((c) => c.code === this.code);
  }
  get account(): PublicAccount | null {
    return this.customer ? toPublic(this.customer) : null;
  }
  /** Meses ya pagados, del más nuevo al más viejo, con su recibo si se pagaron aquí. */
  get history(): { id: string; period: string; amountCents: number; payment: Payment | null }[] {
    const paid = this.data.store.payments.filter((p) => p.state === 'aprobado' && p.customerCode === this.code);
    return (this.customer?.invoices ?? [])
      .filter((i) => i.status === 'pagada')
      .sort((a, b) => b.period.localeCompare(a.period))
      .map((i) => ({ id: i.id, period: i.period, amountCents: i.amountCents, payment: paid.find((p) => p.invoiceIds.includes(i.id)) ?? null }));
  }

  /** `false`: ese código no existe. */
  enter(code: string): boolean {
    if (!this.data.store.customers.some((c) => c.code === code)) return false;
    this.code = code;
    this.shelf.setItem(KEY_CODE, code);
    return true;
  }
  forget(): void {
    this.code = null;
    this.shelf.removeItem(KEY_CODE);
  }
  /** Las facturas vuelven a quedar pendientes. */
  restart(): void {
    this.shelf.removeItem(KEY_STORE);
    this.reload();
  }

  /** Paga todo lo pendiente con una tarjeta de prueba. No existe otra: aquí nunca se escribe una de verdad. */
  async pay(approve: boolean, now = Date.now()): Promise<Payment> {
    const c = this.customer;
    const due = c?.invoices.filter((i) => i.status === 'pendiente') ?? [];
    if (!c || !due.length) throw new Error('no hay nada que pagar');
    const p: Payment = {
      id: crypto.randomUUID(), sessionId: 'app', kioskId: 'app', customerCode: c.code, invoiceIds: due.map((i) => i.id),
      amountCents: due.reduce((n, i) => n + i.amountCents, 0), currency: 'HNL', state: 'procesando', requestedBy: 'cliente',
      createdAt: now, expiresAt: now + 60_000, nonce: crypto.randomUUID(), simulated: true, ...TEST_CARD,
    };
    await this.data.createPayment(p);
    const done: Payment = approve
      ? { ...p, state: 'aprobado', decidedAt: now, authCode: String(100_000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900_000)) }
      : { ...p, state: 'rechazado', decidedAt: now, declineReason: 'El banco no aprobó la tarjeta' };
    if (approve) await this.data.settlePayment(done);
    else await this.data.updatePayment(done);
    return done;
  }

  receipt(p: Payment, origin: string): string {
    return receiptUrl(
      {
        company: DEMO_COMPANY.name, amountCents: p.amountCents, currency: p.currency, decidedAt: p.decidedAt ?? p.createdAt, simulated: true,
        customer: { code: p.customerCode, displayName: this.account?.displayName ?? `Cliente ${p.customerCode}` },
        periods: p.invoiceIds.map((id) => id.replace(/^.*-(\d{4})(\d{2})$/, '$1-$2')),
        ...(p.authCode ? { authCode: p.authCode } : {}), ...(p.brand ? { brand: p.brand } : {}), ...(p.last4 ? { last4: p.last4 } : {}),
      },
      origin,
    );
  }
}

const date = (p: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-HN', { ...o, timeZone: 'UTC' }).format(new Date(`${p}-15T12:00:00Z`)).replace(' de ', ' ');
export const month = (p: string): string => date(p, { month: 'long', year: 'numeric' });
/** «L 999.99» no se parte entre dos renglones. */
export const money = (cents: number): string => formatMoney(cents).replace(' ', '\u00a0');
