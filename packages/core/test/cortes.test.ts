import { describe, expect, it } from 'vitest';
import { CANCELLED_AT_READER, DEMO_COMPANY, emptyState, Hub, LIMITS, MemoryData, unconfirmed, type HubDeps, type HubState, type Payment, type ToKiosk, type ToOperator } from '../src/index.ts';

/** Todo lo que puede salir mal con pinpad de verdad y una red que se cae. */

const NOON = Date.UTC(2026, 11, 22, 18, 30);
const NOV = 'F-2045-202611';

function setup(over: Partial<HubDeps> = {}) {
  const box = { now: NOON, n: 0, wake: null as number | null, out: new Map<string, (ToKiosk | ToOperator)[]>() };
  const data = new MemoryData();
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => box.now, id: () => `id${++box.n}`,
    send: (to, m) => { const l = box.out.get(to) ?? []; l.push(structuredClone(m)); box.out.set(to, l); },
    persist: () => undefined, wakeAt: (t) => { box.wake = t; }, ice: async () => [], simulated: false,
    verifyOutcome: async (_p, o) => o.signature === 'firma', ...over,
  }, emptyState());
  const all = (to: string) => box.out.get(to) ?? [];
  const last = (to: string, t: string) => all(to).filter((m) => m.t === t).at(-1) as any;
  const connect = (k: string) => hub.connectKiosk({ id: k, name: k, place: 'Gracias' }, `c-${k}`);
  const kiosk = (m: unknown, k = 'k1') => hub.receive(`totem:${k}`, `c-${k}`, m);
  const op = (m: unknown, a = 'a1') => hub.receive(`asesor:${a}`, `c-${a}`, m);
  const pass = async (ms: number) => { box.now += ms; await hub.tick(); };
  /** Adelanta el reloj despertando solo cuando el hub lo pidió, como la alarma de verdad. */
  const sleep = async (ms: number) => {
    const until = box.now + ms;
    for (let i = 0; box.wake !== null && box.wake <= until; i++) {
      if (i > 200) throw new Error('el hub se despierta sin parar');
      box.now = Math.max(box.now, box.wake);
      await hub.tick();
    }
    box.now = until;
  };
  const cut = (k = 'k1') => hub.disconnect(`totem:${k}`, `c-${k}`);
  /** Llega, pide a alguien y el asesor contesta. */
  const call = async (k = 'k1', a = 'a1') => {
    if (!hub.state.kiosks[k]?.connId) await connect(k);
    if (!hub.state.operators[a]?.connId) await hub.connectOperator({ id: a, name: 'Daniel Reyes', title: 'Asesor' }, `c-${a}`);
    await op({ t: 'disponible', on: true }, a);
    await kiosk({ t: 'hola' }, k);
    await kiosk({ t: 'toca', id: 'persona' }, k);
    const s = Object.values(hub.state.sessions).find((x) => x.kioskId === k)!;
    await op({ t: 'atender', sessionId: s.id }, a);
  };
  const charge = async (code: string, ids: string[], a = 'a1') => {
    await op({ t: 'abrir_cuenta', code }, a);
    await op({ t: 'cobrar', code, invoiceIds: ids }, a);
    return Object.values(hub.state.payments).at(-1) as Payment;
  };
  return { box, data, hub, all, last, connect, kiosk, op, pass, sleep, cut, call, charge };
}
const signed = (approved: boolean) => ({ approved, signature: 'firma', ...(approved ? { authCode: '482913' } : {}) });

describe('el tótem pierde la red con el lector encendido', () => {
  it('al vencer queda en duda: la factura se bloquea hasta saber qué pasó', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.cut();
    await t.sleep(LIMITS.paymentMs + 1000);
    expect(p).toMatchObject({ state: 'vencido', uncertain: true, needsReview: true });
    await t.call('k2');
    expect(await t.charge('2045', [NOV])).toBe(p);
    expect(t.last('asesor:a1', 'error').code).toBe('cobro_por_confirmar');
    // Vuelve el lunes con la aprobación firmada.
    await t.sleep(44 * 60 * 60_000);
    await t.connect('k1');
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(true) });
    expect(p).toMatchObject({ state: 'aprobado', needsReview: true });
  });

  it('si el asesor cancela sin saber que no hay red, también', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.cut();
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    expect(p).toMatchObject({ state: 'cancelado', uncertain: true });
  });

  it('un corte que se nota tarde pone en duda lo que se acababa de apagar', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    expect(p.uncertain).toBeUndefined();
    await t.pass(40_000);
    await t.cut();
    expect(p.uncertain).toBe(true);
  });

  it('pero no si el lector ya había confirmado que no cobró', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    await t.cut();
    expect(p.uncertain).toBeUndefined();
    expect(p.state).toBe('cancelado');
  });

  it('al volver con un "no" firmado, la factura queda libre', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.cut();
    await t.sleep(LIMITS.paymentMs + 1000);
    await t.connect('k1');
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(p).toMatchObject({ state: 'rechazado', needsReview: false });
    expect(p.uncertain).toBeUndefined();
    await t.call('k1');
    expect(await t.charge('2045', [NOV])).not.toBe(p);
  });

  it('y si el lector ni encendió, basta con que el tótem lo diga', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.cut();
    await t.sleep(LIMITS.paymentMs + 1000);
    await t.connect('k1');
    await t.kiosk({ t: 'pago_cancelar', paymentId: p.id, reason: 'lector' });
    expect(p.uncertain).toBeUndefined();
    expect(p.state).toBe('rechazado');
  });

  it('y Lucía no le echa la culpa al banco: nadie puso una tarjeta', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'equipo', trouble: ['lector'] });
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const p = Object.values(t.hub.state.payments)[0]!;
    await t.kiosk({ t: 'toca', id: 'detener' });
    expect(p.uncertain).toBe(true);
    await t.kiosk({ t: 'pago_cancelar', paymentId: p.id, reason: 'lector' });
    expect(p).toMatchObject({ state: 'rechazado', needsReview: false });
    expect(t.last('totem:k1', 'avatar').say.text).toBe('No pude encender el lector de tarjetas. No se le cobró nada. ¿Le ayudo con algo más?');
  });

  it('eso no vale si ya hubo tarjeta', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    await t.sleep(LIMITS.processingMs + 1000);
    await t.kiosk({ t: 'pago_cancelar', paymentId: p.id, reason: 'lector' });
    expect(p.uncertain).toBe(true);
  });

  it('una tarjeta que entra cuando aquí ya se había apagado lo pone en duda', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    expect(p.uncertain).toBe(true);
  });

  it('lo que ya revisó una persona se vuelve a dudar una sola vez, y solo si se sabe de una tarjeta que no se conocía', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.cut();
    await t.sleep(LIMITS.paymentMs + 1000);
    await t.hub.reviewed(p.id, false, 'ana');
    await t.connect('k1');
    expect(p.uncertain).toBeUndefined();
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    expect(p).toMatchObject({ uncertain: true, needsReview: true });
    // La segunda respuesta ya cuenta con la tarjeta: el tótem repite el aviso en cada conexión y no cambia nada.
    await t.hub.reviewed(p.id, false, 'ana');
    await t.cut();
    await t.connect('k1');
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    expect(p).toMatchObject({ byHand: true, needsReview: false });
    expect(p.uncertain).toBeUndefined();
  });

  it('dar de baja un tótem con el lector encendido deja el cobro por revisar', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.hub.forgetKiosk('k1');
    expect(p.uncertain).toBe(true);
  });
});

