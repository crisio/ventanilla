import { describe, expect, it } from 'vitest';
import { DEMO_COMPANY, emptyState, Hub, LIMITS, MemoryData, parseFromKiosk, type HubDeps, type KioskInfo, type ToKiosk, type ToOperator } from '../src/index.ts';

/** El teléfono de un cliente con la app: ya comprobó de quién es, y por eso no hay código que dictar. */
const PHONE: KioskInfo = { id: 'app-1', name: 'App', place: 'la app', app: { code: '1002', name: 'Ramón M.' } };
const KIOSK: KioskInfo = { id: 'k1', name: 'Tótem 1', place: 'Gracias' };
const A = { id: 'a1', name: 'Daniel Reyes', title: 'Asesor' };
/** martes 22 dic 2026, 12:30 en Tegucigalpa */
const NOON = Date.UTC(2026, 11, 22, 18, 30);

function setup(over: Partial<HubDeps> = {}) {
  const box = { now: NOON, n: 0, out: new Map<string, (ToKiosk | ToOperator)[]>() };
  const data = new MemoryData();
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => box.now, id: () => `id${++box.n}`,
    send: (to, m) => box.out.set(to, [...(box.out.get(to) ?? []), structuredClone(m)]),
    persist: () => undefined, wakeAt: () => undefined, ice: async () => [], simulated: true, ...over,
  }, emptyState());
  const last = <T extends (ToKiosk | ToOperator)['t']>(to: string, t: T) => (box.out.get(to) ?? []).filter((m) => m.t === t).at(-1);
  const phone = {
    on: (k = PHONE) => hub.connectKiosk(k, `c-${k.id}`),
    off: () => hub.disconnect('totem:app-1', 'c-app-1'),
    send: (m: unknown) => hub.receive('totem:app-1', 'c-app-1', m),
    say: () => (last('totem:app-1', 'avatar') as Extract<ToKiosk, { t: 'avatar' }>).say,
    pay: () => (last('totem:app-1', 'cobro') as Extract<ToKiosk, { t: 'cobro' }> | undefined)?.payment,
    error: () => last('totem:app-1', 'error') as Extract<ToKiosk, { t: 'error' }> | undefined,
  };
  const op = (m: unknown) => hub.receive('asesor:a1', 'c-a1', m);
  const queue = () => (last('asesor:a1', 'fila') as Extract<ToOperator, { t: 'fila' }>).queue;
  const pass = async (ms: number) => { box.now += ms; await hub.tick(); };
  return { box, data, hub, last, phone, op, queue, pass };
}

