import { describe, expect, it } from 'vitest';
import { decodeReceipt, encodeReceipt, parseReceipt, receiptUrl, type ReceiptData } from './link.ts';

const data: ReceiptData = {
  company: 'Fibra del Valle', amountCents: 119800, currency: 'HNL', decidedAt: Date.UTC(2026, 11, 22, 18, 31),
  customer: { code: '2045', displayName: 'Marta O.' }, periods: ['2026-11', '2026-12'], simulated: true, authCode: '482913', brand: 'Visa', last4: '4242',
};
const encodeRaw = (v: unknown): string => encodeReceipt(v as ReceiptData);

describe('enlace del recibo', () => {
  it('va y vuelve completo, con tildes y eñes', () => {
    const d = { ...data, company: 'Señal de Ocotepeque', customer: { code: '1002', displayName: 'Ramón Ñ.' } };
    const url = new URL(receiptUrl(d, 'https://ejemplo.test/'));
    expect(url.pathname).toBe('/recibo/');
    expect(url.search).toBe('');
    expect(decodeReceipt(url.hash)).toEqual(d);
  });

  it('un enlace escrito a mano nunca pasa por recibo real', () => {
    expect(decodeReceipt(encodeRaw({ ...data, simulated: false }))?.simulated).toBe(true);
  });

  it.each(['', '#', '#!!!', '#abc', `#${'A'.repeat(9000)}`, `#${btoa('null')}`, `#${encodeRaw({})}`])('rechaza %s', (h) => {
    expect(decodeReceipt(h)).toBeNull();
  });
});

describe('datos del recibo', () => {
  it('respeta lo que dice el servidor sobre si es real', () => {
    expect(parseReceipt({ ...data, simulated: false })?.simulated).toBe(false);
    expect(parseReceipt({ ...data, simulated: undefined })?.simulated).toBe(true);
  });

  it('acepta la empresa como texto o como objeto', () => {
    expect(parseReceipt({ ...data, company: { name: 'Fibra del Valle' } })?.company).toBe('Fibra del Valle');
  });

  it.each([
    ['monto en texto', { amountCents: '100' }], ['monto con decimales', { amountCents: 10.5 }], ['monto cero', { amountCents: 0 }],
    ['sin cliente', { customer: null }], ['fecha imposible', { decidedAt: 9e15 }], ['fecha en texto', { decidedAt: 'ayer' }],
  ])('no muestra un recibo con %s', (_n, patch) => {
    expect(parseReceipt({ ...data, ...patch })).toBeNull();
  });

  it('descarta meses y tarjetas mal escritos sin perder el recibo', () => {
    const r = parseReceipt({ ...data, periods: ['2026-13', '2026-12', 5], last4: '4242424242424242' });
    expect(r?.periods).toEqual(['2026-12']);
    expect(r?.last4).toBeUndefined();
  });
});