it('un cancelado que el lector nunca confirmó se recuerda más de un día', async () => {
  const t = setup();
  await t.call();
  const p = await t.charge('2045', [NOV]);
  await t.op({ t: 'cancelar_cobro', paymentId: p.id });
  await t.op({ t: 'colgar' });
  await t.kiosk({ t: 'presencia', present: false });
  await t.sleep(3 * LIMITS.lateMs);
  await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(true) });
  expect(p).toMatchObject({ state: 'aprobado', needsReview: true });
});

it('un aprobado que ya nadie recuerda queda escrito en la bitácora', async () => {
  const t = setup();
  await t.connect('k1');
  await t.kiosk({ t: 'pago_resultado', paymentId: 'viejo', outcome: signed(true) });
  expect((t.data as unknown as { store: { audit: unknown[] } }).store.audit.at(-1)).toMatchObject({ action: 'cobro.desconocido', subject: 'viejo', detail: '482913' });
});

it('cancelar en el lector antes de poner la tarjeta no es un rechazo del banco', async () => {
  const t = setup();
  await t.call();
  const p = await t.charge('2045', [NOV]);
  await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: { ...signed(false), declineReason: CANCELLED_AT_READER } });
  expect(p).toMatchObject({ state: 'cancelado', needsReview: false });
  expect(p.declineReason).toBeUndefined();
});

it('dos tótems no cobran a la vez la misma factura', async () => {
  const t = setup();
  await t.call('k1', 'a1');
  await t.call('k2', 'a2');
  const p = await t.charge('2045', [NOV], 'a1');
  await t.charge('2045', [NOV], 'a2');
  expect(t.last('asesor:a2', 'error').code).toBe('cobro_en_otro_totem');
  await t.kiosk({ t: 'pago_avance', paymentId: p.id });
  await t.charge('2045', [NOV], 'a2');
  expect(t.last('asesor:a2', 'error').code).toBe('cobro_en_otro_totem');
  expect(t.last('asesor:a2', 'error').message).toContain('Espere tres minutos');
  expect(Object.keys(t.hub.state.payments)).toEqual([p.id]);
});

describe('otro tótem acaba de apagar esa factura y su lector no confirma', () => {
  /** El asesor apaga el cobro del k1; el lector no contesta. */
  const loose = async () => {
    const t = setup();
    await t.call('k1', 'a1');
    const p = await t.charge('2045', [NOV], 'a1');
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    return { t, p };
  };
  const pays = async (t: ReturnType<typeof setup>, code: string) => {
    await t.connect('k2');
    await t.kiosk({ t: 'hola' }, 'k2');
    await t.kiosk({ t: 'toca', id: 'pagar' }, 'k2');
    await t.kiosk({ t: 'toca', id: 'codigo', value: code }, 'k2');
    await t.kiosk({ t: 'toca', id: 'si' }, 'k2');
  };

  it('al asesor se le dice cuánto esperar y por qué, sin mandarlo a Pendientes', async () => {
    const { t, p } = await loose();
    await t.call('k2', 'a2');
    await t.pass(5000);
    await t.charge('2045', [NOV], 'a2');
    expect(t.last('asesor:a2', 'error').code).toBe('cobro_en_otro_totem');
    expect(t.last('asesor:a2', 'error').message).toMatch(/otro tótem.*todavía no confirma si cobró\. Espere dos minutos/);
    expect(t.last('asesor:a2', 'error').message).not.toContain('Pendientes');
    await t.pass(60_000);
    await t.charge('2045', [NOV], 'a2');
    expect(t.last('asesor:a2', 'error').message).toContain('Espere un minuto');
    // Se nota el corte: ahora sí está en Pendientes.
    await t.cut('k1');
    expect(p.needsReview).toBe(true);
    await t.charge('2045', [NOV], 'a2');
    expect(t.last('asesor:a2', 'error').code).toBe('cobro_por_confirmar');
  });

  it('Lucía dice lo mismo, y si a los dos minutos nadie confirma, queda en Pendientes en vez de soltarse', async () => {
    const { t, p } = await loose();
    await pays(t, '2045');
    const { say } = t.last('totem:k2', 'avatar');
    expect(say.text).toMatch(/otra de nuestras pantallas.*Espere dos minutos y lo intentamos otra vez/);
    expect(say.text).not.toMatch(/no se le cobró nada|el banco/i);
    expect(say.choices[0]).toMatchObject({ id: 'si', label: 'Intentar de nuevo' });
    expect(t.last('totem:k2', 'cobro')).toBeUndefined();
    // La alarma puede sonar tarde: ni en ese hueco se suelta.
    t.box.now += LIMITS.recentMs + 5000;
    await t.kiosk({ t: 'toca', id: 'si' }, 'k2');
    expect(t.last('totem:k2', 'cobro')).toBeUndefined();
    await t.hub.tick();
    expect(p).toMatchObject({ state: 'cancelado', uncertain: true, needsReview: true });
    await t.kiosk({ t: 'toca', id: 'si' }, 'k2');
    expect(t.last('totem:k2', 'cobro')).toBeUndefined();
    expect(t.last('totem:k2', 'avatar').say.text).toMatch(/no vuelva a pagar/);
    // Una persona lo compara con el banco, y ya se puede cobrar.
    await t.hub.reviewed(p.id, false, 'ana');
    await t.kiosk({ t: 'toca', id: 'pagar' }, 'k2');
    await t.kiosk({ t: 'toca', id: 'si' }, 'k2');
    expect(t.last('totem:k2', 'cobro').payment.state).toBe('esperando_tarjeta');
  });

  it('a esa hora el hub se despierta solo, le avisa al asesor y le pide al puente que lo aclare', async () => {
    const { t, p } = await loose();
    await t.sleep(LIMITS.recentMs - 1);
    expect(p.uncertain).toBeUndefined();
    await t.sleep(1);
    expect(p.uncertain).toBe(true);
    expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: p.id, uncertain: true });
    expect(t.last('totem:k1', 'aclarar').payments).toEqual([{ id: p.id, nonce: p.nonce, amountCents: p.amountCents, createdAt: p.createdAt }]);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(p.uncertain).toBeUndefined();
    expect(p.needsReview).toBe(false);
  });

  it.each(['firma', 'lector'])('si se confirma a tiempo, nunca hay duda (%s)', async (how) => {
    const { t, p } = await loose();
    await t.sleep(2000);
    await t.kiosk(how === 'firma' ? { t: 'pago_resultado', paymentId: p.id, outcome: signed(false) } : { t: 'pago_cancelar', paymentId: p.id, reason: 'lector' });
    await t.sleep(60 * 60_000);
    expect(p).toMatchObject({ state: 'cancelado', needsReview: false });
    expect(t.last('totem:k1', 'aclarar')).toBeUndefined();
  });

  it('en la demostración no hay lector que esperar', async () => {
    const t = setup({ simulated: true });
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    await t.sleep(60 * 60_000);
    expect(p.uncertain).toBeUndefined();
  });

  it('en cuanto el lector confirma, se puede cobrar, y el asesor que lo apagó se entera', async () => {
    const { t, p } = await loose();
    const seen = t.all('totem:k1').length;
    expect(unconfirmed(t.last('asesor:a1', 'cobro').payment)).toBe(true);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: p.id, state: 'cancelado', needsReview: false });
    expect(unconfirmed(t.last('asesor:a1', 'cobro').payment)).toBe(false);
    // La pantalla ya lo había dicho: no se repite.
    expect(t.all('totem:k1').slice(seen)).toEqual([]);
    await pays(t, '2045');
    expect(t.last('totem:k2', 'cobro').payment.state).toBe('esperando_tarjeta');
  });
});