describe('pagar desde la app, sin Lucía', () => {
  it('un toque abre el cobro de todo lo que debe, y el banco lo aprueba', async () => {
    const t = setup();
    await t.phone.on({ ...PHONE, app: { code: '2045', name: 'Marta O.' } });
    await t.phone.send({ t: 'pagar' });
    expect(t.phone.pay()).toMatchObject({ customerCode: '2045', amountCents: 159998, state: 'esperando_tarjeta', simulated: true });
    expect(t.last('totem:app-1', 'avatar')).toBeUndefined(); // Lucía no se mete.
    const { id } = t.phone.pay()!;
    await t.phone.send({ t: 'pago_avance', paymentId: id });
    await t.phone.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: '482913', last4: '4242', brand: 'Apple Pay' } });
    expect(t.phone.pay()).toMatchObject({ state: 'aprobado', brand: 'Apple Pay', serviceActive: true });
    expect((await t.data.findCustomer('2045'))!.status).toBe('activo');
    await t.phone.send({ t: 'pagar' });
    expect(t.phone.error()).toMatchObject({ code: 'nada_pendiente' });
    await t.phone.send({ t: 'salir' });
    expect(t.data.store.sessions).toMatchObject([{ kioskId: 'app-1', customerCode: '2045', paidCents: 159998, talkedToPerson: false }]);
  });

  it('la misma factura no se paga a la vez en la app y en un tótem', async () => {
    const t = setup();
    await t.hub.connectKiosk(KIOSK, 'c-k1');
    await t.hub.receive('totem:k1', 'c-k1', { t: 'hola' });
    for (const text of ['quiero pagar', 'uno cero cero dos', 'sí']) await t.hub.receive('totem:k1', 'c-k1', { t: 'dice', text });
    expect(t.last('totem:k1', 'cobro')).toBeDefined();
    await t.phone.on();
    await t.phone.send({ t: 'pagar' });
    expect(t.phone.error()).toMatchObject({ code: 'cobro_en_otro_totem' });
    expect(t.phone.pay()).toBeUndefined();
  });

  it('un tótem de oficina no puede usar los atajos de la app', async () => {
    const t = setup();
    await t.hub.connectKiosk(KIOSK, 'c-k1');
    await t.hub.receive('totem:k1', 'c-k1', { t: 'pagar' });
    expect(t.data.store.payments).toHaveLength(0);
    await t.hub.receive('totem:k1', 'c-k1', { t: 'hola' });
    await t.hub.receive('totem:k1', 'c-k1', { t: 'salir' });
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
    // Y lo que mande de más, como otra cuenta o un monto, no pasa de la puerta.
    expect(parseFromKiosk({ t: 'pagar', code: '4127', amountCents: 1 })).toEqual({ t: 'pagar' });
  });

  it('donde se cobra de verdad, un teléfono no puede cobrar ni decir que ya pagó', async () => {
    const t = setup({ simulated: false, verifyOutcome: async () => false });
    await t.phone.on();
    await t.phone.send({ t: 'pagar' });
    expect(t.phone.error()).toMatchObject({ code: 'sin_pago_en_app' });
    await t.phone.send({ t: 'hola' });
    await t.phone.send({ t: 'toca', id: 'pagar' });
    await t.phone.send({ t: 'toca', id: 'si' });
    expect(t.phone.say().text).toContain('No pude abrir el pago. No se le cobró nada.');
    expect(t.data.store.payments).toHaveLength(0);
  });
});

describe('Lucía en la app', () => {
  it('le saluda por su nombre y ya tiene su cuenta: nunca pide un código', async () => {
    const t = setup();
    await t.phone.on();
    await t.phone.send({ t: 'hola' });
    expect(t.phone.say()).toMatchObject({ text: expect.stringMatching(/^Buenas tardes, Ramón\. Soy Lucía, la asistente virtual/) as string, personal: true });
    await t.phone.send({ t: 'toca', id: 'pagar' });
    expect(t.phone.say().view).toMatchObject({ kind: 'cuenta', account: { code: '1002' } });
    await t.phone.send({ t: 'toca', id: 'si' });
    expect(t.phone.pay()).toMatchObject({ customerCode: '1002', amountCents: 99999 });
    expect(t.phone.say().text).not.toMatch(/lector|tarjeta en/);
    await t.phone.send({ t: 'pago_resultado', paymentId: t.phone.pay()!.id, outcome: { approved: true, authCode: '1' } });
    expect(t.phone.say().text).toContain('su internet ya está reactivado');
    expect(t.phone.say().choices.map((c) => c.id)).not.toContain('otra_cuenta');
  });

  it('de otra cuenta no dice nada, aunque le dicten el código', async () => {
    const t = setup();
    await t.phone.on();
    await t.phone.send({ t: 'hola' });
    for (const m of [{ t: 'dice', text: 'cuánto debe el cuatro uno dos siete' }, { t: 'dice', text: 'quiero pagar otra cuenta' }, { t: 'toca', id: 'codigo', value: '4127' }, { t: 'toca', id: 'otra_cuenta' }]) {
      await t.phone.send(m);
      expect(t.phone.say().text).not.toMatch(/Reina/);
      expect(t.phone.say().view.kind).not.toBe('teclado');
    }
    expect(t.phone.say().text).toContain('solo puedo ver su cuenta');
    expect(Object.values(t.hub.state.sessions)[0]!.customerCode).toBe('1002');
  });

  it('«ahora no» y despedirse no sueltan su cuenta: es su teléfono', async () => {
    const t = setup();
    await t.phone.on();
    await t.phone.send({ t: 'hola' });
    await t.phone.send({ t: 'toca', id: 'pagar' });
    await t.phone.send({ t: 'toca', id: 'no' });
    await t.phone.send({ t: 'toca', id: 'pagar' });
    expect(t.phone.say().view).toMatchObject({ kind: 'cuenta', account: { code: '1002' } });
  });

  it('si la base falla no pide un código: lo dice', async () => {
    const t = setup();
    t.data.findCustomer = async () => { throw new Error('D1'); };
    await t.phone.on();
    await t.phone.send({ t: 'hola' }).catch(() => undefined);
    await t.phone.send({ t: 'toca', id: 'pagar' });
    expect(t.phone.say().text).toContain('no pude abrir su cuenta');
    expect(t.phone.say().view.kind).toBe('ninguna');
  });
});

