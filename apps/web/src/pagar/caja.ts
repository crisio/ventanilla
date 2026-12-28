import { signal, type ReadonlySignal } from '@preact/signals';
import type { KioskPayment, PaymentOutcome, ToKiosk } from '@ventanilla/core';
import type { KioskLink } from '../lib/link.ts';
import { METHODS, TEST_LAST4, type Method } from '../pinpad/billeteras.ts';
import { SimulatedPinpad } from '../pinpad/driver.ts';
import type { Wallet } from './cartera.ts';

/**
 * listo → escoja con qué · telefono → el teléfono pide la cara o la huella · banco → contestando ·
 * si · no → con el motivo en `problem` · duda → el banco no confirma: que no pague otra vez.
 */
export type Step = 'listo' | 'telefono' | 'banco' | 'si' | 'no' | 'duda';

export interface Paid {
  amountCents: number;
  authCode?: string | undefined;
  /** Dirección de su recibo. */
  receipt: string;
}

/** Lo que cobra: el servidor, o este mismo teléfono en la demostración. */
export interface Till {
  readonly step: ReadonlySignal<Step>;
  readonly problem: ReadonlySignal<string>;
  readonly paid: ReadonlySignal<Paid | null>;
  pay(how: Method, approve: boolean): void;
  close(): void;
}

const NONE = 'No se le cobró nada.';
const card = (how: Method) => ({ brand: METHODS[how].brand, last4: TEST_LAST4 });

/** La demostración: todo pasa en este teléfono. */
export class LocalTill implements Till {
  readonly step = signal<Step>('listo');
  readonly problem = signal('');
  readonly paid = signal<Paid | null>(null);
  constructor(private readonly wallet: Wallet) {}

  pay(how: Method, approve: boolean): void {
    if (this.step.value !== 'listo' && this.step.value !== 'no') return;
    this.step.value = 'telefono';
    setTimeout(() => (this.step.value = 'banco'), 1100);
    setTimeout(() => {
      void this.wallet.pay(approve, card(how)).then((p) => {
        this.paid.value = approve ? { amountCents: p.amountCents, authCode: p.authCode, receipt: this.wallet.receipt(p, location.origin) } : null;
        this.problem.value = approve ? '' : `${p.declineReason}. ${NONE}`;
        this.step.value = approve ? 'si' : 'no';
      });
    }, 2700);
  }
  close(): void {
    // No hay nada abierto.
  }
}

/** Si en este rato el servidor no abrió el cobro, se dice que no hay conexión. */
const SLOW_MS = 12_000;

/**
 * Con servidor. El cobro se abre hasta que la persona escoge con qué paga, así nadie deja su factura
 * apartada por mirar. El monto lo pone el hub: si no es el que se vio en pantalla, no se cobra.
 */
export class HubTill implements Till {
  readonly step = signal<Step>('listo');
  readonly problem = signal('');
  readonly paid = signal<Paid | null>(null);
  private readonly reader = new SimulatedPinpad();
  /** Lo que la persona ya escogió y falta cobrar. */
  private wants: { how: Method; approve: boolean } | null = null;
  private live: KioskPayment | null = null;
  private answered: { id: string; outcome: PaymentOutcome } | null = null;
  private slow: ReturnType<typeof setTimeout> | undefined;
  private readonly off: (() => void)[];

  /** `shown`: el total que la persona tiene enfrente. */
  constructor(private readonly link: KioskLink, private readonly shown: number, private readonly receiptOf: (id: string) => string) {
    this.off = [
      link.on((m) => this.receive(m)),
      link.status.subscribe((s) => {
        if (s === 'reemplazado') this.refuse('La app se abrió en otra pestaña. Ciérrela y pruebe de nuevo.');
        else if (s === 'no_autorizado') this.refuse('Su sesión terminó. Cierre esto y vuelva a entrar.');
      }),
    ];
  }

  pay(how: Method, approve: boolean): void {
    if (this.step.value !== 'listo' && this.step.value !== 'no') return;
    this.wants = { how, approve };
    this.problem.value = '';
    this.step.value = 'telefono';
    clearTimeout(this.slow);
    this.slow = setTimeout(() => this.wants && this.refuse(`No hay conexión con el servidor. ${NONE}`), SLOW_MS);
    if (this.link.status.value === 'conectado') this.go();
  }
  close(): void {
    clearTimeout(this.slow);
    for (const f of this.off) f();
    this.reader.dispose();
    this.link.send({ t: 'salir' });
    this.link.close();
  }

  private go(): void {
    if (!this.wants) return;
    if (this.live) this.charge(this.live);
    else this.link.send({ t: 'pagar' });
  }
  private refuse(text: string): void {
    clearTimeout(this.slow);
    this.wants = null;
    this.problem.value = text;
    this.step.value = 'no';
  }

  private receive(m: ToKiosk): void {
    if (m.t === 'bienvenida') this.go();
    else if (m.t === 'cobro') this.onPayment(m.payment);
    // Si ya se está cobrando, el aviso es de un pedido repetido.
    else if (m.t === 'error' && this.wants) this.refuse(m.message);
  }

  private onPayment(p: KioskPayment): void {
    const paying = p.state === 'esperando_tarjeta' || p.state === 'procesando';
    this.live = paying ? p : null;
    if (paying) return this.charge(p);
    this.reader.cancel();
    if (p.state === 'aprobado') {
      this.paid.value = { amountCents: p.amountCents, authCode: p.authCode, receipt: this.receiptOf(p.id) };
      this.step.value = 'si';
    } else if (p.uncertain) this.step.value = 'duda';
    // Si ya se le dijo por qué no se cobró, ese motivo se queda.
    else if (!this.wants && this.step.value !== 'no') this.refuse(p.state === 'rechazado' ? `${p.declineReason ?? 'El banco no aprobó el pago'}. ${NONE}` : `Se acabó el tiempo. ${NONE}`);
  }

  /** El hub repite el cobro vivo cada vez que esto se conecta: se retoma donde iba. */
  private charge(p: KioskPayment): void {
    if (this.answered?.id === p.id) return this.answer();
    if (p.amountCents !== this.shown && p.state === 'esperando_tarjeta') {
      this.live = null;
      this.link.send({ t: 'pago_cancelar', paymentId: p.id });
      return this.refuse(`Su saldo cambió y ahora es otro. ${NONE} Cierre esto para verlo.`);
    }
    if (p.state === 'procesando') this.step.value = 'banco';
    void this.reader.charge(p, { onCard: () => this.link.send({ t: 'pago_avance', paymentId: p.id }) }).then(
      (outcome) => {
        this.answered = { id: p.id, outcome };
        this.answer();
      },
      () => undefined, // Se cerró o se canceló: lo que sigue lo dice el hub.
    );
    if (this.wants && this.reader.tap(this.wants.approve ? 'aprobada' : 'rechazada', card(this.wants.how))) {
      this.wants = null;
      clearTimeout(this.slow);
    }
  }
  private answer(): void {
    if (this.answered) this.link.send({ t: 'pago_resultado', paymentId: this.answered.id, outcome: this.answered.outcome });
  }
}