describe('una persona contesta en Pendientes y el cliente sigue ahí', () => {
  /** Paga con Lucía, pone la tarjeta y el banco no contesta. */
  const doubt = async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const p = Object.values(t.hub.state.payments)[0]!;
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    await t.pass(LIMITS.processingMs);
    expect(t.last('totem:k1', 'avatar').say.text).toContain('todavía no confirma');
    return { t, p };
  };

  it('sí se cobró: Lucía lo dice, y al reconectar no vuelve a la duda', async () => {
    const { t, p } = await doubt();
    await t.hub.reviewed(p.id, true, 'ana');
    expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ state: 'aprobado' });
    expect(t.last('totem:k1', 'cobro').payment).not.toHaveProperty('uncertain');
    expect(t.last('totem:k1', 'avatar').say).toMatchObject({ view: { kind: 'recibo', paymentId: p.id } });
    expect(t.last('totem:k1', 'avatar').say.text).toMatch(/fue aprobado y su internet ya está reactivado/);
    await t.cut();
    await t.connect('k1');
    expect(t.last('totem:k1', 'avatar').say.text).toContain('fue aprobado');
    expect(Object.values(t.hub.state.sessions)[0]!.paidCents).toBe(p.amountCents);
  });

  it('no se cobró: Lucía lo dice y ofrece intentarlo', async () => {
    const { t, p } = await doubt();
    await t.hub.reviewed(p.id, false, 'ana');
    expect(t.last('totem:k1', 'cobro').payment).not.toHaveProperty('uncertain');
    expect(t.last('totem:k1', 'avatar').say.text).toBe('Ya lo revisamos con el banco: no se le cobró nada. ¿Lo intentamos otra vez?');
    await t.kiosk({ t: 'toca', id: 'si' });
    expect(t.last('totem:k1', 'cobro').payment.state).toBe('esperando_tarjeta');
    expect(t.last('totem:k1', 'cobro').payment.id).not.toBe(p.id);
  });

  it('en una llamada lo ve el asesor, con la cuenta al día', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('1002', ['F-1002-202612']);
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    await t.pass(LIMITS.processingMs);
    expect(t.last('asesor:a1', 'cobro').payment.uncertain).toBe(true);
    await t.hub.reviewed(p.id, true, 'ana');
    expect(t.last('asesor:a1', 'cobro').payment.state).toBe('aprobado');
    expect(t.last('asesor:a1', 'cuenta').account.status).toBe('activo');
  });

  it.each([true, false])('con otro cobro encendido en ese tótem no lo interrumpe (se cobró: %s)', async (charged) => {
    const { t, p } = await doubt();
    const { before } = await second(t);
    await t.hub.reviewed(p.id, charged, 'ana');
    expect(t.all('totem:k1').slice(before)).toEqual([]);
    expect(p.uncertain).toBeUndefined();
    expect((await t.data.findCustomer('1002'))!.status).toBe(charged ? 'activo' : 'suspendido');
  });

  /** Con el lector ya encendido para otra cuenta, llega algo del cobro de antes. */
  const second = async (t: ReturnType<typeof setup>) => {
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '2045' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const other = t.last('totem:k1', 'cobro').payment;
    expect(other).toMatchObject({ customerCode: '2045', state: 'esperando_tarjeta' });
    return { said: t.last('totem:k1', 'avatar').say.text, before: t.all('totem:k1').length };
  };
  const about = (t: ReturnType<typeof setup>, before: number) => t.all('totem:k1').slice(before).filter((m) => m.t === 'cobro' || m.t === 'avatar');

  it('tampoco lo interrumpe el "no" del lector', async () => {
    const { t, p } = await doubt();
    const { before } = await second(t);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(p).toMatchObject({ state: 'rechazado', needsReview: false });
    expect(about(t, before)).toEqual([]);
  });

  it('ni la duda por el cobro de antes: Lucía sigue con el que está encendido', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const p = Object.values(t.hub.state.payments)[0]!;
    await t.sleep(LIMITS.paymentMs + 1000);
    expect(p.state).toBe('vencido');
    const { said, before } = await second(t);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: { ...signed(true), signature: 'otra' } });
    expect(p).toMatchObject({ uncertain: true, needsReview: true });
    expect(about(t, before)).toEqual([]);
    await t.cut();
    await t.connect('k1');
    expect(t.last('totem:k1', 'avatar').say.text).toBe(said);
  });

  describe('y cuando ese otro cobro termina, el primero sigue en duda', () => {
    /** El primero vence; con el segundo encendido, avisa que sí le habían puesto una tarjeta. */
    const both = async (bill: 'la misma factura' | 'otra cuenta') => {
      const t = setup();
      await t.connect('k1');
      await t.kiosk({ t: 'hola' });
      await t.kiosk({ t: 'toca', id: 'pagar' });
      await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
      await t.kiosk({ t: 'toca', id: 'si' });
      const first = Object.values(t.hub.state.payments)[0]!;
      await t.sleep(LIMITS.paymentMs);
      if (bill === 'otra cuenta') await second(t);
      else await t.kiosk({ t: 'toca', id: 'si' });
      const other = Object.values(t.hub.state.payments)[1]!;
      expect(other.state).toBe('esperando_tarjeta');
      await t.kiosk({ t: 'pago_avance', paymentId: first.id });
      expect(first.uncertain).toBe(true);
      expect(t.last('totem:k1', 'cobro').payment.id).toBe(other.id);
      return { t, first, other };
    };
    const ends: [string, string, (t: ReturnType<typeof setup>, id: string) => Promise<unknown>][] = [
      ['el lector seguía ocupado', 'No pude encender el lector de tarjetas. No se le cobró nada.', (t, id) => t.kiosk({ t: 'pago_cancelar', paymentId: id, reason: 'lector' })],
      ['el cliente lo cancela', 'Está bien, ya apagué el lector. No se le cobró nada.', (t) => t.kiosk({ t: 'toca', id: 'detener' })],
      ['vence', 'Apagué el lector porque pasó mucho tiempo. No se le cobró nada.', (t) => t.sleep(LIMITS.paymentMs)],
      ['el banco lo rechaza', 'El banco no aprobó la tarjeta. No se le cobró nada.', (t, id) => t.kiosk({ t: 'pago_resultado', paymentId: id, outcome: signed(false) })],
    ];
    const texts = (seen: (ToKiosk | ToOperator)[]) => seen.flatMap((m) => (m.t === 'avatar' ? [m.say.text] : []));
    const shown = (seen: (ToKiosk | ToOperator)[]) => seen.flatMap((m) => (m.t === 'cobro' ? [m.payment.id] : []));

    it.each(ends)('%s, y era por la misma factura: lo último que ve y oye es la duda', async (_how, _line, end) => {
      const { t, first, other } = await both('la misma factura');
      const before = t.all('totem:k1').length;
      await end(t, other.id);
      expect(['cancelado', 'vencido', 'rechazado']).toContain(other.state);
      const seen = about(t, before);
      // El segundo también sale, para que su lector se apague; lo que queda a la vista es la duda.
      expect(shown(seen)).toEqual([other.id, first.id]);
      expect(t.last('totem:k1', 'cobro').payment.uncertain).toBe(true);
      const says = texts(seen);
      expect(says).toHaveLength(1);
      expect(says[0]).toMatch(/todavía no confirma ese cobro\. Por favor no vuelva a pagar/);
      // Que el lector confirme el segundo no la quita, y tras un corte corto vuelve a salir.
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
      expect(about(t, before)).toEqual(seen);
      await t.cut();
      await t.connect('k1');
      expect(t.last('totem:k1', 'cobro').payment.id).toBe(first.id);
      expect(t.last('totem:k1', 'avatar').say.text).toBe(says[0]);
    });

    it.each(ends)('%s, y era de otra cuenta: se dice cómo terminó y se recuerda la duda', async (_how, line, end) => {
      const { t, other } = await both('otra cuenta');
      const before = t.all('totem:k1').length;
      await end(t, other.id);
      const seen = about(t, before);
      expect(shown(seen)).toEqual([other.id]);
      const says = texts(seen);
      expect(says).toHaveLength(1);
      expect(says[0]).toContain(`${line} El banco todavía no confirma el cobro anterior, de L 999.99: ese no lo vuelva a pagar. ¿`);
      expect(t.last('totem:k1', 'avatar').say.speech).toContain('novecientos noventa y nueve lempiras');
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
      await t.cut();
      await t.connect('k1');
      expect(t.last('totem:k1', 'cobro').payment.id).toBe(other.id);
      expect(t.last('totem:k1', 'avatar').say.text).toBe(says[0]);
      // Lo recuerda una vez, no en cada frase.
      await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
      await t.kiosk({ t: 'toca', id: 'no' });
      expect(t.last('totem:k1', 'avatar').say.text).toBe('Está bien, no hay problema. ¿Le ayudo con algo más?');
    });

    it('si el banco rechazó el de otra cuenta, se puede intentar de nuevo', async () => {
      const { t, other } = await both('otra cuenta');
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: { ...signed(false), declineReason: 'Fondos insuficientes' } });
      expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ id: other.id, state: 'rechazado', declineReason: 'Fondos insuficientes' });
      expect(t.last('totem:k1', 'avatar').say.choices[0]).toMatchObject({ id: 'si', label: 'Intentar de nuevo' });
      await t.kiosk({ t: 'toca', id: 'si' });
      expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ customerCode: '2045', state: 'esperando_tarjeta' });
    });

    it('si el segundo sí se aprueba, sale su recibo', async () => {
      const { t, other } = await both('otra cuenta');
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(true) });
      expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ id: other.id, state: 'aprobado' });
      expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('recibo');
    });

    it('en una llamada, el asesor ve cómo terminó el que encendió, y a la salida Lucía recuerda la duda', async () => {
      const t = setup();
      await t.call();
      const first = await t.charge('2045', [NOV]);
      await t.op({ t: 'cancelar_cobro', paymentId: first.id });
      const other = await t.charge('1002', ['F-1002-202612']);
      await t.kiosk({ t: 'pago_avance', paymentId: first.id });
      expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: first.id, uncertain: true });
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
      expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: other.id, state: 'rechazado' });
      await t.op({ t: 'colgar' });
      expect(t.last('totem:k1', 'avatar').say.text).toMatch(/^Aquí sigo.* El banco todavía no confirma el cobro anterior, de L [\d.]+: ese no lo vuelva a pagar\.$/);
    });

    it('y si era por la misma factura, el asesor se queda con la duda aunque después el lector confirme el segundo', async () => {
      const t = setup();
      await t.call();
      const first = await t.charge('2045', [NOV]);
      await t.op({ t: 'cancelar_cobro', paymentId: first.id });
      const other = await t.charge('2045', [NOV]);
      await t.kiosk({ t: 'pago_avance', paymentId: first.id });
      await t.op({ t: 'cancelar_cobro', paymentId: other.id });
      expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: first.id, uncertain: true });
      await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
      expect(other.needsReview).toBe(false);
      expect(t.last('asesor:a1', 'cobro').payment.id).toBe(first.id);
    });
  });
});

