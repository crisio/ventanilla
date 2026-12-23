import type { AuditEntry, DataPort, SessionRecord } from './hub.ts';
import type { CompanyConfig, CustomerAccount, CustomerHit, Payment } from './types.ts';
import { normalize } from './numbers.ts';

/**
 * La empresa es ASI Network: planes, precios, oficinas, horario y teléfonos salen de
 * asi.hn (diciembre de 2026). Los clientes y sus facturas son inventados.
 */

const OPEN = { open: 8 * 60, close: 17 * 60 };

export const DEMO_PLANS = [
  { name: 'Pareja Esencial', megas: 250, price: 'L 799.99' },
  { name: 'Familiar Favorito', megas: 500, price: 'L 999.99' },
  { name: 'Hogar Total Premium', megas: 900, price: 'L 1,199.99' },
  { name: 'Gamer Elite', megas: 1000, price: 'L 2,999.99' },
] as const;

export const DEMO_OFFICES = 'Los Álamos y Mall Galerías en San Pedro Sula, Chamelecón, Santa Rosa de Copán, Tegucigalpa, Choluteca, San Marcos, Pinalejo, Sula, Azacualpa, Santa Bárbara, Cofradía, Copán Ruinas y La Esperanza';

export const DEMO_COMPANY: CompanyConfig = {
  name: 'ASI Network',
  assistantName: 'Lucía',
  schedule: { timeZone: 'America/Tegucigalpa', days: [null, OPEN, OPEN, OPEN, OPEN, OPEN, OPEN] },
  knowledge: [
    'ASI Network es una empresa hondureña con más de 17 años de dar internet de fibra óptica, inalámbrico y televisión. Tiene 14 oficinas.',
    `Planes de internet para el hogar, con impuestos incluidos: ${DEMO_PLANS.map((p) => `${p.name}, hasta ${p.megas} Mbps, ${p.price} al mes.`).join(' ')}`,
    'Todos los planes incluyen la app ASI TV con más de 115 canales, y garantía de 30 días.',
    'Se agregan aparte, por mes: ASI TV Premium L 60, Premium Plus L 40, los dos juntos L 79.99 y hasta 253 canales, FireStick L 125, IP pública L 125, Disney+ Standard L 319, Disney+ Premium L 469.',
    'Para contratar: en cualquier oficina, donde el primer mes es gratis, o en asi.hn. Primero se revisa que haya cobertura en la dirección. Con cobertura confirmada, la instalación se hace en menos de 24 horas. El precio de la instalación se pregunta en ventas o en una oficina.',
    'El servicio suspendido por falta de pago se reactiva solo al registrar el pago.',
    'También se paga en línea, en la app ASI Connect o en cualquier oficina.',
    `Oficinas: ${DEMO_OFFICES}. Abren de lunes a sábado, de 8 de la mañana a 5 de la tarde.`,
    'Atención al cliente: 2544-0601. Ventas: 3270-2550. WhatsApp de ayuda: 9910-9900. WhatsApp de ventas: 3270-2550.',
    'El tótem acepta tarjetas de crédito y débito. No acepta efectivo.',
  ].join('\n'),
};

const inv = (code: string, period: string, amountCents: number, status: 'pendiente' | 'pagada') => ({
  id: `F-${code}-${period.replace('-', '')}`, period, amountCents, dueDate: `${period}-05`, status,
});

export const DEMO_CUSTOMERS: CustomerAccount[] = [
  { code: '1002', name: 'Ramón Antonio Mejía Rivera', phoneMasked: '•••• 4821', town: 'Santa Rosa de Copán', plan: 'Familiar Favorito 500 Mbps', status: 'suspendido', invoices: [inv('1002', '2026-10', 99999, 'pagada'), inv('1002', '2026-11', 99999, 'pagada'), inv('1002', '2026-12', 99999, 'pendiente')] },
  { code: '2045', name: 'Marta Lidia Orellana Cruz', phoneMasked: '•••• 1190', town: 'La Esperanza, Intibucá', plan: 'Pareja Esencial 250 Mbps', status: 'suspendido', invoices: [inv('2045', '2026-10', 79999, 'pagada'), inv('2045', '2026-11', 79999, 'pendiente'), inv('2045', '2026-12', 79999, 'pendiente')] },
  { code: '3310', name: 'José Santos Alvarado Ramos', phoneMasked: '•••• 7702', town: 'Copán Ruinas', plan: 'Hogar Total Premium 900 Mbps', status: 'activo', invoices: [inv('3310', '2026-11', 119999, 'pagada'), inv('3310', '2026-12', 119999, 'pagada')] },
  { code: '4127', name: 'Reina Isabel Portillo Díaz', phoneMasked: '•••• 3358', town: 'Santa Bárbara', plan: 'Familiar Favorito 500 Mbps', status: 'activo', invoices: [inv('4127', '2026-11', 99999, 'pagada'), inv('4127', '2026-12', 99999, 'pendiente')] },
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
