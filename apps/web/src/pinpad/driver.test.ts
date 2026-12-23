import { signal } from '@preact/signals';
import type { FromKiosk, KioskPayment, ToKiosk } from '@ventanilla/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KioskLink, LinkStatus } from '../lib/link.ts';
import { BridgePinpad, createPinpad, deliverOutcomes, PinpadError, SimulatedPinpad } from './driver.ts';

const pay = (id = 'p1', over: Partial<KioskPayment> = {}): KioskPayment => ({
  id, kioskId: 'k1', customerCode: '1002', invoiceIds: ['F-1'], amountCents: 89_900, currency: 'HNL', state: 'esperando_tarjeta',
  createdAt: 0, expiresAt: 120_000, nonce: `n-${id}`, simulated: true, ...over,
});

/** Guarda cómo termina una promesa sin esperar por ella. */
function watch<T>(p: Promise<T>) {
  const w: { value?: T; error?: PinpadError; open: boolean } = { open: true };
  p.then((v) => { w.value = v; }, (e: PinpadError) => { w.error = e; }).finally(() => { w.open = false; });
  return w;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('pinpad simulado', () => {
  it('lee la tarjeta, avisa, consulta al banco y aprueba con datos creíbles', async () => {
    const pin = new SimulatedPinpad();
    const onCard = vi.fn();
    const w = watch(pin.charge(pay(), { onCard }));
    expect([pin.status.value, pin.phase.value]).toEqual(['ocupado', 'esperando']);
    expect(pin.tap('aprobada')).toBe(true);
    expect(pin.tap('rechazada')).toBe(false);
    await pass(900);
    expect(onCard).not.toHaveBeenCalled();
    await pass(600);
    expect(onCard).toHaveBeenCalledTimes(1);
    expect(pin.phase.value).toBe('banco');
    expect(w.open).toBe(true);
    await pass(2700);
    expect(w.value).toMatchObject({ approved: true, authCode: expect.stringMatching(/^\d{6}$/), last4: expect.stringMatching(/^\d{4}$/), brand: expect.stringMatching(/^(VISA|MASTERCARD)$/) });
    expect([pin.status.value, pin.phase.value]).toEqual(['listo', 'apagado']);
  });

  it('explica por qué se rechazó', async () => {
    const pin = new SimulatedPinpad({ cardMs: 1, bankMs: 1 });
    for (const [card, reason] of [['sin_fondos', 'Fondos insuficientes'], ['rechazada', 'El banco no autorizó la tarjeta']] as const) {
      const w = watch(pin.charge(pay(card), { onCard: () => undefined }));
      pin.tap(card);
      await pass(10);
      expect(w.value).toMatchObject({ approved: false, declineReason: reason });
      expect(w.value).not.toHaveProperty('authCode');
    }
  });

  it('se cancela sin tarjeta; con el banco contestando ya no', async () => {
    const pin = new SimulatedPinpad();
    const onCard = vi.fn();
    const a = watch(pin.charge(pay('a'), { onCard }));
    pin.tap('aprobada');
    pin.cancel();
    await pass(5000);
    expect(a.error).toMatchObject({ code: 'cancelado', safe: true });
    expect(onCard).not.toHaveBeenCalled();

    const b = watch(pin.charge(pay('b'), { onCard }));
    pin.tap('aprobada');
    await pass(1500);
    pin.cancel();
    await pass(3000);
    expect(b.value?.approved).toBe(true);
  });

  it('repetir el mismo cobro es la misma espera; otro distinto se rechaza', async () => {
    const pin = new SimulatedPinpad();
    const first = pin.charge(pay('a'), { onCard: () => undefined });
    expect(pin.charge(pay('a'), { onCard: () => undefined })).toBe(first);
    await expect(pin.charge(pay('b'), { onCard: () => undefined })).rejects.toMatchObject({ code: 'ocupado' });
    pin.dispose();
    await expect(first).rejects.toMatchObject({ code: 'cerrado' });
    expect(pin.tap('aprobada')).toBe(false);
  });

  it('nunca aprueba un cobro de verdad', async () => {
    await expect(new SimulatedPinpad().charge(pay('a', { simulated: false }), { onCard: () => undefined })).rejects.toMatchObject({ code: 'no_permitido' });
  });

  it('el hub decide cuál toca', () => {
    expect(createPinpad(true).kind).toBe('simulado');
    const real = createPinpad(false) as BridgePinpad;
    expect([real.kind, real.status.value, real.problem.value]).toEqual(['puente', 'desconectado', 'sin_configurar']);
    real.dispose();
  });
});

/* ─────────────── puente ─────────────── */

type Sent = { t: string; paymentId?: string; payment?: { id: string }; token?: string };

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Sent[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(readonly url: string, readonly protocol: string) {
    FakeSocket.all.push(this);
  }
  send(s: string) { if (s !== 'ping') this.sent.push(JSON.parse(s) as Sent); }
  close(code = 1000) { this.drop(code); }
  open() { this.readyState = 1; this.onopen?.(); }
  say(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  drop(code = 1006) { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.({ code }); } }
  types() { return this.sent.map((m) => m.t); }
}
const socket = (url: string, protocol: string) => new FakeSocket(url, protocol) as unknown as WebSocket;
const line = () => FakeSocket.all.at(-1)!;
const ready = (over = {}) => ({ t: 'lista', v: 1, ready: true, busy: false, pending: [], ...over });
const OK = { approved: true, authCode: '482913', last4: '4242', signature: 'ab'.repeat(32) };
const real = (id = 'p1', over: Partial<KioskPayment> = {}) => pay(id, { simulated: false, ...over });

async function online(): Promise<BridgePinpad> {
  const pin = new BridgePinpad({ port: 47611, token: 'clave' }, {}, socket);
  await pass(0);
  line().open();
  line().say(ready());
  return pin;
}
/** Se cae y vuelve: el puente contesta con lo que se le pase. */
async function reconnect(over = {}): Promise<FakeSocket> {
  await pass(3000);
  line().open();
  line().say(ready(over));
  return line();
}

describe('pinpad por el puente', () => {
  beforeEach(() => { FakeSocket.all = []; });

  it('se presenta con la clave, ordena el cobro exacto y entrega el resultado firmado', async () => {
    const pin = await online();
    expect([line().url, line().protocol]).toEqual(['ws://127.0.0.1:47611/', 'ventanilla-pinpad.v1']);
    expect(line().sent[0]).toEqual({ t: 'hola', v: 1, token: 'clave' });
    expect([pin.status.value, pin.problem.value]).toEqual(['listo', null]);

    const onCard = vi.fn();
    const w = watch(pin.charge(real(), { onCard }));
    expect(line().sent[1]).toEqual({ t: 'cobrar', payment: { id: 'p1', nonce: 'n-p1', amountCents: 89_900, currency: 'HNL', simulated: false } });
    expect(pin.status.value).toBe('ocupado');
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'esperando' });
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'con_tarjeta' });
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'con_tarjeta' });
    expect(onCard).toHaveBeenCalledTimes(1);
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'final', outcome: { ...OK, extra: 'no pasa' } });
    await pass(0);
    expect(w.value).toEqual(OK);
    expect(pin.status.value).toBe('listo');
  });

  it('si se corta con la tarjeta puesta sigue preguntando, sin límite, hasta saber', async () => {
    const pin = await online();
    const onCard = vi.fn();
    const w = watch(pin.charge(real(), { onCard }));
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'con_tarjeta' });
    line().drop();
    expect(pin.status.value).toBe('desconectado');
    await pass(10 * 60_000);
    expect(w.open).toBe(true);
    pin.cancel();

    const back = await reconnect();
    expect(back.types()).toEqual(['hola', 'consultar']);
    back.say({ t: 'cobro', paymentId: 'p1', phase: 'incierto' });
    await pass(3000);
    expect(back.types().filter((t) => t === 'consultar').length).toBeGreaterThan(1);
    expect(back.types()).not.toContain('cobrar');
    expect(w.open).toBe(true);
    back.say({ t: 'cobro', paymentId: 'p1', phase: 'final', outcome: OK });
    await pass(0);
    expect(w.value).toEqual(OK);
    expect(onCard).toHaveBeenCalledTimes(1);
  });

  it('tras recargar a media lectura solo consulta: el hub ya sabía que había tarjeta', async () => {
    const pin = await online();
    const w = watch(pin.charge(real('p1', { state: 'procesando' }), { onCard: () => undefined }));
    expect(line().types()).toEqual(['hola', 'consultar']);
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'no_existe' });
    await pass(0);
    expect(w.error).toMatchObject({ code: 'desconocido', safe: false });
  });

  it('cancelar con la conexión caída espera la palabra del puente', async () => {
    const pin = await online();
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    line().drop();
    pin.cancel();
    await pass(60_000);
    expect(w.open).toBe(true);
    const back = await reconnect();
    expect(back.types()).toEqual(['hola', 'cancelar']);
    // La tarjeta entró justo antes: gana el banco.
    back.say({ t: 'cobro', paymentId: 'p1', phase: 'con_tarjeta' });
    back.say({ t: 'cobro', paymentId: 'p1', phase: 'final', outcome: OK });
    await pass(0);
    expect(w.value).toEqual(OK);
  });

  it('sin puente avisa en segundos y es seguro que no se cobró', async () => {
    const pin = new BridgePinpad({ port: 47611, token: 'clave' }, {}, socket);
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    await pass(8100);
    expect(w.error).toMatchObject({ code: 'desconectado', safe: true });
    line().drop();
    expect(pin.problem.value).toBe('apagado');
    pin.dispose();
  });

  it('cancelar antes de que la orden salga dice que no hubo lector, no que se canceló', async () => {
    const pin = new BridgePinpad({ port: 47611, token: 'clave' }, {}, socket);
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    await pass(3000);
    expect(pin.unsent('p1')).toBe(true);
    pin.cancel();
    await pass(0);
    expect(w.error).toMatchObject({ code: 'desconectado', safe: true });
    // La página se recargó: la anterior quizá sí encendió el lector.
    const again = watch(pin.charge(real('p2'), { onCard: () => undefined }, true));
    expect(pin.unsent('p2')).toBe(false);
    pin.cancel();
    await pass(10_000);
    expect(again.open).toBe(true);
    pin.dispose();
  });

  it('lo que el puente se niega a empezar se rechaza con su motivo', async () => {
    const pin = await online();
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'rehusado', message: 'Hay un cobro anterior sin confirmar con el banco.' });
    await pass(0);
    expect(w.error).toMatchObject({ code: 'ocupado', safe: true, message: 'Hay un cobro anterior sin confirmar con el banco.' });
    line().say({ t: 'terminal', ready: true, busy: true });
    expect(pin.status.value).toBe('ocupado');
    line().say({ t: 'terminal', ready: false, busy: false });
    expect([pin.status.value, pin.problem.value]).toEqual(['desconectado', 'terminal']);
  });

  it('ignora lo que no entiende', async () => {
    const pin = await online();
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    line().onmessage?.({ data: '{' });
    for (const m of [null, [], { t: 'cobro', paymentId: 'p1', phase: 'final' }, { t: 'cobro', paymentId: 'p1', phase: 'final', outcome: { approved: 'sí' } }, { t: 'cobro', paymentId: 'p1', phase: 'inventada' }]) line().say(m);
    await pass(0);
    expect(w.open).toBe(true);
    pin.dispose();
    await pass(0);
    expect(w.error).toMatchObject({ code: 'cerrado', safe: false });
  });

  it('una ventana nueva se queda con el lector y la vieja no se lo pelea', async () => {
    const pin = await online();
    line().drop(4001);
    await pass(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(pin.problem.value).toBe('otra_pantalla');
  });

  it('detecta un puente colgado', async () => {
    await online();
    await pass(31_000);
    expect(FakeSocket.all.length).toBeGreaterThan(1);
  });
});