describe('la duda que nace del reloj no interrumpe', () => {
  /** Cancela con Lucía, y el lector apaga pero no lo confirma: un puente viejo. */
  const cancelled = async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const p = Object.values(t.hub.state.payments)[0]!;
    await t.kiosk({ t: 'toca', id: 'detener' });
    expect(p.state).toBe('cancelado');
    return { t, p };
  };
  const DOUBT = /todavía no confirma/;

  it('canceló y luego pagó bien: el recibo se queda, también tras un corte, y la duda va a Pendientes', async () => {
    const { t, p } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const other = Object.values(t.hub.state.payments)[1]!;
    await t.sleep(40_000);
    await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(true) });
    const before = t.all('totem:k1').length;
    await t.sleep(LIMITS.recentMs - 40_000);
    expect(p).toMatchObject({ uncertain: true, needsReview: true });
    expect(t.all('totem:k1').slice(before).filter((m) => m.t === 'cobro' || m.t === 'avatar')).toEqual([]);
    await t.cut();
    await t.connect('k1');
    expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ id: other.id, state: 'aprobado' });
    expect(t.last('totem:k1', 'avatar').say.view).toEqual({ kind: 'recibo', paymentId: other.id });
    // Ni cuando por fin se aclara, ni al despedirse: esa factura ya está pagada.
    await t.hub.reviewed(p.id, false, 'ana');
    expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('recibo');
    await t.kiosk({ t: 'toca', id: 'adios' });
    expect(t.last('totem:k1', 'avatar').say.text).toBe('Gracias por venir. ¡Que le vaya muy bien!');
  });

  it('en una llamada, el asesor sí se entera', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    const other = await t.charge('2045', [NOV]);
    await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(true) });
    await t.sleep(LIMITS.recentMs);
    expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: p.id, uncertain: true });
    expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ id: other.id, state: 'aprobado' });
  });

  it('está dejando su teléfono: el teclado se queda, y la duda se dice al terminar', async () => {
    const { t, p } = await cancelled();
    await t.sleep(LIMITS.recentMs - 5000);
    await t.kiosk({ t: 'toca', id: 'que_me_llamen' });
    const said = t.all('totem:k1').filter((m) => m.t === 'avatar').length;
    await t.sleep(5000);
    expect(p.uncertain).toBe(true);
    expect(t.all('totem:k1').filter((m) => m.t === 'avatar')).toHaveLength(said);
    expect(t.last('totem:k1', 'avatar').say.view).toMatchObject({ kind: 'teclado', what: 'telefono' });
    await t.kiosk({ t: 'toca', id: 'telefono', value: '99876543' });
    expect(t.last('totem:k1', 'avatar').say.text).toBe('Anotado. Le van a llamar al 9987-6543. El banco todavía no confirma el cobro anterior, de L 999.99: ese no lo vuelva a pagar. ¿Le ayudo con algo más?');
  });

  it('si se aclara antes de que termine, no se le habla de dudas', async () => {
    const { t, p } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'que_me_llamen' });
    await t.sleep(LIMITS.recentMs);
    expect(p.uncertain).toBe(true);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('teclado');
    await t.kiosk({ t: 'toca', id: 'telefono', value: '99876543' });
    expect(t.last('totem:k1', 'avatar').say.text).toBe('Anotado. Le van a llamar al 9987-6543. ¿Le ayudo con algo más?');
  });

  it('a quien ya se le dijo la duda se le avisa que se aclaró, sin quitarle el teclado', async () => {
    const { t, p } = await cancelled();
    await t.sleep(LIMITS.recentMs);
    expect(t.last('totem:k1', 'avatar').say.text).toMatch(DOUBT);
    await t.kiosk({ t: 'toca', id: 'que_me_llamen' });
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(false) });
    expect(t.last('totem:k1', 'avatar').say).toMatchObject({ text: 'Ya se aclaró el cobro anterior: no se le cobró nada.', view: { kind: 'teclado', what: 'telefono' } });
  });

  it('con otra cuenta a la vista tampoco se la quita: puede pagarla, y la duda se dice después', async () => {
    const { t } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '2045' });
    await t.sleep(LIMITS.recentMs);
    expect(t.last('totem:k1', 'avatar').say.view).toMatchObject({ kind: 'cuenta', account: { code: '2045' } });
    await t.kiosk({ t: 'toca', id: 'si' });
    expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ customerCode: '2045', state: 'esperando_tarjeta' });
    expect(t.last('totem:k1', 'avatar').say.text).not.toMatch(DOUBT);
    await t.kiosk({ t: 'toca', id: 'detener' });
    expect(t.last('totem:k1', 'avatar').say.text).toMatch(/^Está bien, ya apagué el lector.*El banco todavía no confirma el cobro anterior, de L 999\.99/);
  });

  it('con la misma cuenta a la vista sí: ya no se le ofrece pagarla, ni si la vuelve a pedir', async () => {
    const { t } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'pagar' });
    expect(t.last('totem:k1', 'avatar').say.choices[0].label).toBe('Pagar L 999.99');
    await t.sleep(LIMITS.recentMs);
    const unsure = () => {
      const { say } = t.last('totem:k1', 'avatar');
      expect(say.text).toMatch(/todavía no confirma ese cobro\. Por favor no vuelva a pagar/);
      expect(say.view.kind).toBe('ninguna');
      expect(say.choices.map((c: any) => c.id)).not.toContain('si');
    };
    unsure();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    unsure();
    expect(Object.keys(t.hub.state.payments)).toHaveLength(1);
  });

  it('si ya iba por otra cuenta, que el banco rechazó, puede intentarla de nuevo', async () => {
    const { t, p } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '2045' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const other = Object.values(t.hub.state.payments)[1]!;
    await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
    await t.sleep(LIMITS.recentMs);
    expect(p.uncertain).toBe(true);
    const { say } = t.last('totem:k1', 'avatar');
    expect(say.text).toBe('El banco todavía no confirma el cobro anterior, de L 999.99: ese no lo vuelva a pagar.');
    expect(say.choices[0]).toMatchObject({ id: 'si', label: 'Intentar de nuevo' });
    await t.kiosk({ t: 'toca', id: 'si' });
    expect(t.last('totem:k1', 'cobro').payment).toMatchObject({ customerCode: '2045', state: 'esperando_tarjeta' });
  });

  it('el recordatorio no parte una frase en dos', async () => {
    const { t } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '3310' });
    await t.sleep(LIMITS.recentMs);
    await t.kiosk({ t: 'toca', id: 'si' });
    expect(t.last('totem:k1', 'avatar').say.text).toBe('El banco todavía no confirma el cobro anterior, de L 999.99: ese no lo vuelva a pagar. Dígame, ¿con qué le ayudo?');
  });

  it('si el recibo del primero sale con el segundo encendido, también se dice cómo terminó el segundo', async () => {
    const { t, p } = await cancelled();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '2045' });
    await t.kiosk({ t: 'toca', id: 'si' });
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(true) });
    expect(t.last('totem:k1', 'avatar').say.view).toEqual({ kind: 'recibo', paymentId: p.id });
    await t.kiosk({ t: 'toca', id: 'no' });
    expect(t.last('totem:k1', 'avatar').say.text).toMatch(/^Está bien, ya apagué el lector\. No se le cobró nada/);
    await t.kiosk({ t: 'toca', id: 'adios' });
    expect(t.last('totem:k1', 'avatar').say.text).toMatch(/^Gracias por venir/);
  });
});

