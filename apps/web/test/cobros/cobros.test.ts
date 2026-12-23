import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { go, NOON, ready, skip, world } from './mundo.ts';
import { Desk } from '../../src/asesor/desk.ts';
import { paymentLine, summaryText } from '../../src/asesor/words.ts';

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
  const line = () => paymentLine(desk.payment.value!, 'Ramón', false);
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

describe('con el puente apagado, la orden de cobrar nunca sale', () => {
  const DOUBT = /todavía no confirma/;
  /** El hub ya sabe que a ese tótem le falta el lector, y el cliente pide pagar. */
  const dead = async () => {
    const [w, k, k2] = await open('k1', 'k2');
    k.k.awake.value = true;
    k.killBridge();
    await go(10_000);
    expect(w.hub.state.kiosks.k1.trouble).toContain('lector');
    await k.payCode('1002');
    await go(3000); // Antes de los 8 s que la página espera al lector.
    return { w, k, k2 };
  };
  /** Es seguro que no se cobró: nadie espera, ni ahora ni a los dos minutos. */
  const free = async (w: any, k: any, k2: any) => {
    expect(row(w).review).toBe(0);
    expect(w.hub.state.payments.id2).toMatchObject({ needsReview: false });
    expect(k.says().at(-1)).toMatch(/^No pude encender el lector de tarjetas\. No se le cobró nada/);
    await k2.payCode('1002');
    expect(k2.pad.lit).not.toBeNull();
    await go(5 * MIN);
    expect(row(w).review).toBe(0);
    expect(k.pad.sales).toEqual([]);
  };

  it('si el cliente cancela en la pantalla, no se le habla de dudas ni un instante', async () => {
    const { w, k, k2 } = await dead();
    k.k.cancelPayment();
    await go(500);
    expect(k.says().join(' ')).not.toMatch(DOUBT);
    expect(row(w).state).toBe('cancelado');
    await free(w, k, k2);
  });

  it('si se lo pide a Lucía, el tótem lo aclara enseguida', async () => {
    const { w, k, k2 } = await dead();
    k.k.choose('detener');
    await go(500);
    await free(w, k, k2);
  });

  it('si además no hay red, lo aclara al volver', async () => {
    const { w, k, k2 } = await dead();
    k.cut(0, 0);
    await go(1000);
    k.k.cancelPayment();
    await go(1000);
    expect(k.k.payment.value.state).toBe('cancelado');
    k.back();
    await go(5000);
    await free(w, k, k2);
  });

  it.each([
    ['el cliente cancela en la pantalla', (k: any) => k.k.cancelPayment()],
    ['nadie toca nada y la pantalla se cansa de esperar al lector', () => {}],
  ])('si la red vuelve cuando ya quedó en Pendientes, el tótem lo aclara: %s', async (_how, end) => {
    const { w, k, k2 } = await dead();
    // Un equipo nuevo: con el cuaderno vacío, el puente no puede asegurar nada de ese cobro.
    rmSync(k.file, { force: true });
    k.cut();
    await go(1000);
    end(k);
    await go(10_000);
    expect(k.k.payment.value).toMatchObject({ state: 'cancelado' });
    await go(5 * MIN);
    expect(row(w).review).toBe(1);
    await k.startBridge();
    await go(30_000);
    k.back();
    await go(30_000);
    expect(row(w).review).toBe(0);
    await k2.payCode('1002');
    expect(k2.pad.lit).not.toBeNull();
    expect(k.pad.sales).toEqual([]);
  });

  it('el asesor tampoco oye del banco', async () => {
    const [w, k] = await open('k1');
    const { desk, line } = consoleOf(w);
    k.k.awake.value = true;
    k.killBridge();
    await call(w, k);
    await go(10_000);
    await charge(w);
    await go(3000);
    desk.cancelCharge();
    await go(500);
    expect(desk.payment.value).toMatchObject({ needsReview: false });
    expect(line()).toMatch(/^El lector no encendió\. No se le cobró nada/);
  });
});

