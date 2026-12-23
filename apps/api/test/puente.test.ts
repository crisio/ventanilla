import { createHmac } from 'node:crypto';
import { env } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import type { KioskPayment, Payment, PaymentOutcome } from '@ventanilla/core';
import type { Pending } from '../src/admin.ts';
import type { Login } from '../src/auth.ts';
import { open } from '../src/crypto.ts';
import { signOutcome } from '../src/hub-do.ts';
import { api, audits, hub, installSupervisor, kioskScreen, loadDemo, newKiosk, newOperator, type KioskScreen, type PairedKiosk } from './kit.ts';

/** Con pinpad real: solo valen los resultados que firma el puente de ese tótem. */
env.PAYMENTS_MODE = 'puente';

let boss: Login;
let paired: PairedKiosk;
let k: KioskScreen;
let secret = '';

/** Lo mismo que haría el puente local, escrito con Node y no con nuestro código. */
const sign = (s: string, p: KioskPayment, o: PaymentOutcome): string =>
  createHmac('sha256', s).update([p.id, p.nonce, p.amountCents, o.approved ? '1' : '0', o.authCode ?? '', o.last4 ?? ''].join('|')).digest('hex');
const rotate = async (id: string) => (await api<{ secret: string }>(`/api/totems/${id}/puente`, { method: 'POST', token: boss.token })).data.secret;

beforeAll(async () => {
  await loadDemo();
  boss = await installSupervisor();
  paired = await newKiosk(boss, 'Tótem con pinpad');
  secret = await rotate(paired.kiosk.id);
  k = await kioskScreen(paired.token);
  expect((await k.until('bienvenida')).simulated).toBe(false);
});

/** De noche o de día, la asistente sola: pide la cuenta y enciende el lector. */
async function askToPay(k: KioskScreen, code: string): Promise<KioskPayment> {
  k.send({ t: 'toca', id: 'pagar' });
  await k.until('avatar', (m) => m.say.view.kind === 'teclado');
  k.send({ t: 'toca', id: 'codigo', value: code });
  await k.until('avatar', (m) => m.say.view.kind === 'cuenta');
  k.send({ t: 'toca', id: 'si' });
  return (await k.until('cobro', (m) => m.payment.state === 'esperando_tarjeta')).payment;
}

it('sin firma, con firma ajena o con datos cambiados no se aprueba nada; con la buena sí', async () => {
  const other = await newKiosk(boss, 'Otro tótem');
  const otherSecret = await rotate(other.kiosk.id);
  const p = await askToPay(k, '1002');
  expect(p.simulated).toBe(false);
  const outcome: PaymentOutcome = { approved: true, authCode: '482913', last4: '4242' };
  const good = sign(secret, p, outcome);
  expect(await signOutcome(secret, p, outcome)).toBe(good);

  const wrong: PaymentOutcome[] = [
    outcome,
    { ...outcome, signature: 'f'.repeat(64) },
    { ...outcome, signature: sign(otherSecret, p, outcome) },
    { ...outcome, signature: sign(secret, { ...p, nonce: 'otro' }, outcome) },
    { ...outcome, signature: sign(secret, { ...p, amountCents: 1 }, outcome) },
    { ...outcome, signature: sign(secret, p, { ...outcome, approved: false }) },
    { ...outcome, authCode: '000000', signature: good },
    { approved: false, declineReason: 'mentira' },
  ];
  for (const o of wrong) {
    k.forget();
    k.send({ t: 'pago_resultado', paymentId: p.id, outcome: o });
    expect((await k.until('error')).code).toBe('no_permitido');
  }
  expect(await env.DB.prepare("SELECT status FROM invoices WHERE id = 'F-1002-202612'").first('status')).toBe('pendiente');
  expect((await audits()).filter((a) => a === 'cobro.firma_invalida')).toHaveLength(wrong.length);

  k.send({ t: 'pago_resultado', paymentId: p.id, outcome: { ...outcome, signature: good.toUpperCase() } });
  await k.until('cobro', (m) => m.payment.state === 'aprobado');
  await k.until('avatar', (m) => m.say.text.includes('su internet ya está reactivado'));
  expect(await env.DB.prepare("SELECT status FROM customers WHERE code = '1002'").first('status')).toBe('activo');
});

