import { describe, expect, it } from 'vitest';
import { DEMO_CUSTOMERS, LIMITS, READER_SILENT, type Payment } from '@ventanilla/core';
import { accountLine, callerLine, clock, dueWords, goalWords, NOT_CHARGED, openingLine, paymentLine, periodWords, qualityWords, ofPlace, settleFromAccount, shortName, spokenTime, summaryText, thePlace, troubleWords, UNCONFIRMED } from './words.ts';

/** martes 22 dic 2026, 12:30 en Tegucigalpa */
const NOON = Date.UTC(2026, 11, 22, 18, 30);
const ramon = DEMO_CUSTOMERS[0]!;
const pay = (over: Partial<Payment> = {}): Payment => ({
  id: 'p1', sessionId: 's1', kioskId: 'k1', customerCode: '1002', invoiceIds: ['F-1002-202612'], amountCents: 99999, currency: 'HNL',
  state: 'procesando', requestedBy: 'a1', createdAt: NOON, expiresAt: NOON + 120_000, nonce: 'n', simulated: true, ...over,
});
const stats = { rttMs: 80, relayed: false, width: 1080, height: 1920, fps: 30, lossPct: 0 };

describe('tiempo y fechas', () => {
  it('relojes', () => {
    expect(clock(42_900)).toBe('0:42');
    expect(clock(-5)).toBe('0:00');
    expect(clock(3_720_000)).toBe('1 h 02 min');
    expect(spokenTime(61_000)).toBe('1 minuto y 1 segundo');
    expect(spokenTime(1000)).toBe('1 segundo');
  });
  it('vencimientos según el día de Honduras, no el de UTC', () => {
    expect(dueWords('2026-12-05', NOON)).toEqual({ text: 'venció hace 17 días', late: true });
    // 23 dic 03:00 UTC sigue siendo 22 dic en Tegucigalpa
    expect(dueWords('2026-12-22', Date.UTC(2026, 11, 23, 3)).text).toBe('vence hoy');
    expect(dueWords('2027-01-05', NOON).text).toBe('vence en 14 días');
    expect(dueWords('2026-08-05', NOON).text).toBe('venció el 5 de agosto');
  });
  it('periodo', () => expect(periodWords('2026-12')).toBe('diciembre de 2026'));
});

describe('lo que se dice', () => {
  const base = { now: NOON, operator: 'Daniel Reyes', company: 'ASI Network', goal: null, resumed: false };
  it('saluda según la hora, con nombre si ya se sabe', () => {
    expect(openingLine(base)).toBe('Buenas tardes. Soy Daniel Reyes, de ASI Network. ¿En qué le puedo ayudar?');
    expect(openingLine({ ...base, customer: ramon.name, goal: 'pagar' })).toMatch(/^Buenas tardes, Ramón\. .*¿Pagamos/);
    expect(openingLine({ ...base, customer: ramon.name, resumed: true })).toMatch(/^Ya volví, Ramón/);
  });
  it('al abrir otra cuenta, la frase habla de esa cuenta', () => {
    expect(accountLine(ramon)).toBe('Ramón, tiene una factura pendiente por L\u00a0999.99. ¿La pagamos de una vez?');
    expect(accountLine(DEMO_CUSTOMERS[1]!)).toContain('2 facturas pendientes que suman L\u00a01,599.98');
    expect(accountLine(DEMO_CUSTOMERS[2]!)).toBe('José, su cuenta está al día; no debe nada.');
  });
  it('cada paso del cobro tiene su frase', () => {
    expect(paymentLine(pay({ state: 'esperando_tarjeta' }), ramon.name, false)).toContain('Ramón, ya le encendí el lector por L\u00a0999.99');
    expect(paymentLine(pay({ state: 'esperando_tarjeta' }), undefined, false)).toMatch(/^Ya le encendí/);
    expect(paymentLine(pay({ state: 'aprobado' }), ramon.name, true)).toContain('su internet ya está activo');
    expect(paymentLine(pay({ state: 'aprobado' }), ramon.name, false)).not.toContain('internet');
  });
  it('con un lector de verdad, no dice que no se cobró hasta saberlo', () => {
    const says = (over: Partial<Payment>) => paymentLine(pay({ simulated: false, decidedAt: NOON, ...over }), ramon.name, false);
    for (const state of ['vencido', 'cancelado'] as const) {
      expect(says({ state })).toBe('Deme un momento, estoy apagando el lector.');
      expect(says({ state, needsReview: false })).toContain('No se le cobró nada');
      // Por más que pase el tiempo: quien lo aclara es el lector o el hub, no el reloj de la consola.
      expect(says({ state, decidedAt: NOON - 10 * LIMITS.recentMs })).toBe('Deme un momento, estoy apagando el lector.');
      expect(says({ state, simulated: true })).toContain('No se le cobró nada');
      expect(says({ state, uncertain: true, needsReview: true })).toMatch(/no nos ha confirmado su pago\. Por favor no pague otra vez/);
      expect(says({ state, needsReview: false, byHand: true })).toMatch(/^Ya lo revisamos con el banco y no se le cobró nada/);
    }
  });
  it('si el lector ni encendió, no dice que el banco rechazó la tarjeta', () => {
    for (const state of ['cancelado', 'rechazado'] as const) {
      expect(paymentLine(pay({ simulated: false, state, needsReview: false, declineReason: READER_SILENT }), ramon.name, false)).toMatch(/^El lector no encendió\. No se le cobró nada/);
    }
    expect(paymentLine(pay({ simulated: false, state: 'rechazado', needsReview: false, declineReason: 'Fondos insuficientes' }), ramon.name, false)).toMatch(/^El banco no aprobó la tarjeta/);
  });
  it('en Pendientes no se afirma que hubo tarjeta, y antes de soltar la factura se comprueba el lector', () => {
    expect(UNCONFIRMED).not.toMatch(/puso la tarjeta/);
    expect(UNCONFIRMED).toMatch(/que esté apagado.*reporte del banco/);
    expect(NOT_CHARGED).toMatch(/lector de ese tótem está apagado.*banco no lo cobró/);
  });
  it('nombres y motivos', () => {
    expect(shortName('Ramón Antonio Mejía Rivera')).toBe('Ramón Mejía');
    expect(shortName('Ana López')).toBe('Ana López');
    expect(goalWords(null)).toBe('Quiere hablar con una persona');
    expect(thePlace('Gracias, Lempira')).toBe('Gracias, Lempira');
    expect(thePlace('Oficina de Gracias, Lempira')).toBe('la oficina de Gracias, Lempira');
    expect(ofPlace('Mercado San Juan')).toBe('del mercado San Juan');
  });
});