it('al asesor que contesta o que vuelve de un corte se le dice qué sigue en duda, aunque lo haya encendido Lucía', async () => {
  const t = setup();
  await t.connect('k1');
  await t.kiosk({ t: 'hola' });
  await t.kiosk({ t: 'toca', id: 'pagar' });
  await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
  await t.kiosk({ t: 'toca', id: 'si' });
  const p = Object.values(t.hub.state.payments)[0]!;
  await t.kiosk({ t: 'toca', id: 'detener' });
  await t.call();
  expect(t.last('asesor:a1', 'cobro')).toBeUndefined();
  const other = await t.charge('2045', [NOV]);
  await t.kiosk({ t: 'pago_resultado', paymentId: other.id, outcome: signed(false) });
  await t.sleep(LIMITS.recentMs - 5000);
  await t.hub.disconnect('asesor:a1', 'c-a1');
  await t.sleep(8000);
  expect(p.uncertain).toBe(true);
  const before = t.all('asesor:a1').length;
  await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
  expect(t.all('asesor:a1').slice(before).flatMap((m) => (m.t === 'cobro' ? [[m.payment.id, !!m.payment.uncertain]] : []))).toEqual([[p.id, true]]);
});

it.each([true, false])('si el banco contesta con la consola sin red, al volver se le dice, aunque lo haya encendido Lucía (se cobró: %s)', async (ok) => {
  const t = setup();
  await t.connect('k1');
  await t.kiosk({ t: 'hola' });
  await t.kiosk({ t: 'toca', id: 'pagar' });
  await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
  await t.kiosk({ t: 'toca', id: 'si' });
  const p = Object.values(t.hub.state.payments)[0]!;
  await t.call();
  expect(t.last('asesor:a1', 'cobro').payment).toMatchObject({ id: p.id, state: 'esperando_tarjeta' });
  await t.hub.disconnect('asesor:a1', 'c-a1');
  await t.sleep(3000);
  await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(ok) });
  await t.sleep(3000);
  const before = t.all('asesor:a1').length;
  await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
  expect(t.all('asesor:a1').slice(before).flatMap((m) => (m.t === 'cobro' ? [[m.payment.id, m.payment.state]] : []))).toEqual([[p.id, ok ? 'aprobado' : 'rechazado']]);
});

