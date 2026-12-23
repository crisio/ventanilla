import type { AuditEntry, DataPort, SessionRecord } from './hub.ts';
import type { CompanyConfig, CustomerAccount, CustomerHit, Payment } from './types.ts';
import { normalize } from './numbers.ts';

/** Empresa y clientes inventados para la demostración. */

const WEEK = { open: 8 * 60, close: 17 * 60 };

export const DEMO_COMPANY: CompanyConfig = {
  name: 'Fibra del Valle',
  assistantName: 'Lucía',
  schedule: { timeZone: 'America/Tegucigalpa', days: [null, WEEK, WEEK, WEEK, WEEK, WEEK, { open: 8 * 60, close: 12 * 60 }] },
  knowledge: [
    'Planes residenciales: Hogar 30 megas a L 599 al mes, Hogar 60 megas a L 899 al mes, Hogar 100 megas a L 1,199 al mes.',
    'Las facturas vencen el día 5 de cada mes. El servicio se suspende 10 días después del vencimiento y se reactiva al pagar.',
    'Para contratar se necesita identidad y un recibo público de la vivienda. La instalación tarda de 2 a 4 días hábiles.',
    'Si el internet está lento: apagar el router 30 segundos y encenderlo de nuevo. Si sigue igual, se reporta la falla.',
    'El tótem acepta tarjetas de crédito y débito. No acepta efectivo.',
  ].join('\n'),
};

const inv = (code: string, period: string, amountCents: number, status: 'pendiente' | 'pagada') => ({
  id: `F-${code}-${period.replace('-', '')}`, period, amountCents, dueDate: `${period}-05`, status,
});

export const DEMO_CUSTOMERS: CustomerAccount[] = [
  { code: '1002', name: 'Ramón Antonio Mejía Rivera', phoneMasked: '•••• 4821', town: 'Gracias, Lempira', plan: 'Hogar 60 megas', status: 'suspendido', invoices: [inv('1002', '2026-10', 89900, 'pagada'), inv('1002', '2026-11', 89900, 'pagada'), inv('1002', '2026-12', 89900, 'pendiente')] },
  { code: '2045', name: 'Marta Lidia Orellana Cruz', phoneMasked: '•••• 1190', town: 'La Esperanza, Intibucá', plan: 'Hogar 30 megas', status: 'suspendido', invoices: [inv('2045', '2026-10', 59900, 'pagada'), inv('2045', '2026-11', 59900, 'pendiente'), inv('2045', '2026-12', 59900, 'pendiente')] },
  { code: '3310', name: 'José Santos Alvarado Ramos', phoneMasked: '•••• 7702', town: 'Santa Rosa de Copán', plan: 'Hogar 100 megas', status: 'activo', invoices: [inv('3310', '2026-11', 119900, 'pagada'), inv('3310', '2026-12', 119900, 'pagada')] },
  { code: '4127', name: 'Reina Isabel Portillo Díaz', phoneMasked: '•••• 3358', town: 'Marcala, La Paz', plan: 'Hogar 60 megas', status: 'activo', invoices: [inv('4127', '2026-11', 89900, 'pagada'), inv('4127', '2026-12', 89900, 'pendiente')] },
];

export interface DemoStore {
  customers: CustomerAccount[];
  payments: Payment[];
  sessions: SessionRecord[];
  callbacks: unknown[];
  outages: unknown[];
  audit: AuditEntry[];
}

export const freshDemoStore = (): DemoStore => ({ customers: structuredClone(DEMO_CUSTOMERS), payments: [], sessions: [], callbacks: [], outages: [], audit: [] });

export const hitOf = (c: CustomerAccount): CustomerHit => ({
  code: c.code, name: c.name, town: c.town, status: c.status,
  pendingCents: c.invoices.filter((i) => i.status === 'pendiente').reduce((n, i) => n + i.amountCents, 0),
});

/** Almacén en memoria con las mismas reglas que D1. `onChange` permite guardarlo en localStorage. */
export class MemoryData implements DataPort {
  constructor(readonly store: DemoStore = freshDemoStore(), private readonly onChange: (s: DemoStore) => void = () => undefined) {}

  private customer(code: string): CustomerAccount | undefined {
    return this.store.customers.find((c) => c.code === code);
  }
  async findCustomer(code: string): Promise<CustomerAccount | null> {
    const c = this.customer(code);
    return c ? structuredClone(c) : null;
  }
  async searchCustomers(query: string): Promise<CustomerHit[]> {
    const q = normalize(query).split(' ');
    return this.store.customers.filter((c) => { const h = normalize(`${c.code} ${c.name} ${c.town}`); return q.every((w) => h.includes(w)); }).slice(0, 8).map(hitOf);
  }
  async createPayment(p: Payment): Promise<void> {
    this.store.payments.push({ ...p });
    this.onChange(this.store);
  }
  async updatePayment(p: Payment): Promise<void> {
    const i = this.store.payments.findIndex((x) => x.id === p.id);
    if (i >= 0) this.store.payments[i] = { ...p };
    this.onChange(this.store);
  }
  async settlePayment(p: Payment): Promise<{ account: CustomerAccount | null; clean: boolean }> {
    const c = this.customer(p.customerCode);
    const before = this.store.payments.find((x) => x.id === p.id);
    const already = before?.state === 'aprobado';
    let clean = !!c;
    if (c && !already) {
      for (const id of p.invoiceIds) {
        const f = c.invoices.find((i) => i.id === id);
        if (f?.status === 'pendiente') f.status = 'pagada';
        else clean = false;
      }
      if (c.invoices.every((i) => i.status === 'pagada')) c.status = 'activo';
    }
    await this.updatePayment(p);
    return { account: c ? structuredClone(c) : null, clean: clean && !(already && before?.needsReview) };
  }
  async saveSession(r: SessionRecord): Promise<void> { this.push('sessions', r); }
  async addCallback(r: { id: string }): Promise<void> {
    this.store.callbacks = this.store.callbacks.filter((c) => (c as { id: string }).id !== r.id);
    this.push('callbacks', r);
  }
  async addOutage(r: unknown): Promise<void> { this.push('outages', r); }
  async audit(e: AuditEntry): Promise<void> { this.push('audit', e); }

  private push(k: 'sessions' | 'callbacks' | 'outages' | 'audit', v: unknown): void {
    const l = this.store[k] as unknown[];
    l.push(v);
    if (l.length > 200) l.splice(0, l.length - 200);
    this.onChange(this.store);
  }
}