describe('el resumen de la llamada, si el banco contesta después de colgar', () => {
  const summary = (desk: Desk) => summaryText(desk.wrap.value!, 'a1', NOON);

  it.each([true, false])('queda al día (se cobró: %s)', async (ok) => {
    const [w, k] = await open('k1');
    const { desk } = consoleOf(w);
    await call(w, k);
    await charge(w);
    await go(3000);
    k.pad.card();
    await go(2000);
    k.k.hangUp();
    await go(1000);
    expect(desk.live.value).toBeNull();
    expect(desk.wrap.value!.inFlight).toMatchObject({ state: 'procesando' });
    expect(summary(desk)).toMatch(/Cobro sin confirmar: L.999\.99, cuenta 1002/);
    expect(summary(desk)).not.toContain('Sin cobros');
    k.pad.answer(ok);
    await go(5000);
    expect(row(w, last(w)).state).toBe(ok ? 'aprobado' : 'rechazado');
    expect(desk.wrap.value).toMatchObject({ inFlight: null, payments: ok ? [{ state: 'aprobado' }] : [] });
    expect(summary(desk)).toMatch(ok ? /Pago aprobado: L.999\.99/ : /Sin cobros/);
  });

  it('lo que el cliente pague después con Lucía no es de esa llamada', async () => {
    const [w, k] = await open('k1');
    const { desk } = consoleOf(w);
    await call(w, k);
    k.k.hangUp();
    await go(1000);
    expect(desk.wrap.value).not.toBeNull();
    k.k.choose('pagar');
    await go(100);
    if (!Object.keys(w.hub.state.payments).length) k.k.choose('codigo', '1002');
    await go(100);
    if (!Object.keys(w.hub.state.payments).length) k.k.choose('si');
    await go(3000);
    await pays(k);
    expect(row(w, last(w)).state).toBe('aprobado');
    expect(desk.wrap.value!.payments).toEqual([]);
    expect(summary(desk)).toContain('Sin cobros');
  });
});