it('no se ofrece pagar una cuenta en duda aunque después se haya pagado otra', async () => {
  const t = setup();
  await t.connect('k1');
  await t.kiosk({ t: 'hola' });
  const pay = async (code: string) => {
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: code });
    await t.kiosk({ t: 'toca', id: 'si' });
    return Object.values(t.hub.state.payments).at(-1)!;
  };
  await t.kiosk({ t: 'toca', id: 'pagar' });
  await t.kiosk({ t: 'toca', id: 'codigo', value: '4127' });
  await t.kiosk({ t: 'toca', id: 'si' });
  const first = Object.values(t.hub.state.payments).at(-1)!;
  await t.kiosk({ t: 'toca', id: 'detener' });
  await t.sleep(LIMITS.recentMs);
  expect(first.uncertain).toBe(true);
  const second = await pay('1002');
  await t.kiosk({ t: 'pago_resultado', paymentId: second.id, outcome: signed(true) });
  expect(second.state).toBe('aprobado');
  await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
  await t.kiosk({ t: 'toca', id: 'codigo', value: '4127' });
  const { say } = t.last('totem:k1', 'avatar');
  expect(say.text).toMatch(/todavía no confirma ese cobro/);
  expect(say.choices.map((c: any) => c.id)).not.toContain('si');
});

it('si se va el último asesor, a quien está marcando su código no se le quita el teclado', async () => {
  const t = setup();
  await t.connect('k1');
  await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
  await t.op({ t: 'disponible', on: true });
  await t.kiosk({ t: 'hola' });
  await t.kiosk({ t: 'toca', id: 'persona' });
  await t.kiosk({ t: 'toca', id: 'pagar' });
  expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('teclado');
  await t.hub.disconnect('asesor:a1', 'c-a1');
  for (let i = 0; i < 12 && !/ya no hay asesores/.test(t.last('totem:k1', 'avatar').say.text); i++) {
    await t.kiosk({ t: 'presencia', present: true });
    await t.sleep(10_000);
  }
  const { say, waiting } = t.last('totem:k1', 'avatar');
  expect(say.text).toMatch(/ya no hay asesores conectados\. Sigamos aquí\. .*«Ya no esperar»/);
  expect(say.view.kind).toBe('teclado');
  expect(waiting).toBe(true);
});

describe('a la consola se le cae la conexión mientras espera al lector', () => {
  /** El asesor apaga el lector; faltando `left` para el plazo, su consola se cae unos segundos. */
  const gap = async (left: number, meanwhile: (t: ReturnType<typeof setup>, p: Payment) => Promise<unknown>) => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.op({ t: 'cancelar_cobro', paymentId: p.id });
    await t.sleep(LIMITS.recentMs - left);
    await t.hub.disconnect('asesor:a1', 'c-a1');
    await t.sleep(2000);
    await meanwhile(t, p);
    await t.sleep(8000);
    const before = t.all('asesor:a1').length;
    await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
    return { p, again: t.all('asesor:a1').slice(before).flatMap((m) => (m.t === 'cobro' ? [m.payment] : [])) };
  };

  it('si el lector confirmó en ese hueco, se le repite al volver', async () => {
    const { p, again } = await gap(5000, (t, x) => t.kiosk({ t: 'pago_resultado', paymentId: x.id, outcome: signed(false) }));
    expect(p).toMatchObject({ state: 'cancelado', needsReview: false });
    expect(again).toEqual([expect.objectContaining({ id: p.id, needsReview: false })]);
    expect(unconfirmed(again[0] as Payment)).toBe(false);
  });

  it('si en ese hueco una persona contestó en Pendientes, también', async () => {
    const { p, again } = await gap(-LIMITS.recentMs, (t, x) => t.hub.reviewed(x.id, false, 'ana'));
    expect(again).toEqual([expect.objectContaining({ id: p.id, byHand: true })]);
    expect(again[0]).not.toHaveProperty('uncertain');
  });
});