describe('señal en palabras', () => {
  it('no culpa a la señal cuando el video está en pausa', () => {
    expect(qualityWords('conectada', stats, true).tone).toBe('bien');
    expect(qualityWords('conectada', { ...stats, fps: 0 }, false).tone).toBe('bien');
    expect(qualityWords('conectada', { ...stats, fps: 6 }, true).tone).toBe('regular');
    expect(qualityWords('conectada', { ...stats, lossPct: 20 }, true).tone).toBe('mal');
    expect(qualityWords('inestable', stats, true).tone).toBe('mal');
  });
});

it('dice qué le falta a un tótem', () => {
  expect(troubleWords(['lector'])).toBe('Sin lector de tarjetas');
  expect(troubleWords(['camara', 'microfono', 'lector'])).toBe('Sin cámara, micrófono ni lector de tarjetas');
});

describe('volver a medio cobro', () => {
  it('la cuenta dice cómo terminó', () => {
    expect(settleFromAccount(pay(), ramon)!.state).toBe('cancelado');
    const paid = { ...ramon, invoices: ramon.invoices.map((i) => ({ ...i, status: 'pagada' as const })) };
    expect(settleFromAccount(pay(), paid)!.state).toBe('aprobado');
    expect(settleFromAccount(pay(), DEMO_CUSTOMERS[1]!)).toBeNull();
    expect(settleFromAccount(pay(), null)).toBeNull();
  });
  it('con un lector de verdad, una factura pendiente no prueba que no se cobró', () => {
    expect(settleFromAccount(pay({ simulated: false, state: 'procesando' }), ramon)).toMatchObject({ uncertain: true });
    expect(settleFromAccount(pay({ simulated: false, state: 'esperando_tarjeta' }), ramon)).toBeNull();
  });
});

it('el resumen para copiar trae el pago y marca lo simulado', () => {
  const t = summaryText({ who: ramon.name, code: '1002', place: 'Gracias', kiosk: 'Tótem 1', app: false, ms: 192_000, payments: [pay({ state: 'aprobado', authCode: '482913', brand: 'VISA', last4: '4242' })], reactivated: true, inFlight: null }, 'Daniel Reyes', NOON);
  expect(t).toContain('Pago simulado aprobado: L 999.99, autorización 482913, VISA terminada en 4242');
  expect(t).toContain('Servicio reactivado');
});

describe('quien llama desde la app', () => {
  const kiosk = { id: 'app-1', name: 'App', place: 'la app', app: { code: '1002', name: 'Ramón M.' } };
  it('se sabe quién es antes de contestar, y nunca se le habla de un lector', () => {
    expect(callerLine(kiosk)).toBe('Ramón M. llama desde la app');
    expect(callerLine({ id: 'k1', name: 'Tótem 1', place: 'Oficina de Gracias' })).toBe('Alguien espera en la oficina de Gracias');
    for (const state of ['esperando_tarjeta', 'procesando', 'aprobado', 'rechazado', 'vencido', 'cancelado'] as const) {
      expect(paymentLine(pay({ state, kioskId: 'app-1' }), ramon.name, false)).not.toMatch(/lector|acerque/i);
    }
    expect(paymentLine(pay({ state: 'esperando_tarjeta', kioskId: 'app-1' }), ramon.name, false)).toBe('Ramón, ya le mandé el cobro a su teléfono, por L\u00a0999.99. Escoja ahí con qué quiere pagar.');
    expect(summaryText({ who: ramon.name, code: '1002', place: 'la app', kiosk: 'App', app: true, ms: 1000, payments: [], reactivated: false, inFlight: null }, 'Daniel Reyes', NOON)).toContain('Llamó desde la app');
  });
});
