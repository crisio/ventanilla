import { signal } from '@preact/signals';
import { DEMO_COMPANY, emptyState, Hub, MemoryData, type FromKiosk, type KioskInfo, type ToKiosk } from '@ventanilla/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KioskLink, LinkStatus } from '../lib/link.ts';
import { HubTill } from './caja.ts';

const ME: KioskInfo = { id: 'app-1', name: 'App', place: 'la app', app: { code: '1002', name: 'Ramón M.' } };
const DUE = 99_999;

/** La caja contra el hub de verdad, con una conexión que se puede cortar. */
function world({ shown = DUE } = {}) {
  const subs = new Set<(m: ToKiosk) => void>();
  const status = signal<LinkStatus>('conectando');
  const data = new MemoryData();
  const sent: FromKiosk[] = [];
  let n = 0;
  let conn = '';
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => Date.now(), id: () => `id${++n}`, simulated: true,
    send: (to, m) => { if (to === 'totem:app-1' && conn) for (const f of subs) f(structuredClone(m) as ToKiosk); },
    persist: () => undefined, wakeAt: () => undefined, ice: async () => [],
  }, emptyState());
  const link: KioskLink = {
    status, now: () => Date.now(), close: () => undefined,
    on: (f) => { subs.add(f); return () => void subs.delete(f); },
    send: (m) => { if (!conn) return; sent.push(m); void hub.receive('totem:app-1', conn, m); },
  };
  const on = async () => { conn = `c${++n}`; status.value = 'conectado'; await hub.connectKiosk(ME, conn); };
  const off = async () => { const was = conn; conn = ''; status.value = 'sin_conexion'; await hub.disconnect('totem:app-1', was); };
  const till = new HubTill(link, shown, (id) => `/recibo/?id=${id}`);
  const service = async () => (await data.findCustomer('1002'))!.status;
  return { hub, data, till, status, sent, on, off, service };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('pagar en la app con servidor', () => {
  it('mirar no aparta la factura: el cobro se abre al escoger con qué se paga', async () => {
    const w = world();
    await w.on();
    await pass(1000);
    expect(w.data.store.payments).toHaveLength(0);
    w.till.pay('apple', true);
    w.till.pay('google', true); // Doble toque.
    expect(w.till.step.value).toBe('telefono');
    await pass(1600);
    expect(w.till.step.value).toBe('banco');
    await pass(3000);
    expect(w.till.step.value).toBe('si');
    expect(w.till.paid.value).toMatchObject({ amountCents: DUE, authCode: expect.any(String) as string });
    expect(w.data.store.payments).toMatchObject([{ state: 'aprobado', brand: 'Apple Pay', last4: '4242' }]);
    expect(await w.service()).toBe('activo');
  });

  it('un rechazo dice por qué y deja intentar otra vez', async () => {
    const w = world();
    await w.on();
    w.till.pay('google', false);
    await pass(5000);
    expect([w.till.step.value, w.till.problem.value]).toEqual(['no', 'El banco no autorizó la tarjeta. No se le cobró nada.']);
    w.till.pay('google', true);
    await pass(5000);
    expect(w.till.step.value).toBe('si');
    expect(w.data.store.payments.map((p) => p.state)).toEqual(['rechazado', 'aprobado']);
  });

  it('tocó antes de que conectara: espera, y si no hay red lo dice sin cobrar después', async () => {
    const w = world();
    w.till.pay('apple', true);
    await pass(2000);
    await w.on();
    await pass(5000);
    expect(w.till.step.value).toBe('si');

    const dead = world();
    dead.till.pay('apple', true);
    await pass(13_000);
    expect(dead.till.problem.value).toContain('No hay conexión');
    await dead.on();
    await pass(5000);
    expect(dead.data.store.payments).toHaveLength(0);
  });

  it('se corta mientras contesta el banco: al volver entrega el resultado, una sola vez', async () => {
    const w = world();
    await w.on();
    w.till.pay('apple', true);
    await pass(1600);
    await w.off();
    await pass(4000);
    expect(w.till.step.value).toBe('banco');
    await w.on();
    await pass(100);
    expect(w.till.step.value).toBe('si');
    expect(w.data.store.payments).toMatchObject([{ state: 'aprobado' }]);
  });

  it('si el saldo ya no es el que vio en pantalla, no se cobra', async () => {
    const w = world({ shown: 50_000 });
    await w.on();
    w.till.pay('apple', true);
    await pass(5000);
    expect(w.till.problem.value).toContain('Su saldo cambió');
    expect(w.data.store.payments).toMatchObject([{ state: 'cancelado' }]);
    expect(await w.service()).toBe('suspendido');
  });

  it('cerrar suelta todo; y otra pestaña o una sesión vencida se explican', async () => {
    const w = world();
    await w.on();
    w.till.pay('apple', false);
    await pass(5000);
    w.till.close();
    await pass(10);
    expect(w.hub.state.sessions).toEqual({});
    const x = world();
    x.status.value = 'reemplazado';
    expect(x.till.problem.value).toContain('otra pestaña');
    x.status.value = 'no_autorizado';
    expect(x.till.problem.value).toContain('vuelva a entrar');
  });
});
