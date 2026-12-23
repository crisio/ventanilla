import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { sign } from '../src/firma.ts';
import { Ledger, ledgerPath } from '../src/libro.ts';
import { BankTerminal } from '../src/terminales/banco.ts';
import { pay, Rig, SECRET } from './ayuda.ts';

let rig: Rig;
beforeEach(async () => { rig = await new Rig().up(); });
afterEach(() => rig.down());

const outcomeOf = (m: unknown) => (m as { outcome: Record<string, unknown> }).outcome;

describe('la firma', () => {
  it('es el HMAC acordado con el Worker', () => {
    const p = { id: 'p1', nonce: 'n1', amountCents: 89_900 };
    const expected = (s: string) => createHmac('sha256', SECRET).update(s).digest('hex');
    assert.equal(sign(SECRET, p, { approved: true, authCode: '482913', last4: '4242' }), expected('p1|n1|89900|1|482913|4242'));
    assert.equal(sign(SECRET, p, { approved: false }), expected('p1|n1|89900|0||'));
  });
});

describe('un cobro', () => {
  it('avisa la tarjeta, firma el aprobado y lo escribe en disco antes de avisar', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    assert.deepEqual(rig.terminal.sales, [{ id: 'p1', amountCents: 89_900, currency: 'HNL' }]);
    rig.terminal.card();
    await c.toPhase('p1', 'con_tarjeta');
    rig.terminal.finish({ state: 'aprobado', authCode: '482913', last4: '4242', brand: 'VISA' });
    await c.toPhase('p1', 'final');
    const o = outcomeOf(c.last('cobro'));
    assert.deepEqual(o, { approved: true, authCode: '482913', last4: '4242', brand: 'VISA', signature: sign(SECRET, pay('p1'), { approved: true, authCode: '482913', last4: '4242' }) });
    assert.equal(new Ledger(ledgerPath(rig.dir)).get('p1')?.outcome?.authCode, '482913');
  });

  it('repetir la orden no cobra dos veces', async () => {
    const c = await rig.client().hello();
    for (let i = 0; i < 3; i++) c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.finish({ state: 'aprobado', authCode: '111111' });
    await c.toPhase('p1', 'final');
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.until('respuesta repetida', () => c.got.filter((m) => m.phase === 'final').length === 2);
    assert.equal(rig.terminal.sales.length, 1);
  });

  it('el mismo cobro con otro monto se rechaza', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    c.send({ t: 'cobrar', payment: pay('p1', { amountCents: 100 }) });
    await c.toPhase('p1', 'rehusado');
  });

  it('uno a la vez', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    c.send({ t: 'cobrar', payment: pay('p2') });
    await c.toPhase('p2', 'rehusado');
    assert.match(String(c.last('cobro')!.message), /Ya hay un cobro/);
    assert.equal(rig.terminal.sales.length, 1);
  });

  it('se cancela sin tarjeta, y con tarjeta ya no', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    c.send({ t: 'cancelar', paymentId: 'p1' });
    await c.toPhase('p1', 'cancelado');

    c.send({ t: 'cobrar', payment: pay('p2') });
    await c.toPhase('p2', 'esperando');
    rig.terminal.card();
    await c.toPhase('p2', 'con_tarjeta');
    c.send({ t: 'cancelar', paymentId: 'p2' });
    c.send('ping');
    await c.until('pong', () => c.last('pong') !== undefined);
    assert.equal(c.phase('p2'), 'con_tarjeta');
  });

  it('una cancelación que se adelanta a la orden la deja sin efecto', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cancelar', paymentId: 'p1' });
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.until('dos respuestas', () => c.got.filter((m) => m.phase === 'cancelado').length === 2);
    assert.equal(rig.terminal.sales.length, 0);
  });

  /** El hub pregunta por un cobro que este equipo no conoce. */
  const ask = async (c: Awaited<ReturnType<ReturnType<Rig['client']>['hello']>>, id: string, createdAt: number) => {
    const { nonce, amountCents } = pay(id);
    c.send({ t: 'cancelar', paymentId: id, nonce, amountCents, createdAt });
    await c.toPhase(id, 'cancelado');
    return outcomeOf(c.last('cobro')) as Record<string, unknown> | undefined;
  };

  it('firma que un cobro nunca encendió el lector solo si el cuaderno ya se usaba', async () => {
    const c = await rig.client().hello();
    const before = Date.now() - 60_000;
    // Cuaderno nuevo: otro equipo pudo haberlo cobrado. Preguntar por varios no lo vuelve confiable,
    // ni siquiera si el reloj de este equipo está atrasado y todo parece venir de después.
    assert.equal(await ask(c, 'p1', before), undefined);
    assert.equal(await ask(c, 'p2', Date.now() + 60_000), undefined);

    c.send({ t: 'cobrar', payment: pay('p3') });
    await c.toPhase('p3', 'esperando');
    rig.terminal.finish({ state: 'rechazado', reason: 'fondos' });
    await c.toPhase('p3', 'final');
    assert.equal(await ask(c, 'p4', before), undefined);
    assert.deepEqual(await ask(c, 'p5', Date.now() + 1000), {
      approved: false, declineReason: outcomeOf(c.last('cobro')).declineReason, signature: sign(SECRET, pay('p5'), { approved: false }),
    });
    assert.equal(rig.terminal.sales.length, 1);
  });

  it('se apaga sola si nadie pone tarjeta', async () => {
    await rig.down();
    rig = await new Rig().up({ cardWaitMs: 30 });
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'cancelado');
  });

  it('rechaza montos absurdos, monedas ajenas y cobros incompletos sin tocar la terminal', async () => {
    const c = await rig.client().hello();
    const wrong = { p1: { amountCents: 2_000_001 }, p2: { currency: 'USD' }, p3: { amountCents: 10.5 }, p4: { amountCents: -1 }, p5: { nonce: '' } };
    for (const [id, over] of Object.entries(wrong)) {
      c.send({ t: 'cobrar', payment: pay(id, over) });
      await c.toPhase(id, 'rehusado');
    }
    assert.equal(rig.terminal.sales.length, 0);
  });

  it('un número de tarjeta que se cuele de la terminal no sale del puente', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.finish({ state: 'rechazado', reason: `Tarjeta 4111 1111 1111 1111 vencida ${'x'.repeat(200)}`, last4: '4111111111111111', brand: 'VISA' });
    await c.toPhase('p1', 'final');
    const o = outcomeOf(c.last('cobro'));
    assert.equal(o.last4, '1111');
    assert.ok(String(o.declineReason).length <= 120);
    assert.doesNotMatch(JSON.stringify(c.got) + readFileSync(ledgerPath(rig.dir), 'utf8'), /4111/);
  });
});