describe('lo que ve quien está enfrente', () => {
  it('el resultado tardío de un cliente no sale en la pantalla del siguiente', async () => {
    const t = setup();
    await t.call();
    const p = await t.charge('2045', [NOV]);
    await t.kiosk({ t: 'pago_avance', paymentId: p.id });
    await t.op({ t: 'colgar' });
    await t.kiosk({ t: 'presencia', present: false });
    await t.sleep(LIMITS.processingMs + 60_000);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(0);
    await t.kiosk({ t: 'hola' });
    const before = t.all('totem:k1').length;
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(true) });
    expect(p.state).toBe('aprobado');
    expect(t.all('totem:k1').slice(before).filter((m) => m.t === 'cobro')).toEqual([]);
  });

  it('al reconectar sin atención abierta se limpia la pantalla', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.cut();
    await t.sleep(LIMITS.graceMs + 1000);
    const before = t.all('totem:k1').length;
    await t.connect('k1');
    expect(t.all('totem:k1').slice(before).map((m) => m.t)).toContain('sesion_fin');
  });

  it('si la llamada terminó durante el corte, se entera al volver', async () => {
    const t = setup();
    await t.call();
    await t.cut();
    await t.op({ t: 'colgar' });
    const before = t.all('totem:k1').length;
    await t.connect('k1');
    const seen = t.all('totem:k1').slice(before).map((m) => m.t);
    expect(seen.indexOf('llamada_fin')).toBeGreaterThan(-1);
    expect(seen.indexOf('avatar')).toBeGreaterThan(seen.indexOf('llamada_fin'));
  });

  it('quien bajó la cara para buscar la tarjeta alcanza a ver su recibo', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'si' });
    const p = Object.values(t.hub.state.payments)[0]!;
    await t.kiosk({ t: 'presencia', present: false });
    await t.sleep(40_000);
    await t.kiosk({ t: 'pago_resultado', paymentId: p.id, outcome: signed(true) });
    await t.sleep(LIMITS.receiptAwayMs - 5000);
    expect(t.last('totem:k1', 'sesion_fin')).toBe(t.all('totem:k1').find((m) => m.t === 'sesion_fin'));
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
    await t.sleep(60_000);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(0);
  });

  it('quien espera en la fila puede sentarse sin perder su lugar', async () => {
    const t = setup();
    await t.connect('k1');
    await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
    await t.op({ t: 'disponible', on: true });
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'persona' });
    await t.kiosk({ t: 'presencia', present: false });
    await t.sleep(120_000);
    expect(t.last('asesor:a1', 'fila').queue).toHaveLength(1);
    // Al salir de la fila el plazo empieza de nuevo, no se le cierra en la cara.
    await t.kiosk({ t: 'cancelar_espera' });
    await t.pass(1000);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
    await t.sleep(20_000);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(0);
  });

  it('quien habla está presente aunque la cámara no lo vea', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'presencia', present: false });
    await t.pass(12_000);
    await t.kiosk({ t: 'dice', text: 'quiero pagar' });
    await t.pass(12_000);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
  });
});

describe('se pierde el asesor o algo del equipo', () => {
  it('sin señal del asesor, el cliente vuelve al frente de la fila', async () => {
    const t = setup();
    await t.call();
    const { callId } = t.last('totem:k1', 'llamada');
    await t.kiosk({ t: 'sin_senal', callId: 'otra' });
    expect(t.last('totem:k1', 'llamada_fin')).toBeUndefined();
    await t.kiosk({ t: 'sin_senal', callId });
    expect(t.last('totem:k1', 'llamada_fin').reason).toBe('se_corto');
    expect(t.last('asesor:a1', 'fila').queue).toHaveLength(1);
  });

  it('los asesores ven qué le falta a cada tótem', async () => {
    const t = setup();
    await t.call();
    await t.kiosk({ t: 'equipo', trouble: ['lector', 'camara', 'nada'] });
    expect(t.last('asesor:a1', 'totems').kiosks[0].trouble).toEqual(['camara', 'lector']);
    await t.kiosk({ t: 'equipo', trouble: [] });
    expect(t.last('asesor:a1', 'totems').kiosks[0].trouble).toBeUndefined();
  });
});

describe('de quién es la cuenta abierta', () => {
  const atAccount = async () => {
    const t = setup();
    await t.connect('k1');
    await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
    await t.op({ t: 'disponible', on: true });
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    return t;
  };
  it('si no era la suya, el asesor no la recibe', async () => {
    const t = await atAccount();
    await t.kiosk({ t: 'toca', id: 'otra_cuenta' });
    await t.kiosk({ t: 'toca', id: 'persona' });
    await t.op({ t: 'atender', sessionId: t.last('asesor:a1', 'fila').queue[0].sessionId });
    expect(t.last('asesor:a1', 'llamada').account).toBeNull();
  });
  it('si sí lo era, llega ya abierta', async () => {
    const t = await atAccount();
    await t.kiosk({ t: 'toca', id: 'persona' });
    await t.op({ t: 'atender', sessionId: t.last('asesor:a1', 'fila').queue[0].sessionId });
    expect(t.last('asesor:a1', 'llamada').account.code).toBe('1002');
  });
  it('al despedirse se suelta, pero la visita queda registrada a su nombre', async () => {
    const t = await atAccount();
    await t.kiosk({ t: 'toca', id: 'no' });
    await t.kiosk({ t: 'toca', id: 'adios' });
    expect(Object.values(t.hub.state.sessions)[0]!.customerCode).toBeNull();
    const store = (t.data as unknown as { store: { sessions: { customerCode: string | null }[] } }).store;
    await t.kiosk({ t: 'presencia', present: false });
    await t.sleep(60_000);
    expect(store.sessions.map((s) => s.customerCode)).toEqual(['1002']);
  });
});

describe('la base falla un momento', () => {
  const flaky = (t: ReturnType<typeof setup>) => {
    const real = t.data.findCustomer.bind(t.data);
    t.data.findCustomer = async () => { t.data.findCustomer = real; throw new Error('D1'); };
  };
  it('al contestar, la llamada sale igual', async () => {
    const t = setup();
    await t.connect('k1');
    await t.hub.connectOperator({ id: 'a1', name: 'Daniel Reyes', title: 'Asesor' }, 'c-a1');
    await t.op({ t: 'disponible', on: true });
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    await t.kiosk({ t: 'toca', id: 'persona' });
    flaky(t);
    await t.op({ t: 'atender', sessionId: t.last('asesor:a1', 'fila').queue[0].sessionId });
    expect(t.last('totem:k1', 'llamada')).toBeDefined();
    expect(t.last('asesor:a1', 'llamada').account).toBeNull();
  });
  it('al buscar la cuenta, vuelve a pedir el código', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    flaky(t);
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('teclado');
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    expect(t.last('totem:k1', 'avatar').say.view.kind).toBe('cuenta');
  });
  it('al encender el lector, lo dice y no deja la conversación trabada', async () => {
    const t = setup();
    await t.connect('k1');
    await t.kiosk({ t: 'hola' });
    await t.kiosk({ t: 'toca', id: 'pagar' });
    await t.kiosk({ t: 'toca', id: 'codigo', value: '1002' });
    flaky(t);
    await t.kiosk({ t: 'toca', id: 'si' });
    expect(Object.keys(t.hub.state.payments)).toHaveLength(0);
    expect(t.last('totem:k1', 'avatar').say.choices.length).toBeGreaterThan(0);
  });
});

