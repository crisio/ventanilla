import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { go, NOON, ready, world } from './mundo.ts';

/** Cada caso es algo que pasa en una tienda. La regla: nadie paga dos veces y a nadie se le miente. */

const BILL = 'F-1002-202612';
const MIN = 60_000;
const HOUR = 60 * MIN;

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

const open = async (...ids: string[]) => {
  const w = world();
  await w.bootHub();
  await w.addOp('a1');
  const ks = [];
  for (const id of ids) ks.push(await ready(w, id));
  return [w, ...ks];
};
const pays = async (k: any, ok = true) => {
  k.pad.card();
  await go(2000);
  k.pad.answer(ok);
  await go(3000);
};
const leaves = (k: any) => k.l.send({ t: 'presencia', present: false });
/** Un cobro normal antes, para que el cuaderno del puente ya esté en uso. */
const usual = async (k: any) => {
  await k.payCode('4127');
  await pays(k);
  leaves(k);
  await go(200_000);
};
const call = async (w: any, k: any) => {
  await w.op('a1', { t: 'disponible', on: true });
  k.k.start();
  await go(100);
  k.k.choose('persona');
  await go(100);
  await w.op('a1', { t: 'atender', sessionId: Object.keys(w.hub.state.sessions)[0] });
  await go(3000);
  await w.op('a1', { t: 'abrir_cuenta', code: '1002' });
};
const charge = (w: any) => w.op('a1', { t: 'cobrar', code: '1002', invoiceIds: [BILL] });
const row = (w: any, id = 'id2') => w.d.all('SELECT state, needs_review AS review FROM payments WHERE id = ?', id).map((r: any) => ({ ...r }))[0];
const last = (w: any) => Object.keys(w.hub.state.payments).at(-1)!;

describe('se va la red o la luz con el lector encendido', () => {
  it('la aprobación mandada a una red ya muerta se registra al volver', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    k.pad.card();
    await go(3000);
    // `link.ts` lo nota antes de los 60 s en que el controlador da el resultado por entregado.
    k.cut(50_000, 45_000);
    await go(2000);
    k.pad.answer(true);
    await go(5 * MIN);
    k.back();
    await go(30_000);
    expect(row(w).state).toBe('aprobado');
    expect(w.invoice(BILL)).toBe('pagada');
  });

  it('con el puente caído no se dice que no se cobró, ni se enciende otro lector por esa factura', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(5000);
    k.killBridge();
    await go(5000);
    k.k.cancelPayment();
    await go(1000);
    expect(k.says().at(-1)).not.toMatch(/no se le cobró nada/i);
    await pays(k); // La terminal cobra sola.
    await go(2 * MIN);
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
    await k.startBridge();
    await go(MIN);
    expect(row(w).state).toBe('aprobado');
  });

  it('tras un corte de luz corto no jura que el lector no encendió', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(5000);
    k.powerOff();
    await go(5000);
    await pays(k);
    await go(30_000);
    await k.powerOn(30_000); // La página vuelve antes que el puente.
    await go(12_000);
    expect(k.says().at(-1) ?? '').not.toMatch(/no se le cobró nada/i);
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
    await go(MIN);
    expect(row(w)).toEqual({ state: 'aprobado', review: 0 });
  });

  it('si la orden nunca llegó, al volver la red el puente lo firma y la factura se suelta', async () => {
    const [w, k] = await open('k1');
    await usual(k);
    await call(w, k);
    k.cut(50_000, 45_000);
    await go(1000);
    await charge(w);
    const id = last(w);
    await go(4 * MIN);
    expect(row(w, id)).toEqual({ state: 'vencido', review: 1 });
    k.back();
    await go(MIN);
    expect(k.pad.sales).toHaveLength(1); // Solo el cobro de antes.
    expect(w.hub.state.payments[id]).toMatchObject({ state: 'rechazado', needsReview: false });
    await k.payCode('1002');
    expect(k.pad.lit).not.toBeNull();
  });

  it('un equipo nuevo, con el cuaderno vacío, no asegura nada', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    await go(3000);
    k.powerOff();
    await go(2000);
    await pays(k);
    await go(HOUR);
    rmSync(k.file);
    k.pad.bank.clear();
    await k.powerOn(0);
    await go(MIN);
    expect(row(w)).toEqual({ state: 'vencido', review: 1 });
    await k.payCode('1002');
    expect(k.pad.lit).toBeNull();
  });

  it('si el cliente dice que no sin conexión, el lector no se vuelve a encender al volver', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    await go(3000);
    k.cut(0, 0);
    await go(2000);
    k.k.cancelPayment();
    await go(1000);
    expect(k.k.payment.value.state).toBe('cancelado');
    k.back();
    await go(8000);
    expect(k.pad.lit).toBeNull();
    expect(w.hub.state.payments.id2.state).toBe('cancelado');
  });

  it('si paga sin conexión, la pantalla deja de pedir la tarjeta', async () => {
    const [, k] = await open('k1');
    await k.payCode('1002');
    await go(3000);
    k.cut(0, 0);
    await go(1000);
    k.pad.card();
    await go(500);
    expect(k.k.payment.value.state).toBe('procesando');
    k.pad.answer(true);
    await go(1000);
    expect(k.k.payment.value).toMatchObject({ state: 'vencido', uncertain: true });
  });
});