describe('un asesor atiende un teléfono', () => {
  async function toCall(t: ReturnType<typeof setup>) {
    await t.hub.connectOperator(A, 'c-a1');
    await t.op({ t: 'disponible', on: true });
    await t.phone.on();
    await t.phone.send({ t: 'hola' });
    await t.phone.send({ t: 'toca', id: 'persona' });
    const [first] = t.queue();
    await t.op({ t: 'atender', sessionId: first!.sessionId });
    return first!;
  }

  it('llega a la misma fila, con su nombre y su cuenta ya abierta, y no sale en la lista de tótems', async () => {
    const t = setup();
    const brief = await toCall(t);
    expect(brief).toMatchObject({ customerCode: '1002', kiosk: { app: { code: '1002', name: 'Ramón M.' } } });
    expect(t.last('asesor:a1', 'llamada')).toMatchObject({ account: { code: '1002', name: 'Ramón Antonio Mejía Rivera' } });
    expect(t.last('asesor:a1', 'totems')).toMatchObject({ kiosks: [] });
    await t.op({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
    expect(t.phone.pay()).toMatchObject({ state: 'esperando_tarjeta' });
  });

  it('aunque el asesor haya abierto otra cuenta, al colgar Lucía sigue con la suya', async () => {
    const t = setup();
    await toCall(t);
    await t.op({ t: 'abrir_cuenta', code: '4127' });
    await t.op({ t: 'colgar' });
    await t.phone.send({ t: 'toca', id: 'pagar' });
    expect(t.phone.say().view).toMatchObject({ kind: 'cuenta', account: { code: '1002' } });
  });

  it('si cierra la app, el asesor lo sabe en el acto y no queda nada de ese teléfono', async () => {
    const t = setup();
    await toCall(t);
    await t.phone.send({ t: 'salir' });
    expect(t.last('asesor:a1', 'llamada_fin')).toMatchObject({ reason: 'colgo_cliente' });
    await t.phone.off();
    expect(t.hub.state.kiosks).toEqual({});
    expect(t.hub.state.sessions).toEqual({});
  });

  it('en la fila aguanta un corte corto; uno largo lo saca y lo olvida', async () => {
    const t = setup();
    await t.hub.connectOperator(A, 'c-a1');
    await t.phone.on();
    await t.phone.send({ t: 'hola' });
    await t.phone.send({ t: 'toca', id: 'que_me_llamen' });
    await t.phone.off();
    await t.pass(LIMITS.graceMs + 1);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
    await t.phone.on();
    await t.pass(LIMITS.phoneGraceMs);
    expect(Object.keys(t.hub.state.sessions)).toHaveLength(1);
    await t.phone.off();
    await t.pass(LIMITS.phoneGraceMs + 1);
    expect(t.hub.state.kiosks).toEqual({});
  });
});
