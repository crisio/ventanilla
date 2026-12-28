import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanUp } from '../src/admin.ts';
import type { Login } from '../src/auth.ts';
import { APP, DAILY_APP } from '../src/config.ts';
import { api, audits, freshMinute, hub, installSupervisor, kioskScreen, loadDemo, newIp, newKiosk, newOperator, operatorScreen, request, ticketFor, upgrade, type Call } from './kit.ts';

interface Asked { request: string; ends: string; expiresAt: number; test?: string }
interface Home { account: { code: string; firstName: string; pendingCents: number; status: string }; history: { id: string; paymentId: string | null }[]; pays: boolean; demo: boolean }

const ask = (code: unknown, o: Call = {}) => api<Asked>('/api/app/codigo', { body: { code }, ...o });
const enter = (body: unknown, o: Call = {}) => api<{ token: string; name: string }>('/api/app/entrar', { body, ...o });
/** Un teléfono que ya comprobó de quién es. */
async function phoneOf(code = '1002'): Promise<string> {
  const a = await ask(code);
  expect(a.status).toBe(200);
  const r = await enter({ request: a.data.request, pin: a.data.test });
  expect(r.status).toBe(200);
  return r.data.token;
}
const rows = async (sql: string): Promise<number> => (await env.DB.prepare(sql).first<number>('n'))!;

/** Lo guardado sigue de una prueba a la otra: cada una empieza con los clientes como al principio y sin intentos contados. */
beforeEach(async () => {
  await env.DB.batch(["UPDATE customers SET demo = 1 WHERE code = '1002'", 'DELETE FROM login_attempts', 'DELETE FROM app_pins'].map((q) => env.DB.prepare(q)));
  await loadDemo();
});
let boss: Login;
beforeAll(async () => { boss = await installSupervisor(); });