it('el secreto se guarda cifrado, atado a su tótem, y cambiarlo invalida el anterior', async () => {
  const second = await newKiosk(boss, 'Segundo tótem');
  const old = await rotate(second.kiosk.id);
  const sealed = () => env.DB.prepare('SELECT bridge_secret FROM kiosks WHERE id = ?1').bind(second.kiosk.id).first<string>('bridge_secret');
  expect(await sealed()).toMatch(/^v1\./);
  expect(await sealed()).not.toContain(old);
  expect(await open(env.AUTH_PEPPER!, second.kiosk.id, (await sealed())!)).toBe(old);
  expect(await open(env.AUTH_PEPPER!, paired.kiosk.id, (await sealed())!)).toBeNull();

  const secret = await rotate(second.kiosk.id);
  expect(secret).not.toBe(old);
  const k = await kioskScreen(second.token);
  const p = await askToPay(k, '4127');
  const outcome: PaymentOutcome = { approved: false, declineReason: 'Fondos insuficientes' };
  k.send({ t: 'pago_resultado', paymentId: p.id, outcome: { ...outcome, signature: sign(old, p, outcome) } });
  await k.until('error');
  k.send({ t: 'pago_resultado', paymentId: p.id, outcome: { ...outcome, signature: sign(secret, p, outcome) } });
  expect((await k.until('cobro', (m) => m.payment.state === 'rechazado')).payment.declineReason).toBe('Fondos insuficientes');
});

it('el supervisor ve qué tótem todavía no puede cobrar', async () => {
  const s = await api<{ simulated: boolean; diagnostico: { avisos: string[] } }>('/api/estado', { token: boss.token });
  expect(s.data.simulated).toBe(false);
  await newKiosk(boss, 'Tótem sin puente');
  const again = await api<{ diagnostico: { avisos: string[] } }>('/api/estado', { token: boss.token });
  expect(again.data.diagnostico.avisos.join(' ')).toContain('Tótem sin puente todavía no tiene secreto');
});

it('la firma coincide con los ejemplos publicados en el README', async () => {
  const p = { id: 'pago-1', nonce: 'nonce-1', amountCents: 89_900 };
  const secret = '0'.repeat(64);
  expect(await signOutcome(secret, p, { approved: true, authCode: '482913', last4: '4242', brand: 'VISA' })).toBe('0824d14d015aad3b26c6136db5288dfd5e91333a6dd2e6ae06ad149c8d0f3c61');
  expect(await signOutcome(secret, p, { approved: false, declineReason: 'Fondos insuficientes' })).toBe('c7fc7488f6ef51bc81b6ad982d4716821a5ecf3817b034f840efee6983b8a5ca');
});

it('sin respuesta del banco, la factura queda bloqueada hasta que alguien mire el reporte', async () => {
  await loadDemo();
  const agent = await newOperator(boss, 'cajera');
  /** Tarjeta puesta y tres minutos sin respuesta, sin esperar los tres minutos. */
  const doubt = async (code: string): Promise<{ id: string; k: KioskScreen; t: PairedKiosk }> => {
    const t = await newKiosk(boss, `Tótem de ${code}`);
    const k = await kioskScreen(t.token);
    const { id } = await askToPay(k, code);
    k.send({ t: 'pago_avance', paymentId: id });
    await k.until('cobro', (m) => m.payment.state === 'procesando');
    await runInDurableObject(hub(), (_i, s) => {
      const row = s.storage.sql.exec<{ value: string }>("SELECT value FROM state WHERE key = 'payments'").one();
      const all = JSON.parse(row.value) as Record<string, Payment>;
      all[id]!.expiresAt = Date.now() - 1;
      s.storage.sql.exec("UPDATE state SET value = ? WHERE key = 'payments'", JSON.stringify(all));
    });
    await evictDurableObject(hub());
    await runDurableObjectAlarm(hub());
    expect((await k.until('cobro', (m) => m.payment.state === 'vencido')).payment.uncertain).toBe(true);
    await k.until('avatar', (m) => m.say.text.includes('no vuelva a pagar'));
    return { id, k, t };
  };
  const row = (id: string) => env.DB.prepare('SELECT state, needs_review FROM payments WHERE id = ?1').bind(id).first();
  const resolve = (id: string, charged: boolean, token: string) => api(`/api/pendientes/cobros/${id}/resolver`, { token, body: { charged } });

  const a = await doubt('1002');
  expect(await row(a.id)).toEqual({ state: 'vencido', needs_review: 1 });
  // Dar por pagada una factura no lo decide cualquiera.
  expect((await resolve(a.id, true, agent.token)).status).toBe(403);
  expect(await row(a.id)).toEqual({ state: 'vencido', needs_review: 1 });
  expect((await resolve(a.id, true, boss.token)).status).toBe(200);
  expect(await row(a.id)).toEqual({ state: 'aprobado', needs_review: 0 });
  expect(await env.DB.prepare("SELECT status FROM customers WHERE code = '1002'").first('status')).toBe('activo');
  expect((await resolve(a.id, true, boss.token)).status).toBe(409);

  const b = await doubt('4127');
  const bridge = await runInDurableObject(hub(), (_i, s) => JSON.parse(s.storage.sql.exec<{ value: string }>("SELECT value FROM state WHERE key = 'payments'").one().value) as Record<string, Payment>);
  await evictDurableObject(hub());
  const no: PaymentOutcome = { approved: false, declineReason: 'Fondos insuficientes' };
  const s2 = await env.DB.prepare('SELECT bridge_secret FROM kiosks WHERE id = ?1').bind(b.t.kiosk.id).first<string>('bridge_secret');
  expect(s2).toBeNull(); // Sin secreto nadie puede firmar: la asistente no lo cree.
  b.k.send({ t: 'pago_resultado', paymentId: b.id, outcome: { ...no, signature: sign('x', bridge[b.id] as unknown as KioskPayment, no) } });
  expect((await b.k.until('error')).code).toBe('no_permitido');
  expect((await resolve(b.id, false, agent.token)).status).toBe(200);
  expect(await row(b.id)).toEqual({ state: 'vencido', needs_review: 0 });
  // Ya aclarado, se puede cobrar otra vez.
  b.k.forget();
  b.k.send({ t: 'toca', id: 'pagar' });
  await b.k.until('avatar', (m) => m.say.view.kind === 'cuenta');
  b.k.send({ t: 'toca', id: 'si' });
  expect((await b.k.until('cobro', (m) => m.payment.state === 'esperando_tarjeta')).payment.id).not.toBe(b.id);
});