describe('cuando algo se corta', () => {
  it('si cambia el secreto con un aprobado sin entregar, se firma con el nuevo', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.finish({ state: 'aprobado', authCode: '482913', last4: '4242' });
    await c.toPhase('p1', 'final');
    await rig.crash();
    const fresh = 'a'.repeat(64);
    await rig.up({ secret: fresh });
    const again = await rig.client().hello();
    const [p] = again.last('lista')!.pending as { outcome: { signature: string } }[];
    assert.equal(p!.outcome.signature, sign(fresh, pay('p1'), { approved: true, authCode: '482913', last4: '4242' }));
  });

  it('un aprobado sobrevive a un reinicio y se ofrece hasta que el hub lo registre', async () => {
    const a = await rig.client().hello();
    a.send({ t: 'cobrar', payment: pay('p1') });
    await a.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.finish({ state: 'aprobado', authCode: '482913', last4: '4242' });
    await a.toPhase('p1', 'final');
    await rig.crash();
    await rig.up();

    const b = await rig.client().hello();
    const pending = b.last('lista')!.pending as { paymentId: string; outcome: { authCode: string } }[];
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.outcome.authCode, '482913');
    b.send({ t: 'registrado', paymentId: 'p1' });
    b.send('ping');
    await b.until('pong', () => b.last('pong') !== undefined);

    const c = await rig.client().hello();
    assert.deepEqual(c.last('lista')!.pending, []);
  });

  it('si se apaga con la tarjeta puesta, pregunta hasta saber y mientras tanto no cobra nada más', async () => {
    const a = await rig.client().hello();
    a.send({ t: 'cobrar', payment: pay('p1') });
    await a.toPhase('p1', 'esperando');
    rig.terminal.card();
    await a.toPhase('p1', 'con_tarjeta');
    await rig.crash();
    await rig.up({ recoverMs: 40 });

    const b = await rig.client().hello();
    assert.equal(b.last('lista')!.busy, true);
    b.send({ t: 'cobrar', payment: pay('p1') });
    await b.toPhase('p1', 'incierto');
    assert.equal(rig.terminal.sales.length, 0);
    b.send({ t: 'cobrar', payment: pay('p2') });
    await b.toPhase('p2', 'rehusado');
    assert.match(String(b.last('cobro')!.message), /sin confirmar/);

    rig.terminal.next = [{ state: 'incierto' }, { state: 'aprobado', authCode: '777777', last4: '0007' }];
    await b.toPhase('p1', 'final');
    assert.equal(outcomeOf(b.last('cobro')).authCode, '777777');
    b.send({ t: 'cobrar', payment: pay('p3') });
    await b.toPhase('p3', 'esperando');
  });

  it('al apagarlo con orden y sin tarjeta, el cobro queda cancelado', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    await rig.bridge.stop();
    assert.equal(new Ledger(ledgerPath(rig.dir)).get('p1')?.phase, 'cancelado');
  });

  it('una falla de la terminal es incierta, no un rechazo', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.break(new Error('puerto cerrado'));
    await c.toPhase('p1', 'incierto');
    rig.terminal.next = [{ state: 'cancelado' }];
    // Ya hubo tarjeta: hace falta un "no" firmado para que el hub suelte la factura.
    await c.toPhase('p1', 'final');
    assert.deepEqual(outcomeOf(c.last('cobro')), { approved: false, declineReason: 'Se canceló en el lector', signature: sign(SECRET, pay('p1'), { approved: false }) });
  });

  it('un cancelado sin tarjeta también se firma y se ofrece hasta que el hub lo reciba', async () => {
    const a = await rig.client().hello();
    a.send({ t: 'cobrar', payment: pay('p1') });
    await a.toPhase('p1', 'esperando');
    a.send({ t: 'cancelar', paymentId: 'p1' });
    await a.toPhase('p1', 'cancelado');
    const signature = sign(SECRET, pay('p1'), { approved: false });
    assert.equal(outcomeOf(a.last('cobro')).signature, signature);

    const b = await rig.client().hello();
    const pending = b.last('lista')!.pending as { paymentId: string; outcome: { signature: string } }[];
    assert.deepEqual(pending.map((p) => [p.paymentId, p.outcome.signature]), [['p1', signature]]);
    b.send({ t: 'registrado', paymentId: 'p1' });
    const c = await rig.client().hello();
    assert.deepEqual(c.last('lista')!.pending, []);
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'cancelado');
    assert.equal(rig.terminal.sales.length, 1);
  });

  it('un aprobado de hace una semana se sigue ofreciendo', async () => {
    const old = Date.now() - 7 * 24 * 60 * 60_000;
    await rig.down();
    rig = await new Rig().up({ now: () => old });
    const a = await rig.client().hello();
    a.send({ t: 'cobrar', payment: pay('p1') });
    await a.toPhase('p1', 'esperando');
    rig.terminal.card();
    rig.terminal.finish({ state: 'aprobado', authCode: '482913', last4: '4242' });
    await a.toPhase('p1', 'final');
    await rig.crash();
    await rig.up();
    const b = await rig.client().hello();
    assert.equal((b.last('lista')!.pending as unknown[]).length, 1);
  });

  it('un cobro que no conoce lo dice', async () => {
    const c = await rig.client().hello();
    c.send({ t: 'consultar', paymentId: 'nunca' });
    await c.toPhase('nunca', 'no_existe');
  });

  it('con el cuaderno dañado se niega a arrancar', () => {
    writeFileSync(ledgerPath(rig.dir), '{"v":1,"entr');
    assert.throws(() => new Ledger(ledgerPath(rig.dir)), /No lo borre/);
  });
});

