import { describe, expect, it } from 'vitest';
import { decodeReceipt } from '../recibo/link.ts';
import { Wallet } from './cartera.ts';
import { KEY_CODE, KEY_STORE } from './llaves.ts';

const CARD = { brand: 'Apple Pay', last4: '4242' };
const shelf = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe('la app de pagos', () => {
  it('recuerda el teléfono: el código se escribe una sola vez', () => {
    const s = shelf();
    const w = new Wallet(s);
    expect([w.account, w.enter('9999'), w.enter('1002')]).toEqual([null, false, true]);
    expect(new Wallet(s).account).toMatchObject({ code: '1002', displayName: 'Ramón M.', status: 'suspendido', pendingCents: 99_999 });
    w.forget();
    expect(new Wallet(s).account).toBeNull();
  });

  it('paga todo lo pendiente, reactiva el internet y queda guardado con su recibo', async () => {
    const s = shelf();
    const w = new Wallet(s);
    w.enter('2045');
    const p = await w.pay(true, CARD);
    expect(p).toMatchObject({ state: 'aprobado', amountCents: 159_998, simulated: true });
    const later = new Wallet(s);
    expect(later.account).toMatchObject({ status: 'activo', pendingCents: 0 });
    expect(later.history.map((h) => [h.period, !!h.payment])).toEqual([['2026-12', true], ['2026-11', true], ['2026-10', false]]);
    const link = later.receipt(later.history[0]!.payment!, 'https://sitio.prueba');
    expect(decodeReceipt(new URL(link).hash)).toMatchObject({ amountCents: 159_998, simulated: true, customer: { code: '2045' }, periods: ['2026-11', '2026-12'], last4: '4242' });
    await expect(later.pay(true, CARD)).rejects.toThrow('nada que pagar');
  });

  it('un rechazo no cambia nada, y se puede empezar de nuevo', async () => {
    const w = new Wallet(shelf());
    w.enter('1002');
    expect((await w.pay(false, CARD)).state).toBe('rechazado');
    expect(w.account).toMatchObject({ status: 'suspendido', pendingCents: 99_999 });
    await w.pay(true, CARD);
    w.restart();
    expect(w.account).toMatchObject({ code: '1002', status: 'suspendido', pendingCents: 99_999 });
  });

  it('lo guardado que se dañó no la deja en blanco', () => {
    expect(new Wallet(shelf({ [KEY_STORE]: '{roto', [KEY_CODE]: '1002' })).account?.code).toBe('1002');
    expect(new Wallet(shelf({ [KEY_STORE]: '{"customers":5}', [KEY_CODE]: '7777' })).account).toBeNull();
  });

  it('lo que cobró Lucía se ve al volver', async () => {
    const s = shelf();
    const app = new Wallet(s);
    app.enter('1002');
    const totem = new Wallet(s);
    await totem.pay(true, CARD);
    expect(app.account?.pendingCents).toBe(99_999);
    app.reload();
    expect(app.account?.pendingCents).toBe(0);
  });
});
