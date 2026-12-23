import { DEMO_COMPANY, Hub, LIMITS, MemoryData, type PeerId } from '@ventanilla/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Frame } from '../lib/local-hub.ts';
import { current, follow, jump, SAMPLES, SCRIPT, start, type Mode, type Track } from './guion.ts';

/** El guion se prueba contra el hub de verdad: si cambia el protocolo, esto falla. */
const NOON = Date.UTC(2026, 11, 22, 18, 20);
const NIGHT = Date.UTC(2026, 11, 23, 2, 15);

let track: Track;
let hub: Hub;
let now = 0;
let paymentId = '';

function setup(mode: Mode) {
  track = start(mode);
  now = mode === 'dia' ? NOON : NIGHT;
  let n = 0;
  hub = new Hub({
    data: new MemoryData(), company: DEMO_COMPANY, now: () => now, id: () => `id-${++n}`,
    send: (to, msg) => {
      if (msg.t === 'cobro') paymentId = msg.payment.id;
      track = follow(track, { f: 'baja', to, connId: 'c', msg: structuredClone(msg) } satisfies Frame);
    },
    persist: () => undefined, wakeAt: () => undefined, ice: async () => [], simulated: true,
  });
}
const T: PeerId = 'totem:gracias';
const A: PeerId = 'asesor:ana';
const kiosk = (msg: unknown) => hub.receive(T, 'k', msg);
const agent = (msg: unknown) => hub.receive(A, 'a', msg);
const at = () => { const i = current(track); return i === null ? 'fin' : SCRIPT[track.mode][i]!.id; };
const session = () => Object.keys(hub.state.sessions)[0]!;

describe('guion de día', () => {
  beforeEach(async () => {
    setup('dia');
    expect(at()).toBe('prende');
    await hub.connectKiosk({ id: 'gracias', name: 'Gracias', place: 'Centro' }, 'k');
    await hub.connectOperator({ id: 'ana', name: 'Ana', title: 'Asesora' }, 'a');
  });

  it('avanza solo durante una visita completa', async () => {
    expect(at()).toBe('disponible');
    await agent({ t: 'disponible', on: true });
    expect(at()).toBe('llega');
    await kiosk({ t: 'presencia', present: true });
    expect(at()).toBe('pide');
    await kiosk({ t: 'toca', id: 'persona' });
    expect(at()).toBe('contesta');
    await agent({ t: 'atender', sessionId: session() });
    expect(at()).toBe('busca');
    await agent({ t: 'abrir_cuenta', code: '1002' });
    expect(at()).toBe('enciende');
    await agent({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
    expect(at()).toBe('paga');
    expect(track.reader).toEqual({ state: 'esperando_tarjeta', amountCents: 89900 });
    await kiosk({ t: 'pago_avance', paymentId });
    expect(track.reader?.state).toBe('procesando');
    await kiosk({ t: 'pago_resultado', paymentId, outcome: { approved: true, authCode: '1', last4: '4242' } });
    expect(at()).toBe('cuelga');
    await agent({ t: 'colgar' });
    expect(at()).toBe('fin');
  });

  it('si el tótem saluda antes, sigue pidiendo que el asesor se ponga disponible', async () => {
    await kiosk({ t: 'hola' });
    expect(at()).toBe('disponible');
    await agent({ t: 'disponible', on: true });
    expect(at()).toBe('pide');
    await agent({ t: 'disponible', on: false });
    expect(at()).toBe('disponible');
  });

  it('una tarjeta rechazada regresa a encender el lector y lo explica', async () => {
    await agent({ t: 'disponible', on: true });
    await kiosk({ t: 'hola' });
    await kiosk({ t: 'toca', id: 'persona' });
    await agent({ t: 'atender', sessionId: session() });
    await agent({ t: 'abrir_cuenta', code: '1002' });
    await agent({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
    await kiosk({ t: 'pago_resultado', paymentId, outcome: { approved: false } });
    expect(at()).toBe('enciende');
    expect(track.notice).toMatch(/rechazada/);
    await agent({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
    expect(track.notice).toBeNull();
    expect(at()).toBe('paga');
  });

  it('si el cliente se va, espera al siguiente sin perder al asesor', async () => {
    await agent({ t: 'disponible', on: true });
    await kiosk({ t: 'hola' });
    await kiosk({ t: 'toca', id: 'persona' });
    await kiosk({ t: 'presencia', present: false });
    now += LIMITS.queueAwayMs;
    await hub.tick();
    expect(at()).toBe('llega');
    expect(track.notice).toMatch(/antes de tiempo/);
  });
});

describe('guion de noche', () => {
  it('Lucía atiende sola de principio a fin', async () => {
    setup('noche');
    expect(at()).toBe('prende');
    await hub.connectKiosk({ id: 'gracias', name: 'Gracias', place: 'Centro' }, 'k');
    expect(at()).toBe('llega');
    await kiosk({ t: 'hola' });
    expect(at()).toBe('pide');
    await kiosk({ t: 'dice', text: 'No tengo internet' });
    expect(at()).toBe('codigo');
    await kiosk({ t: 'toca', id: 'codigo', value: '2045' });
    expect(at()).toBe('enciende');
    await kiosk({ t: 'toca', id: 'si' });
    expect(at()).toBe('paga');
    expect(track.reader?.amountCents).toBe(119800);
    await kiosk({ t: 'pago_resultado', paymentId, outcome: { approved: true } });
    expect(at()).toBe('despide');
    await kiosk({ t: 'toca', id: 'adios' });
    expect(at()).toBe('fin');
  });
});

describe('ayudas de quien presenta', () => {
  it('puede saltar a cualquier paso', () => {
    expect(current(jump(start('dia'), 3))).toBe(3);
    expect(current(jump(start('dia'), SCRIPT.dia.length))).toBeNull();
  });
  it('los códigos de ejemplo salen de los datos de la demo', () => {
    expect(SAMPLES.map((s) => s.code)).toEqual(['1002', '2045', '3310', '4127']);
    expect(SAMPLES.every((s) => s.note !== '')).toBe(true);
  });
});