describe('la persona que sigue', () => {
  it('no paga la factura del anterior: al quedar en reposo se apaga el lector', async () => {
    const [w, k] = await open('k1');
    await call(w, k);
    await charge(w);
    await go(3000);
    k.cut(35_000, 45_000);
    await go(20_000);
    await w.op('a1', { t: 'colgar' });
    await go(40_000);
    k.back();
    await go(6000);
    expect(k.k.phase.value).toBe('reposo');
    expect(k.pad.lit).toBeNull();
    expect(w.invoice(BILL)).toBe('pendiente');
  });

  it('no ve el recibo de quien ya se fue', async () => {
    const [, k] = await open('k1');
    await k.payCode('1002');
    await pays(k);
    expect(k.k.payment.value.state).toBe('aprobado');
    leaves(k);
    await go(40_000);
    k.l.send({ t: 'presencia', present: true });
    await go(500);
    expect(k.k.payment.value).toBeNull();
  });
});

describe('el servidor falla', () => {
  it('una aprobación que no se puede comprobar impide decir que no se cobró', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    w.secrets.set('k1', 'nuevo'.padEnd(64, 'x')); // El del puente quedó mal copiado.
    await k.payCode('1002');
    await go(5000);
    k.cut(0, 0);
    await go(3000);
    await pays(k);
    await go(20_000);
    k.back();
    await go(2 * MIN);
    expect(k.says().at(-1)).not.toMatch(/no se le cobró nada/i);
    expect(row(w)).toEqual({ state: 'vencido', review: 1 });
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
  });

  it('al corregir el secreto entran todas las aprobaciones atrasadas', async () => {
    const [w, k] = await open('k1');
    w.secrets.set('k1', 'nuevo'.padEnd(64, 'x'));
    for (const code of ['1002', '4127', '2045']) {
      await k.payCode(code);
      await pays(k);
      leaves(k);
      await go(260_000);
    }
    k.killBridge();
    k.secret = w.secrets.get('k1');
    await go(3000);
    await k.startBridge();
    await go(MIN);
    expect(w.d.all('SELECT state FROM payments').map((r: any) => r.state)).toEqual(['aprobado', 'aprobado', 'aprobado']);
  });

  it('con la base caída insiste sin inundar al servidor', async () => {
    const w = world({ latency: 40 });
    w.limits = true;
    await w.bootHub();
    const k = await ready(w, 'k1');
    await k.payCode('1002');
    k.pad.card();
    await go(2000);
    w.d.st.down = true;
    k.pad.answer(true);
    await go(3 * MIN);
    expect(k.floods ?? 0).toBe(0);
    expect(k.sent.filter((x: any) => x.m.t === 'pago_resultado').length).toBeLessThan(120);
    w.d.st.down = false;
    await go(20_000);
    expect(row(w).state).toBe('aprobado');
  });

  it('si el objeto se reinicia a medio guardar, el recibo que se muestra abre', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    w.d.st.hook = (sql: string) => {
      if (!sql.includes("state = 'aprobado'")) return;
      w.d.st.hook = null;
      void w.crashHub();
    };
    await pays(k);
    await go(20_000);
    const { receiptKey } = k.k.payment.value;
    expect(w.d.all('SELECT receipt_key_hash AS hash FROM payments')[0].hash).toBe(createHash('sha256').update(receiptKey).digest('hex'));
  });

  it.each([3, 30])('una aprobación que llega %i h después de un "no se cobró" vuelve a quedar para revisar', async (hours) => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(3000);
    k.powerOff();
    await go(1000);
    await pays(k);
    await go(10 * MIN);
    await w.review('id2', false); // Se equivocó: el banco sí había cobrado.
    await k2.payCode('1002');
    await pays(k2);
    await go(hours * HOUR);
    await usual(k2);
    await k.powerOn(0);
    await go(2 * MIN);
    expect(row(w)).toEqual({ state: 'aprobado', review: 1 });
  });
});

describe('la llamada', () => {
  it('sin red, "Terminar" cierra la pantalla en vez de no hacer nada', async () => {
    const [w, k] = await open('k1');
    await call(w, k);
    k.cut(0, 0);
    await go(1000);
    k.k.hangUp();
    await go(500);
    expect(k.k.phase.value).toBe('reposo');
  });
});