describe('entrar a la app sin que nadie la vincule', () => {
  it('su código de cliente, el que le llega al teléfono, y adentro solo ve su cuenta', async () => {
    const a = await ask('1002');
    expect(a.data).toMatchObject({ ends: '21', test: expect.stringMatching(/^\d{6}$/) as string });
    expect(JSON.stringify(a.data)).not.toMatch(/Ramón|4821|Mejía/); // Antes de comprobarlo no se dice de quién es.
    const r = await enter({ request: a.data.request, pin: a.data.test });
    expect(r.data).toMatchObject({ name: 'Ramón M.', token: expect.stringMatching(/^vc_[\w-]{43}$/) as string });

    const h = await api<Home>('/api/app/cuenta', { token: r.data.token });
    expect(h.data).toMatchObject({ account: { code: '1002', firstName: 'Ramón', pendingCents: 99999, status: 'suspendido' }, pays: true, demo: true });
    expect(h.data.history.map((x) => x.id)).toEqual(['F-1002-202611', 'F-1002-202610']);
    expect(JSON.stringify(h.data)).not.toMatch(/Mejía|4821/);
    expect(await audits()).toContain('app.entrar');
    // De la ficha y del código solo quedan huellas.
    const kept = JSON.stringify([await env.DB.prepare('SELECT * FROM app_sessions').all(), await env.DB.prepare('SELECT * FROM app_pins').all(), await env.DB.prepare('SELECT * FROM audit').all()]);
    for (const secret of [r.data.token, a.data.request, a.data.test!]) expect(kept).not.toContain(secret);
  });

  it('cada código sirve una vez, y a los cinco errores ya no sirve ni el correcto', async () => {
    const a = (await ask('1002')).data;
    const wrong = a.test === '000000' ? '111111' : '000000';
    const texts: string[] = [];
    for (let i = 0; i < APP.tries; i++) {
      const r = await enter({ request: a.request, pin: wrong });
      expect(r.status).toBe(401);
      texts.push(r.error!.message);
    }
    expect(texts[0]).toContain('quedan 4 intentos');
    expect(texts[3]).toContain('queda un intento');
    expect((await enter({ request: a.request, pin: a.test })).error?.code).toBe('pin_vencido');

    const b = (await ask('1002')).data;
    const twice = await Promise.all([1, 2, 3].map(() => enter({ request: b.request, pin: b.test })));
    expect(twice.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('el código de uno no abre el pedido de otro, ni vencido, ni mal escrito', async () => {
    const [a, b] = [(await ask('1002')).data, (await ask('2045')).data];
    if (a.test !== b.test) expect((await enter({ request: a.request, pin: b.test })).status).toBe(401);
    expect((await enter({ request: 'x'.repeat(43), pin: a.test })).error?.code).toBe('pin_vencido');
    for (const pin of [undefined, 123456, '', '12345', '1234567', '12345a']) expect((await enter({ request: b.request, pin })).status).toBeGreaterThanOrEqual(400);
    await env.DB.prepare('UPDATE app_pins SET expires_at = 1').run();
    expect((await enter({ request: a.request, pin: a.test })).error?.code).toBe('pin_vencido');
  });

  it('quien no existe, quien no tiene teléfono, y un cliente de verdad mientras no haya mensajería', async () => {
    expect((await ask('9999')).status).toBe(404);
    for (const code of ['', '12', '10022', "1' OR 1", 1002, null]) expect((await ask(code)).status).toBe(404);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO customers (code, name, phone, demo) VALUES ('5001', 'Elena Paz Soto', '', 0), ('5002', 'Julio Rivas León', '33334444', 0)"),
    ]);
    expect((await ask('5001')).error?.code).toBe('sin_telefono');
    // Enseñar el código en la pantalla le abriría su cuenta a cualquiera: antes, no entra nadie.
    const real = await ask('5002');
    expect(real.error?.code).toBe('sin_mensajes');
    expect(JSON.stringify(real.data)).not.toMatch(/\d{6}/);
    expect(await rows('SELECT COUNT(*) AS n FROM app_pins')).toBe(0);
  });

  it('no se piden códigos sin fin: ni para un cliente, ni desde un lugar', async () => {
    await freshMinute();
    const ip = newIp();
    const codes: number[] = [];
    for (let i = 0; i <= APP.perPlaceAndCustomer; i++) codes.push((await ask('1002', { ip })).status);
    expect(codes).toEqual([...Array<number>(APP.perPlaceAndCustomer).fill(200), 429]);
    expect((await ask('1002')).status).toBe(200); // El dueño, desde otro lado, todavía puede.
    for (let i = 0; i < APP.perCustomer; i++) await ask('1002');
    expect((await ask('1002')).error?.message).toMatch(/Espere \d+ minutos/);
    expect((await ask('2045')).status).toBe(200);
    await env.DB.prepare('UPDATE login_attempts SET first_at = 1').run();
    expect((await ask('1002')).status).toBe(200);
  });
});

describe('lo que puede y no puede un teléfono', () => {
  it('no es un tótem, ni un asesor, ni ve nada de la consola', async () => {
    const token = await phoneOf();
    for (const [method, path] of [['GET', '/api/totems'], ['GET', '/api/asesores'], ['GET', '/api/pendientes'], ['GET', '/api/sesion'], ['GET', '/api/boveda'], ['GET', '/api/humanos'], ['DELETE', '/api/sesion']]) {
      expect((await api(path!, { method: method!, token })).status, path).toBe(403);
    }
    const k = await newKiosk(boss);
    for (const other of [boss.token, k.token]) expect((await api('/api/app/cuenta', { token: other })).status).toBe(403);
    expect((await api('/api/app/cuenta')).status).toBe(401);
  });

  it('llama y lo atiende un asesor: llega con su nombre, su cuenta abierta, y paga ahí mismo', async () => {
    const op = await operatorScreen((await newOperator(boss, 'dani')).token);
    op.send({ t: 'disponible', on: true });
    const me = await kioskScreen(await phoneOf());
    await me.until('disponibilidad', (m) => m.availability.free === 1);
    expect(me.last('bienvenida')!.kiosk).toMatchObject({ app: { code: '1002', name: 'Ramón M.' } });
    me.send({ t: 'hola' });
    await me.until('avatar', (m) => /Ramón\. Soy Lucía/.test(m.say.text));
    me.send({ t: 'toca', id: 'persona' });
    const { queue } = await op.until('fila', (m) => m.queue.length === 1);
    expect(queue[0]).toMatchObject({ customerCode: '1002', kiosk: { name: 'App', app: { name: 'Ramón M.' } } });
    expect(op.last('totems')!.kiosks).toEqual([]);
    op.send({ t: 'atender', sessionId: queue[0]!.sessionId });
    const call = await op.until('llamada');
    expect(call.account).toMatchObject({ code: '1002', phoneMasked: '•••• 4821' });
    op.send({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
    const { payment } = await me.until('cobro');
    me.send({ t: 'pago_resultado', paymentId: payment.id, outcome: { approved: true, authCode: '482913', last4: '4242', brand: 'Google Pay' } });
    expect((await op.until('cobro', (m) => m.payment.state === 'aprobado')).payment).toMatchObject({ brand: 'Google Pay', serviceActive: true });
    me.send({ t: 'salir' });
    expect((await op.until('llamada_fin')).reason).toBe('colgo_cliente');
  });

  it('paga con un toque, sale en su cuenta, y siendo inventado puede volver a empezar', async () => {
    const token = await phoneOf('2045');
    const me = await kioskScreen(token);
    me.send({ t: 'pagar' });
    const { payment } = await me.until('cobro');
    expect(payment).toMatchObject({ customerCode: '2045', amountCents: 159998, simulated: true });
    me.send({ t: 'pago_resultado', paymentId: payment.id, outcome: { approved: true, authCode: '1', brand: 'Apple Pay' } });
    const done = await me.until('cobro', (m) => m.payment.state === 'aprobado');
    expect((await api(`/api/recibos/${payment.id}?k=${done.payment.receiptKey}`)).data).toMatchObject({ amountCents: 159998, brand: 'Apple Pay' });
    const after = (await api<Home>('/api/app/cuenta', { token })).data;
    expect(after.account).toMatchObject({ pendingCents: 0, status: 'activo' });
    expect(after.history.filter((x) => x.paymentId === payment.id)).toHaveLength(2);
    expect((await api(`/api/app/recibos/${payment.id}`, { token })).data).toMatchObject({ amountCents: 159998, periods: ['2026-11', '2026-12'] });
    expect((await api(`/api/app/recibos/${payment.id}`, { token: await phoneOf() })).status).toBe(404); // El de otro, ni que existe.

    expect((await api('/api/app/reiniciar', { method: 'POST', token })).status).toBe(200);
    expect((await api<Home>('/api/app/cuenta', { token })).data.account).toMatchObject({ pendingCents: 159998, status: 'suspendido' });
  });

  it('volver a empezar nunca toca a un cliente de verdad, aunque comparta código', async () => {
    const token = await phoneOf();
    await env.DB.batch([env.DB.prepare("UPDATE customers SET demo = 0, status = 'activo' WHERE code = '1002'"), env.DB.prepare("UPDATE invoices SET status = 'pagada' WHERE customer_code = '1002'")]);
    await api('/api/app/reiniciar', { method: 'POST', token });
    expect((await api<Home>('/api/app/cuenta', { token })).data).toMatchObject({ account: { pendingCents: 0, status: 'activo' }, demo: false });
  });

  it('al salir se cierra en el acto, y un boleto pedido antes tampoco abre', async () => {
    const token = await phoneOf();
    const me = await kioskScreen(token);
    const ticket = await ticketFor(token);
    expect((await api('/api/app/sesion', { method: 'DELETE', token })).status).toBe(200);
    expect((await me.untilClosed()).code).toBe(4003);
    expect((await upgrade(ticket)).status).toBe(401);
    expect((await api('/api/app/cuenta', { token })).status).toBe(401);
  });

  it('cinco teléfonos por cuenta: el sexto saca al más viejo', async () => {
    await env.DB.prepare('DELETE FROM app_sessions').run();
    const tokens: string[] = [];
    for (let i = 0; i <= APP.phones; i++) {
      tokens.push(await phoneOf());
      await env.DB.prepare('UPDATE app_sessions SET expires_at = expires_at - 1000').run();
    }
    expect((await api('/api/app/cuenta', { token: tokens[0]! })).status).toBe(401);
    for (const token of tokens.slice(1)) expect((await api('/api/app/cuenta', { token })).status).toBe(200);
    expect(await hub().onlineKiosks()).toEqual([]);
  });

  it('la limpieza se lleva lo vencido y nada más', async () => {
    await env.DB.prepare('DELETE FROM app_sessions').run();
    const [old, fresh] = [await phoneOf(), await phoneOf('2045')];
    await ask('3310');
    await env.DB.prepare("UPDATE app_sessions SET expires_at = 1 WHERE customer_code = '1002'").run();
    await env.DB.prepare('UPDATE app_pins SET expires_at = 1').run();
    expect((await api('/api/app/cuenta', { token: old })).status).toBe(401);
    await cleanUp(env);
    expect(await rows('SELECT COUNT(*) AS n FROM app_sessions')).toBe(1);
    expect(await rows('SELECT COUNT(*) AS n FROM app_pins')).toBe(0);
    expect((await api('/api/app/cuenta', { token: fresh })).status).toBe(200);
  });
});

describe('la voz de la app', () => {
  it('no guarda lo que dice un teléfono, y tiene su propio techo por cliente', async () => {
    const token = await phoneOf();
    const { default: app } = await import('../src/index.ts');
    const AI = { run: vi.fn(async () => new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); } })) };
    const e = { ...env, AI } as unknown as Env;
    const waits: Promise<unknown>[] = [];
    const say = (text: string) => app.fetch(request('/api/voz/decir', { token, body: { text } }) as Parameters<typeof app.fetch>[0], e, { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext);
    const ok = await say('Una frase cualquiera');
    expect(ok.status).toBe(200);
    await ok.arrayBuffer();
    await Promise.all(waits);
    expect(await rows('SELECT COUNT(*) AS n FROM voice_cache')).toBe(0);
    const used = await env.DB.prepare('SELECT kiosk_id, spoken_chars FROM voice_usage ORDER BY kiosk_id').all();
    expect(used.results).toEqual([{ kiosk_id: 'app', spoken_chars: 20 }, { kiosk_id: 'app:1002', spoken_chars: 20 }]);
    await env.DB.prepare("UPDATE voice_usage SET spoken_chars = ?1 WHERE kiosk_id = 'app:1002'").bind(DAILY_APP.each.spokenChars).run();
    expect((await say('Otra')).status).toBe(429);
  });
});