it('si el lector no confirma que se apagó, a los dos minutos sale en Pendientes', async () => {
  await loadDemo();
  const t = await newKiosk(boss, 'Tótem sordo');
  const k = await kioskScreen(t.token);
  const { id } = await askToPay(k, '1002');
  k.send({ t: 'pago_cancelar', paymentId: id });
  await k.until('cobro', (m) => m.payment.state === 'cancelado');
  const pending = async () => (await api<Pending>('/api/pendientes', { token: boss.token })).data.cobros;
  expect(await pending()).toEqual([]);
  await runInDurableObject(hub(), (_i, s) => {
    const row = s.storage.sql.exec<{ value: string }>("SELECT value FROM state WHERE key = 'payments'").one();
    const all = JSON.parse(row.value) as Record<string, Payment>;
    all[id]!.decidedAt! -= 2 * 60_000;
    s.storage.sql.exec("UPDATE state SET value = ? WHERE key = 'payments'", JSON.stringify(all));
  });
  await evictDurableObject(hub());
  await runDurableObjectAlarm(hub());
  expect((await k.until('aclarar')).payments).toEqual([expect.objectContaining({ id })]);
  await k.until('avatar', (m) => m.say.text.includes('no vuelva a pagar'));
  expect(await pending()).toEqual([expect.objectContaining({ id, customerCode: '1002', state: 'cancelado' })]);
  expect((await api(`/api/pendientes/cobros/${id}/resolver`, { token: boss.token, body: { charged: false } })).status).toBe(200);
  expect(await pending()).toEqual([]);
});

it('un tótem robado se puede quitar a medio cobro, y lo que el banco pudo cobrar queda en Pendientes', async () => {
  await loadDemo();
  const t = await newKiosk(boss, 'Tótem robado');
  const k = await kioskScreen(t.token);
  const { id } = await askToPay(k, '1002');
  k.send({ t: 'pago_avance', paymentId: id });
  await k.until('cobro', (m) => m.payment.state === 'procesando');
  const remove = (q: string) => api(`/api/totems/${t.kiosk.id}${q}`, { method: 'DELETE', token: boss.token });
  for (const q of ['', '?forzar=0', '?forzar']) expect((await remove(q)).error?.code).toBe('cobro_en_curso');
  expect((await remove('?forzar=1')).status).toBe(200);
  expect((await k.untilClosed()).code).toBe(4003);
  expect((await api('/api/ticket', { method: 'POST', token: t.token })).status).toBe(401);
  const { data } = await api<Pending>('/api/pendientes', { token: boss.token });
  expect(data.cobros).toEqual([expect.objectContaining({ id, customerCode: '1002', state: 'cancelado' })]);
  expect(await env.DB.prepare("SELECT detail FROM audit WHERE action = 'totem.baja' AND subject = ?1").bind(t.kiosk.id).first('detail')).toBe('con un cobro abierto');
  expect((await api(`/api/pendientes/cobros/${id}/resolver`, { token: boss.token, body: { charged: false } })).status).toBe(200);
});

it('un rechazo tardío corrige un cobro vencido en la base', async () => {
  const { D1DataPort } = await import('../src/data-d1.ts');
  const db = new D1DataPort(env.DB);
  const p: Payment = { id: 'tarde', sessionId: 's', kioskId: 'k', customerCode: '1002', invoiceIds: [], amountCents: 100, currency: 'HNL', state: 'esperando_tarjeta', requestedBy: 'avatar', createdAt: 1, expiresAt: 2, nonce: 'n', simulated: false };
  await db.createPayment(p);
  await db.updatePayment({ ...p, state: 'procesando' });
  await db.updatePayment({ ...p, state: 'vencido', decidedAt: 3, uncertain: true, needsReview: true });
  await db.updatePayment({ ...p, state: 'rechazado', decidedAt: 4, needsReview: false });
  expect(await env.DB.prepare("SELECT state, needs_review FROM payments WHERE id = 'tarde'").first()).toEqual({ state: 'rechazado', needs_review: 0 });
});
