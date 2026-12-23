import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { go, NOON, ready, skip, world } from './mundo.ts';
import { Desk } from '../../src/asesor/desk.ts';
import { paymentLine } from '../../src/asesor/words.ts';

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
  await w.op('a1', { t: 'atender', sessionId: (Object.values(w.hub.state.sessions) as any[]).find((s) => s.kioskId === k.id).id });
  await go(3000);
  k.k.call.value.state.value = 'conectada'; // Aquí no hay video; sin esto el tótem devuelve al cliente a la fila a los 20 s.
  await w.op('a1', { t: 'abrir_cuenta', code: '1002' });
};
const charge = (w: any) => w.op('a1', { t: 'cobrar', code: '1002', invoiceIds: [BILL] });
const row = (w: any, id = 'id2') => w.d.all('SELECT state, needs_review AS review FROM payments WHERE id = ?', id).map((r: any) => ({ ...r }))[0];
const last = (w: any) => Object.keys(w.hub.state.payments).at(-1)!;
/** La consola de verdad, conectada al mismo servidor. */
const consoleOf = (w: any) => {
  const subs = new Set<any>();
  w.onSend = (to: string, m: any) => to === 'asesor:a1' && subs.forEach((f) => f(m));
  const link: any = { status: signal('conectado'), now: () => Date.now(), on: (f: any) => (subs.add(f), () => subs.delete(f)), send: (m: any) => void w.op('a1', m), close() {} };
  const desk = new Desk({ id: 'a1', name: 'a1', title: 'Asesor' }, 'ASI Network', link);
  onTestFinished(() => desk.dispose());
  /** Lo que se le propone decir al cliente. */
  const line = () => paymentLine(desk.payment.value!, 'Ramón', false, Date.now());
  return { desk, line };
};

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

  it('si el cobro vence antes de que se note el apagón, otro tótem no enciende por esa factura', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(90_000);
    k.powerOff(); // El servidor lo nota a los 50 s.
    await go(5000);
    await pays(k);
    await go(25_000);
    expect(row(w).state).toBe('vencido');
    expect(w.hub.state.kiosks.k1.connId).not.toBeNull();
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
    expect(k2.says().at(-1)).toMatch(/todavía no me confirma si cobró\. Espere dos minutos/);
    await go(MIN); // Ya se notó: ahora sí hay algo que revisar.
    expect(row(w).review).toBe(1);
    k2.k.choose('si');
    await go(200);
    expect(k2.pad.lit).toBeNull();
    expect(k2.says().at(-1)).toMatch(/no vuelva a pagar/);
    await k.powerOn(0);
    await go(MIN);
    expect(row(w).state).toBe('aprobado');
    expect(w.invoice(BILL)).toBe('pagada');
  });

  it('si la luz vuelve antes de que se note el apagón, no dice que no se cobró', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    await go(90_000);
    k.powerOff();
    await go(5000);
    await pays(k);
    await go(25_000);
    await k.powerOn(15_000); // La página vuelve antes que el puente.
    await go(5000);
    expect(k.says().at(-1)).not.toMatch(/no se le cobró nada/i);
    await go(MIN);
    expect(row(w).state).toBe('aprobado');
  });

  it.each(['vence', 'se cancela'])('si %s con el lector en orden, otro tótem puede cobrar enseguida', async (how) => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(how === 'vence' ? 2 * MIN : 3000);
    if (how !== 'vence') k.k.cancelPayment();
    await go(300);
    expect(['vencido', 'cancelado']).toContain(row(w).state);
    await k2.payCode('1002');
    expect(k2.pad.lit).not.toBeNull();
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
    await skip(hours * HOUR);
    await usual(k2);
    await k.powerOn(0);
    await go(2 * MIN);
    expect(row(w)).toEqual({ state: 'aprobado', review: 1 });
  });
});