describe('la terminal no confirma que se apagó', () => {
  it('a los dos minutos queda en Pendientes, y ningún otro tótem enciende por esa factura', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    const { desk, line } = consoleOf(w);
    await call(w, k);
    await charge(w);
    const id = last(w);
    await go(3000);
    k.pad.deaf = true;
    desk.cancelCharge();
    const said = new Set<string>();
    for (let i = 0; i < 150; i++) {
      await go(1000);
      said.add(line());
    }
    expect([...said].map((x) => x.slice(0, 22))).toEqual(['Deme un momento, estoy', 'El banco no nos ha con']);
    expect(row(w, id)).toEqual({ state: 'cancelado', review: 1 });
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
    expect(k2.says().at(-1)).toMatch(/no vuelva a pagar/);
    // El primer lector seguía encendido: esa tarjeta sí se cobra, una sola vez.
    await pays(k);
    expect(row(w, id)).toEqual({ state: 'aprobado', review: 1 });
    expect(w.invoice(BILL)).toBe('pagada');
    expect(k2.pad.sales).toEqual([]);
  });

  it('si por fin se apaga, la factura se suelta sola', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(3000);
    k.pad.deaf = true;
    k.k.cancelPayment();
    await go(3 * MIN);
    expect(row(w).review).toBe(1);
    k.pad.hears();
    await go(1000);
    expect(row(w).review).toBe(0);
    await k2.payCode('1002');
    expect(k2.pad.lit).not.toBeNull();
  });

  it('con un puente viejo, que apaga pero no lo firma, espera a una persona y luego se cobra', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    const { tell } = k.bridge;
    k.bridge.tell = (m: any) => tell.call(k.bridge, m.phase === 'cancelado' ? { ...m, outcome: undefined } : m);
    await k.payCode('1002');
    await go(3000);
    k.k.cancelPayment();
    await go(3 * MIN);
    expect(k.pad.lit).toBeNull();
    expect(row(w).review).toBe(1);
    await w.review('id2', false);
    await k2.payCode('1002');
    expect(k2.pad.lit).not.toBeNull();
    await go(5 * MIN);
    expect(row(w).review).toBe(0);
  });

  it('en lo normal, cancelar y pagar enseguida no deja dudas', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    await go(3000);
    k.k.cancelPayment();
    await go(3000);
    await k.payCode('1002');
    expect(k.pad.lit).not.toBeNull();
    await pays(k);
    await go(10 * MIN);
    expect(w.d.all('SELECT state, needs_review AS review FROM payments ORDER BY created_at').map((r: any) => ({ ...r }))).toEqual([{ state: 'cancelado', review: 0 }, { state: 'aprobado', review: 0 }]);
    expect(k.says().join(' ')).not.toMatch(/todavía no confirma/);
  });

  it('si la tarjeta entró en el primero mientras se intentaba otro, lo último que oye el cliente es la duda', async () => {
    const [w, k] = await open('k1');
    await k.payCode('1002');
    await go(3000);
    k.pad.deaf = true;
    k.k.choose('detener');
    await go(100);
    k.pad.card();
    k.k.choose('pagar');
    k.k.choose('si'); // El lector sigue ocupado con el primero.
    await go(1000);
    expect(k.pad.sales).toHaveLength(1);
    expect(Object.values(w.hub.state.payments).map((p: any) => [p.state, !!p.uncertain])).toEqual([['cancelado', true], ['cancelado', false]]);
    expect(k.says().at(-1)).toMatch(/todavía no confirma ese cobro\. Por favor no vuelva a pagar/);
    expect(k.k.payment.value).toMatchObject({ id: 'id2', uncertain: true });
    k.pad.answer(true);
    await go(1000);
    expect(row(w)).toEqual({ state: 'aprobado', review: 1 });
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
  it('«No se cobró» con el lector todavía encendido: si entra una tarjeta, la factura se vuelve a bloquear', async () => {
    const [w, k, k2] = await open('k1', 'k2');
    await k.payCode('1002');
    await go(3000);
    k.pad.deaf = true;
    k.k.cancelPayment();
    await go(3 * MIN);
    expect(row(w).review).toBe(1);
    await w.review('id2', false);
    expect(row(w).review).toBe(0);
    k.pad.card();
    await go(1000);
    expect(row(w).review).toBe(1);
    await k2.payCode('1002');
    expect(k2.pad.lit).toBeNull();
    expect(k2.says().at(-1)).toMatch(/no vuelva a pagar/);
    k.pad.answer(true);
    await go(3000);
    expect(row(w)).toEqual({ state: 'aprobado', review: 1 });
    expect(w.invoice(BILL)).toBe('pagada');
    expect(k2.pad.sales).toEqual([]);
  });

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

describe('la duda de un cobro anterior no tapa el que el asesor acaba de hacer', () => {
  /** Con un puente viejo, el primero (4127) se cancela sin confirmar; el segundo (`code`) termina con el banco. */
  const two = async (code: '1002' | '4127', ok: boolean) => {
    const [w, k] = await open('k1');
    const { desk } = consoleOf(w);
    const { tell } = k.bridge;
    k.bridge.tell = (m: any) => tell.call(k.bridge, m.phase === 'cancelado' ? { ...m, outcome: undefined } : m);
    await call(w, k);
    const start = async (c: string) => {
      await w.op('a1', { t: 'abrir_cuenta', code: c });
      await w.op('a1', { t: 'cobrar', code: c, invoiceIds: [`F-${c}-202612`] });
      await go(3000);
      return last(w);
    };
    const first = await start('4127');
    desk.cancelCharge();
    await go(1000);
    const second = await start(code);
    expect(desk.payment.value).toMatchObject({ id: second, state: 'esperando_tarjeta' });
    await pays(k, ok);
    const notices: string[] = [];
    onTestFinished(desk.notice.subscribe((n) => void (n && notices.push(n.text))));
    await go(2 * MIN);
    expect(w.hub.state.payments[first]).toMatchObject({ uncertain: true });
    return { w, k, desk, first, second, notices };
  };
  const NOTICE = [expect.stringMatching(/^El cobro de la cuenta 4127, de L.999\.99, quedó sin confirmar\. No lo cobre otra vez: está en Pendientes\.$/)];

  it('si era de otra factura, sigue a la vista que el banco lo rechazó, y la duda se avisa aparte', async () => {
    const { w, desk, first, second, notices } = await two('1002', false);
    expect(desk.payment.value).toMatchObject({ id: second, state: 'rechazado' });
    expect(notices).toEqual(NOTICE);
    expect(desk.live.value).not.toBeNull();
    // Que se aclare tampoco lo tapa; si resulta que sí se cobró, es dinero: eso sí.
    await w.review(first, true);
    await go(100);
    expect(desk.payment.value).toMatchObject({ id: first, state: 'aprobado' });
  });

  it('si ya se pagó, sigue a la vista que se aprobó', async () => {
    const { w, k, desk, first, second, notices } = await two('4127', true);
    expect(desk.payment.value).toMatchObject({ id: second, state: 'aprobado' });
    expect(k.k.payment.value).toMatchObject({ id: second, state: 'aprobado' });
    expect(notices).toEqual(NOTICE);
    await w.review(first, false);
    await go(100);
    expect(desk.payment.value).toMatchObject({ id: second, state: 'aprobado' });
  });

  it('al colgar, el cierre recuerda la duda aunque el último cobro haya sido otro', async () => {
    const { w, desk, first } = await two('1002', false);
    desk.hangUp();
    await go(1000);
    expect(desk.wrap.value!.inFlight).toMatchObject({ id: first, customerCode: '4127', uncertain: true });
    expect(row(w, first).review).toBe(1);
  });

  it('y si se aclaró antes de colgar, no', async () => {
    const { w, desk, first } = await two('1002', false);
    await w.review(first, false);
    await go(100);
    desk.hangUp();
    await go(1000);
    expect(desk.wrap.value!.inFlight).toBeNull();
  });

  it('si era por la misma factura y no se pagó, lo que queda a la vista es la duda', async () => {
    const { desk, first } = await two('4127', false);
    expect(desk.payment.value).toMatchObject({ id: first, uncertain: true });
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