/**
 * Miles de secuencias al azar con dos tótems, dos asesores, un banco que a veces cobra
 * sin que nadie se entere, cortes y el hub reiniciándose. Lo que nunca puede pasar:
 * que se vuelva a encender un lector por una factura que el banco quizá ya cobró.
 */
describe('al azar', () => {
  function rng(seed: number) {
    let x = seed * 2654435761 >>> 0 || 1;
    return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32; };
  }
  const CODES = ['1002', '2045', '4127'];

  async function run(seed: number): Promise<void> {
    const r = rng(seed);
    const pick = <X,>(l: X[]): X => l[Math.floor(r() * l.length)]!;
    const data = new MemoryData();
    const box = { now: NOON, n: 0, wake: null as number | null };
    /** Lo que de verdad pasó en cada lector: el mundo real, que el hub no ve. */
    const reader = new Map<string, { kiosk: string; invoices: string[]; card: boolean; result: 'nada' | 'si' | 'no'; told: boolean }>();
    const deps: HubDeps = {
      data, company: DEMO_COMPANY, now: () => box.now, id: () => `s${seed}-${++box.n}`, persist: () => undefined,
      wakeAt: (t) => { box.wake = t; }, ice: async () => [], simulated: false, verifyOutcome: async (_p, o) => o.signature === 'firma',
      send: (to, m) => {
        if (m.t !== 'cobro' || !to.startsWith('totem:')) return;
        const p = m.payment;
        const known = reader.get(p.id);
        if (p.state === 'esperando_tarjeta' && !known) {
          // Aquí se enciende un lector: ¿el banco ya cobró alguna de estas facturas sin que se sepa?
          for (const [id, x] of reader) {
            if (x.result === 'si' && !x.told && x.invoices.some((i) => p.invoiceIds.includes(i))) throw new Error(`semilla ${seed}: se enciende ${p.id} y ${id} ya había cobrado`);
          }
          reader.set(p.id, { kiosk: p.kioskId, invoices: p.invoiceIds, card: false, result: 'nada', told: false });
        }
        // Una orden de apagar que sí llega: si no hay tarjeta, el lector confirma que no cobró.
        if ((p.state === 'cancelado' || p.state === 'vencido') && known && !known.card && known.result === 'nada') known.result = 'no';
      },
    };
    let state: HubState = emptyState();
    let hub = new Hub(deps, state);
    const conn: Record<string, string | null> = { k1: null, k2: null };
    const online = (k: string) => conn[k] !== null && hub.state.kiosks[k]?.connId === conn[k];
    const say = (k: string, m: unknown) => (online(k) ? hub.receive(`totem:${k}`, conn[k]!, m) : Promise.resolve());
    const flush = async (k: string) => {
      for (const [id, x] of reader) {
        if (x.kiosk !== k || !online(k)) continue;
        if (x.card && x.result === 'nada') await say(k, { t: 'pago_avance', paymentId: id });
        if (x.result !== 'nada' && !x.told) {
          await say(k, { t: 'pago_resultado', paymentId: id, outcome: signed(x.result === 'si') });
          x.told = true;
          if (x.result === 'si' && hub.state.payments[id] && hub.state.payments[id]!.state !== 'aprobado') throw new Error(`semilla ${seed}: se perdió la aprobación de ${id}`);
        }
      }
    };
    const join = async (k: string) => {
      conn[k] = `c${++box.n}`;
      await hub.connectKiosk({ id: k, name: k, place: 'x' }, conn[k]!);
      await flush(k);
    };
    for (const a of ['a1', 'a2']) await hub.connectOperator({ id: a, name: a, title: 'Asesor' }, `c-${a}`);
    await join('k1');
    await join('k2');

    for (let i = 0; i < 90; i++) {
      const k = pick(['k1', 'k2']);
      const a = pick(['a1', 'a2']);
      const op = (m: unknown) => hub.receive(`asesor:${a}`, `c-${a}`, m);
      const x = [...reader].filter(([, v]) => v.kiosk === k && v.result === 'nada').at(-1);
      switch (Math.floor(r() * 17)) {
        case 0: await say(k, { t: 'hola' }); break;
        case 1: await say(k, { t: 'toca', id: 'persona' }); break;
        case 2: { await op({ t: 'disponible', on: true }); const w = Object.values(hub.state.sessions).find((s) => s.mode === 'espera'); if (w) await op({ t: 'atender', sessionId: w.id }); break; }
        case 3: case 4: { const c = pick(CODES); await op({ t: 'abrir_cuenta', code: c }); const due = (await data.findCustomer(c))!.invoices.filter((v) => v.status === 'pendiente').map((v) => v.id); if (due.length) await op({ t: 'cobrar', code: c, invoiceIds: r() < 0.5 ? due : [pick(due)] }); break; }
        case 5: await say(k, { t: 'toca', id: 'pagar' }); await say(k, { t: 'toca', id: 'codigo', value: pick(CODES) }); await say(k, { t: 'toca', id: 'si' }); break;
        // La tarjeta entra al lector, con o sin red.
        case 6: case 7: case 8: if (x) { x[1].card = true; await flush(k); } break;
        case 9: case 10: if (x?.[1].card) { x[1].result = r() < 0.7 ? 'si' : 'no'; await flush(k); } break;
        case 11: { const c = conn[k]; if (c) { conn[k] = null; if (r() < 0.5) box.now += Math.floor(r() * 50_000); await hub.disconnect(`totem:${k}`, c); } break; }
        case 12: if (!online(k)) await join(k); break;
        case 13: { const live = Object.values(hub.state.payments).find((p) => p.state === 'esperando_tarjeta'); if (live) { await op({ t: 'cancelar_cobro', paymentId: live.id }); await flush(live.kioskId); } break; }
        case 14: await op({ t: 'colgar' }); await flush(k); break;
        case 15: box.now += Math.floor(r() * 100_000); break;
        case 16: state = JSON.parse(JSON.stringify(hub.state)) as HubState; hub = new Hub(deps, state); break;
      }
      // La alarma: nunca antes de la hora pedida, nunca olvidada.
      for (let n = 0; box.wake !== null && box.wake <= box.now; n++) {
        if (n > 50) throw new Error(`semilla ${seed}: la alarma no para`);
        await hub.tick();
      }
      await flush('k1');
      await flush('k2');
      const live = Object.values(hub.state.payments).filter((p) => p.state === 'esperando_tarjeta' || p.state === 'procesando');
      if (live.length && box.wake === null) throw new Error(`semilla ${seed}: un cobro vivo sin alarma`);
      if (new Set(live.flatMap((p) => p.invoiceIds)).size !== live.flatMap((p) => p.invoiceIds).length) throw new Error(`semilla ${seed}: dos lectores por la misma factura`);
    }
  }

  it('nunca enciende un lector por una factura que el banco quizá ya cobró', async () => {
    for (let seed = 1; seed <= 1500; seed++) await run(seed);
  }, 60_000);
});