describe('permiso de Chrome para hablar con el equipo', () => {
  const permission = { state: 'prompt' as PermissionState, onchange: null as (() => void) | null };
  beforeEach(() => {
    FakeSocket.all = [];
    permission.state = 'prompt';
    vi.stubGlobal('location', { hostname: 'totem.ejemplo.hn' });
    vi.stubGlobal('navigator', { permissions: { query: async ({ name }: { name: string }) => { if (name !== 'loopback-network') throw new TypeError(name); return permission; } } });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('no le muestra el permiso a un cliente: espera al botón de instalación', async () => {
    const pin = new BridgePinpad({ port: 1, token: 'x' }, {}, socket);
    await pass(30_000);
    expect(FakeSocket.all).toHaveLength(0);
    expect(pin.problem.value).toBe('permiso_pendiente');
    pin.requestAccess();
    await pass(0);
    expect(FakeSocket.all).toHaveLength(1);
    pin.dispose();
  });

  it('bloqueado no insiste, y se conecta solo cuando lo permiten', async () => {
    permission.state = 'denied';
    const pin = new BridgePinpad({ port: 1, token: 'x' }, {}, socket);
    await pass(0);
    expect(pin.problem.value).toBe('permiso');
    expect(FakeSocket.all).toHaveLength(0);
    permission.state = 'granted';
    permission.onchange?.();
    await pass(0);
    expect(FakeSocket.all).toHaveLength(1);
    pin.dispose();
  });
});

describe('entrega al hub', () => {
  function fakeLink() {
    const status = signal<LinkStatus>('conectado');
    const subs = new Set<(m: ToKiosk) => void>();
    const sent: FromKiosk[] = [];
    const link: KioskLink = { status, send: (m) => void sent.push(m), on: (fn) => { subs.add(fn); return () => void subs.delete(fn); }, now: () => 0, close: () => undefined };
    return { status, sent, link, emit: (m: ToKiosk) => { for (const f of subs) f(m); } };
  }
  beforeEach(() => { FakeSocket.all = []; });

  it('repite un aprobado hasta que el hub lo confirma, aunque la pantalla se haya recargado', async () => {
    const pin = await online();
    const l = fakeLink();
    l.status.value = 'sin_conexion';
    const off = deliverOutcomes(pin, l.link);
    line().drop();
    const back = await reconnect({ pending: [{ paymentId: 'viejo', outcome: OK }] });
    expect(l.sent).toEqual([]);
    l.status.value = 'conectado';
    expect(l.sent).toEqual([{ t: 'pago_resultado', paymentId: 'viejo', outcome: OK }]);
    l.status.value = 'sin_conexion';
    l.status.value = 'conectado';
    expect(l.sent).toHaveLength(2);
    expect(back.types()).not.toContain('registrado');

    l.emit({ t: 'cobro', payment: real('viejo', { state: 'aprobado' }), description: '' });
    expect(back.sent.at(-1)).toEqual({ t: 'registrado', paymentId: 'viejo' });
    await pass(120_000);
    expect(l.sent).toHaveLength(2);
    off();
    pin.dispose();
  });

  it('si el hub ya lo tenía no contesta: con un minuto de conexión viva basta', async () => {
    const pin = await online();
    const l = fakeLink();
    const off = deliverOutcomes(pin, l.link);
    line().say({ t: 'cobro', paymentId: 'viejo', phase: 'final', outcome: OK });
    expect(l.sent).toHaveLength(1);
    const beat = setInterval(() => line().onmessage?.({ data: 'pong' }), 5000);
    await pass(61_000);
    clearInterval(beat);
    expect(pin.undelivered.value.size).toBe(0);
    expect(line().types()).toContain('registrado');
    off();
    pin.dispose();
  });

  it('una firma que no cuadra no cuenta como entregada, y la corregida se vuelve a mandar', async () => {
    const pin = await online();
    const l = fakeLink();
    const off = deliverOutcomes(pin, l.link);
    line().say({ t: 'cobro', paymentId: 'viejo', phase: 'final', outcome: OK });
    l.emit({ t: 'error', code: 'no_permitido', message: '' });
    const beat = setInterval(() => line().onmessage?.({ data: 'pong' }), 5000);
    await pass(61_000);
    clearInterval(beat);
    expect(line().types()).not.toContain('registrado');
    expect(pin.undelivered.value.size).toBe(1);

    const fixed = { ...OK, signature: 'la nueva' };
    line().drop();
    await reconnect({ pending: [{ paymentId: 'viejo', outcome: fixed }] });
    expect(l.sent.at(-1)).toEqual({ t: 'pago_resultado', paymentId: 'viejo', outcome: fixed });
    off();
    pin.dispose();
  });

  it('la firma corregida sale aunque la vieja siga en camino', async () => {
    const pin = await online();
    const l = fakeLink();
    const off = deliverOutcomes(pin, l.link);
    line().say({ t: 'cobro', paymentId: 'viejo', phase: 'final', outcome: OK });
    // El puente vuelve con el secreto corregido antes de que el hub conteste a la primera.
    const fixed = { ...OK, signature: 'la nueva' };
    line().drop();
    const back = await reconnect({ pending: [{ paymentId: 'viejo', outcome: fixed }] });
    l.emit({ t: 'error', code: 'no_permitido', message: '' });
    expect(l.sent.map((m) => m.t === 'pago_resultado' && m.outcome.signature)).toEqual([OK.signature, 'la nueva']);
    expect(back.types()).not.toContain('registrado');
    l.emit({ t: 'cobro', payment: real('viejo', { state: 'aprobado' }), description: '' });
    expect(back.sent.at(-1)).toEqual({ t: 'registrado', paymentId: 'viejo' });
    off();
    pin.dispose();
  });

  it('un cancelado firmado también se le entrega', async () => {
    const pin = await online();
    const l = fakeLink();
    const off = deliverOutcomes(pin, l.link);
    const w = watch(pin.charge(real(), { onCard: () => undefined }));
    pin.cancel();
    const no = { approved: false, declineReason: 'Se canceló en el lector', signature: 'no' };
    line().say({ t: 'cobro', paymentId: 'p1', phase: 'cancelado', outcome: no });
    await pass(0);
    expect(w.error).toMatchObject({ code: 'cancelado', safe: true });
    expect(l.sent).toEqual([{ t: 'pago_resultado', paymentId: 'p1', outcome: no }]);
    off();
    pin.dispose();
  });
});