describe('una persona contesta en Pendientes', () => {
  it.each([true, false])('y Lucía dice lo que ya se sabe (se cobró: %s)', async (charged) => {
    const [w, k] = await open('k1');
    w.secrets.set('k1', 'nuevo'.padEnd(64, 'x')); // El banco contesta, pero la firma no se puede comprobar.
    await k.payCode('1002');
    k.pad.card();
    await go(3000);
    k.pad.answer(charged);
    await go(4 * MIN);
    expect(k.says().at(-1)).toMatch(/todavía no confirma ese cobro/);
    await w.review('id2', charged);
    await go(500);
    expect(k.k.payment.value).toMatchObject({ state: charged ? 'aprobado' : 'vencido' });
    expect(k.k.payment.value.uncertain).toBeUndefined();
    const known = k.says().length - 1;
    k.cut(0, 0);
    await go(3000);
    k.back();
    await go(30_000); // Vuelve a conectarse y repite lo último.
    expect(k.says().length).toBeGreaterThan(known + 1);
    for (const text of k.says().slice(known)) expect(text).toMatch(charged ? /Su pago de L.999\.99 fue aprobado/ : /Ya lo revisamos con el banco: no se le cobró nada/);
  });
});

describe('lo que ve el asesor mientras el lector no confirma', () => {
  const NOTHING = /no se le cobró nada/i;

  it('en lo normal es un momento, y luego dice que no se cobró', async () => {
    const [w, k] = await open('k1');
    const { desk, line } = consoleOf(w);
    await call(w, k);
    await charge(w);
    await go(3000);
    desk.cancelCharge();
    await go(10);
    expect(desk.payment.value!.state).toBe('cancelado');
    expect(line()).toMatch(/^Deme un momento/);
    await go(2000);
    expect(line()).toMatch(NOTHING);
  });

  it('si se fue la luz y nadie lo ha notado, no dice que no se cobró', async () => {
    const [w, k] = await open('k1');
    const { desk, line } = consoleOf(w);
    await call(w, k);
    await charge(w);
    await go(90_000);
    k.powerOff(); // El servidor lo nota a los 50 s.
    await go(5000);
    await pays(k);
    const said = new Set<string>();
    while (desk.live.value) {
      said.add(line());
      await go(1000);
    }
    // La llamada ya se dio por perdida: la duda sigue a la vista.
    expect(desk.wrap.value!.inFlight).toMatchObject({ state: 'vencido', uncertain: true });
    expect([...said].map((x) => x.slice(0, 22))).toEqual(['Ramón, ya le encendí e', 'Deme un momento, estoy', 'El banco no nos ha con']);
  });

  it('si ya cerró el aviso, la confirmación no lo vuelve a abrir', async () => {
    const [w, k] = await open('k1');
    const { desk } = consoleOf(w);
    await call(w, k);
    await charge(w);
    await go(3000);
    desk.cancelCharge();
    await go(10);
    desk.clearPayment();
    await go(2000);
    expect(w.hub.state.payments[last(w)].needsReview).toBe(false);
    expect(desk.payment.value).toBeNull();
  });

  it('si otro tótem no ha confirmado esa factura, le dice cuánto esperar', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    const { desk } = consoleOf(w);
    await k.payCode('1002');
    await go(90_000);
    k.powerOff();
    await go(35_000);
    await call(w, k2);
    desk.charge([BILL]);
    await go(100);
    expect(k2.pad.lit).toBeNull();
    expect(desk.charging.value).toBe(false);
    expect(desk.notice.value).toMatchObject({ tone: 'error', text: expect.stringMatching(/otro tótem.*Espere dos minutos y pruebe de nuevo/) });
    expect(desk.notice.value!.text).not.toContain('Pendientes');
  });
});

describe('los cuadernos de cada prueba se borran', () => {
  let dir = '';
  it.fails('también si la prueba falla', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    if (existsSync(k.file)) dir = w.dir;
    throw new Error('a propósito');
  });
  it('y no queda la carpeta', () => {
    expect(dir).toContain('ventanilla-libro-');
    expect(existsSync(dir)).toBe(false);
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