describe('quién puede cobrar', () => {
  it('la terminal simulada no aprueba cobros de verdad', async () => {
    await rig.down();
    rig = new Rig();
    rig.terminal = new (rig.terminal.constructor as new (s: boolean) => typeof rig.terminal)(true);
    await rig.up();
    const c = await rig.client().hello();
    c.send({ t: 'cobrar', payment: pay('p1', { simulated: false }) });
    await c.toPhase('p1', 'rehusado');
    c.send({ t: 'cobrar', payment: pay('p2', { simulated: true }) });
    await c.toPhase('p2', 'esperando');
  });

  it('el adaptador vacío del banco no cobra', async () => {
    await rig.down();
    rig = await new Rig().up({ terminal: new BankTerminal() });
    const c = await rig.client().hello();
    assert.equal(c.last('lista')!.ready, false);
    c.send({ t: 'cobrar', payment: pay('p1') });
    await c.toPhase('p1', 'rehusado');
  });

  it('con la clave equivocada no entra ni desplaza a la pantalla conectada', async () => {
    const good = await rig.client().hello();
    const bad = await rig.client().hello('x'.repeat(32));
    await bad.until('cierre', () => bad.code !== 0);
    assert.equal(bad.code, 4003);
    good.send('ping');
    await good.until('pong', () => good.last('pong') !== undefined);
  });

  it('una pantalla nueva reemplaza a la anterior', async () => {
    const a = await rig.client().hello();
    await rig.client().hello();
    await a.until('cierre', () => a.code !== 0);
    assert.equal(a.code, 4001);
  });

  it('quien no se presenta queda fuera', async () => {
    await rig.down();
    rig = await new Rig().up({ authMs: 30 });
    const c = await rig.client().open();
    await c.until('cierre', () => c.code !== 0);
    assert.equal(c.code, 4003);
  });
});
