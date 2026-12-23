import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { KioskPayment, PaymentOutcome } from '@ventanilla/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BridgePinpad } from './driver.ts';

/** El driver de verdad contra el puente de verdad: que los dos hablen el mismo idioma. */

const ENTRY = resolve(import.meta.dirname, '../../../../tools/pinpad-bridge/puente.mjs');
const ORIGIN = 'http://localhost:5173';
const TOKEN = 'a'.repeat(32);
const SECRET = 'b'.repeat(64);
const dir = mkdtempSync(join(tmpdir(), 'ventanilla-puente-'));
const config = join(dir, 'puente.json');
let port = 0;
let bridge: ChildProcess;
const pins: BridgePinpad[] = [];

const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = (s.address() as AddressInfo).port;
    s.close(() => done(p));
  });
});

const start = () => new Promise<void>((done, fail) => {
  bridge = spawn(process.execPath, [ENTRY, '--config', config], { stdio: ['pipe', 'pipe', 'inherit'] });
  bridge.stdout!.on('data', (d: Buffer) => { if (d.includes('Terminal lista')) done(); });
  bridge.once('exit', () => fail(new Error('El puente no arrancó')));
});
const kill = () => new Promise<void>((done) => {
  bridge.removeAllListeners('exit');
  bridge.once('exit', () => done());
  bridge.kill('SIGKILL');
});
const key = (k: string) => bridge.stdin!.write(`${k}\n`);

const pin = () => {
  const p = new BridgePinpad({ port, token: TOKEN }, { askMs: 100, retryMs: 50 },
    // El navegador pone Origin solo; el WebSocket de Node hay que pedírselo.
    (url, protocol) => new WebSocket(url, { protocols: [protocol], headers: { origin: ORIGIN } } as unknown as string[]));
  pins.push(p);
  return p;
};
const until = async (ok: () => boolean) => {
  for (let i = 0; !ok(); i++) {
    if (i > 500) throw new Error('Se agotó la espera');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const pay = (id: string, amountCents = 89_900): KioskPayment => ({
  id, kioskId: 'k1', customerCode: '1002', invoiceIds: ['F-1'], amountCents, currency: 'HNL', state: 'esperando_tarjeta',
  createdAt: 0, expiresAt: 0, nonce: `n-${id}`, simulated: true,
});
const signed = (p: KioskPayment, o: PaymentOutcome) =>
  createHmac('sha256', SECRET).update([p.id, p.nonce, p.amountCents, o.approved ? '1' : '0', o.authCode ?? '', o.last4 ?? ''].join('|')).digest('hex');

beforeAll(async () => {
  port = await freePort();
  writeFileSync(config, JSON.stringify({ puerto: port, origenes: [ORIGIN], token: TOKEN, secreto: SECRET, terminal: 'simulada', montoMaximo: 2_000_000, datos: 'datos', simulada: { tarjetaMs: 40, bancoMs: 250 } }));
  await start();
});
afterAll(async () => {
  for (const p of pins) p.dispose();
  await kill();
  rmSync(dir, { recursive: true, force: true });
});

it('cobra, avisa la tarjeta y la firma coincide con la que calcula el Worker', async () => {
  const p = pin();
  await until(() => p.status.value === 'listo');
  let card = false;
  const done = p.charge(pay('p1'), { onCard: () => { card = true; } });
  await new Promise((r) => setTimeout(r, 60));
  key('a');
  const o = await done;
  expect(card).toBe(true);
  expect(o).toMatchObject({ approved: true, authCode: expect.stringMatching(/^SIM\d{6}$/), last4: expect.stringMatching(/^\d{4}$/) });
  expect(o.signature).toBe(signed(pay('p1'), o));
  expect(o.signature).not.toBe(signed(pay('p1', 100), o));
  p.settled('p1');
  p.dispose();
});

it('cancela desde la pantalla', async () => {
  const p = pin();
  await until(() => p.status.value === 'listo');
  const done = p.charge(pay('p2'), { onCard: () => undefined });
  await new Promise((r) => setTimeout(r, 60));
  p.cancel();
  await expect(done).rejects.toMatchObject({ code: 'cancelado', safe: true });
  p.dispose();
});

it('se mata el puente con la tarjeta puesta: al volver entrega el aprobado, una sola vez cobrado', async () => {
  const p = pin();
  await until(() => p.status.value === 'listo');
  let card = false;
  const done = p.charge(pay('p3'), { onCard: () => { card = true; } });
  await new Promise((r) => setTimeout(r, 60));
  key('a');
  await until(() => card);
  await kill();
  await until(() => p.status.value === 'desconectado');
  await start();
  const o = await done;
  expect(o.approved).toBe(true);
  expect(o.signature).toBe(signed(pay('p3'), o));

  // Otra pantalla que abre después también lo recibe: nadie lo ha confirmado.
  p.dispose();
  const q = pin();
  await until(() => q.undelivered.value.has('p3'));
  q.settled('p3');
  const book = () => (JSON.parse(readFileSync(join(dir, 'datos/cobros.json'), 'utf8')) as { entries: { id: string; delivered?: boolean }[] }).entries;
  await until(() => book().find((e) => e.id === 'p3')?.delivered === true);
  expect(book().map((e) => e.id)).toEqual(['p1', 'p2', 'p3']);
});
