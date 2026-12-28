import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Login } from '../src/auth.ts';
import { APP } from '../src/config.ts';
import worker from '../src/index.ts';
import { mobileOf, type SmsStatus } from '../src/sms.ts';
import { audits, installSupervisor, loadDemo, newKiosk, newOperator, request, type Call } from './kit.ts';

const hex = (c: string) => c.repeat(32);
const KEY = { service: `VA${hex('a')}`, id: `SK${hex('b')}`, secret: 'secreto_de_ensayo_0123456789abcd' };
const VE = `VE${hex('c')}`;
const SERVICE = `https://verify.twilio.com/v2/Services/${KEY.service}`;
const PIN = '482913';

interface Sent { url: string; method: string; auth: string | null; form: Record<string, string> }
/** Twilio, imitado: manda, comprueba y borra la verificación cuando ya se usó. */
function twilio(over: (s: Sent) => Response | undefined = () => undefined) {
  const sent: Sent[] = [];
  let used = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, i) => {
    const s = { url: String(url), method: i?.method ?? 'GET', auth: new Headers(i?.headers).get('authorization'), form: Object.fromEntries(new URLSearchParams((i?.body as string | undefined) ?? '')) };
    sent.push(s);
    const other = over(s);
    if (other) return other;
    if (s.url === SERVICE) return Response.json({ sid: KEY.service, code_length: 6 });
    if (s.url === `${SERVICE}/Verifications`) { used = false; return Response.json({ sid: VE, status: 'pending', valid: false }, { status: 201 }); }
    if (used) return Response.json({ code: 20404, status: 404 }, { status: 404 });
    used = s.form.Code === PIN;
    return Response.json({ sid: VE, status: used ? 'approved' : 'pending', valid: used }, { status: 201 });
  });
  return sent;
}
const fails = (status: number, code: number) => () => Response.json({ code, message: 'no', status }, { status });

interface Data { sms: SmsStatus; request: string; ends: string; test?: string; token: string; name: string; error?: { code: string; message: string } }
/** Aquí mismo, sin pasar por la red: el `fetch` de la prueba es el de Twilio. */
async function call(path: string, o: Call = {}): Promise<{ status: number; text: string; data: Data }> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(request(path, o), env, ctx);
  const text = await r.text();
  await waitOnExecutionContext(ctx);
  return { status: r.status, text, data: JSON.parse(text) as Data };
}
let boss: Login;
const save = (body: unknown = KEY, token = boss.token) => call('/api/boveda/sms', { token, body });
const ask = (code = '5002') => call('/api/app/codigo', { body: { code } });
const enter = (req: string, pin: unknown = PIN) => call('/api/app/entrar', { body: { request: req, pin } });
const pins = () => env.DB.prepare('SELECT COUNT(*) AS n FROM app_pins').first<number>('n');

beforeAll(async () => {
  boss = await installSupervisor();
  await env.DB.prepare("INSERT INTO customers (code, name, phone, demo) VALUES ('5002', 'Julio Rivas León', '3333-4444', 0), ('5003', 'Elena Paz Soto', '2662-0000', 0)").run();
});
beforeEach(async () => {
  await env.DB.batch(['login_attempts', 'app_pins', 'app_sessions', 'vault'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await loadDemo();
});
afterEach(() => vi.restoreAllMocks());

describe('la llave de Twilio', () => {
  it('se comprueba sin mandar nada, queda cifrada y no vuelve a salir', async () => {
    const sent = twilio();
    const r = await save({ ...KEY, id: ` ${KEY.id}\n` });
    expect(r.data.sms).toEqual({ source: 'boveda', hint: 'bbbb', savedAt: expect.any(Number) as number, savedBy: 'Ana Prueba' });
    expect(sent).toEqual([{ url: SERVICE, method: 'GET', auth: `Basic ${btoa(`${KEY.id}:${KEY.secret}`)}`, form: {} }]);
    const dump = JSON.stringify((await env.DB.batch([env.DB.prepare('SELECT * FROM vault'), env.DB.prepare('SELECT * FROM audit')])).map((x) => x.results));
    for (const where of [r.text, (await call('/api/boveda', { token: boss.token })).text, dump]) for (const x of Object.values(KEY)) expect(where).not.toContain(x);
    expect(await audits()).toContain('boveda.guardar');
  });

  it('una que no sirve dice por qué y no reemplaza a la que sirve', async () => {
    twilio();
    await save();
    for (const [answer, status, text] of [
      [fails(401, 20003), 400, 'no aceptó'], [fails(403, 20403), 400, 'Standard'], [fails(404, 20404), 400, 'VA'], [fails(500, 20500), 503, 'no contestó'],
      [() => Response.json({ code_length: 4 }), 400, '6 números'],
    ] as const) {
      vi.restoreAllMocks();
      twilio(answer);
      const r = await save({ ...KEY, id: `SK${hex('d')}` });
      expect([r.status, r.data.error?.message]).toEqual([status, expect.stringContaining(text)]);
    }
    vi.restoreAllMocks();
    const sent = twilio();
    for (const body of [{}, { ...KEY, service: `MG${hex('a')}` }, { ...KEY, service: `${KEY.service}/../otro` }, { ...KEY, id: 'chris' }, { ...KEY, secret: 'con espacio en medio' }, { ...KEY, secret: [KEY.secret] }]) expect((await save(body)).status).toBe(400);
    expect(sent).toEqual([]);
    expect((await call('/api/boveda', { token: boss.token })).data.sms).toMatchObject({ source: 'boveda', hint: 'bbbb' });
  });

  it('solo un supervisor la escribe, la prueba o la borra', async () => {
    const sent = twilio();
    const [agent, kiosk] = [await newOperator(boss, 'curiosa'), await newKiosk(boss)];
    for (const [token, status] of [[agent.token, 403], [kiosk.token, 403], ['', 401]] as const) {
      expect((await save(KEY, token)).status).toBe(status);
      expect((await call('/api/boveda/sms/probar', { token, body: { phone: '99990000' } })).status).toBe(status);
      expect((await call('/api/boveda/sms', { token, method: 'DELETE' })).status).toBe(status);
    }
    expect(sent).toEqual([]);
  });

  it('la prueba manda un mensaje al celular que se escriba, y solo a Honduras', async () => {
    const sent = twilio();
    const test = (phone: unknown) => call('/api/boveda/sms/probar', { token: boss.token, body: { phone } });
    expect((await test('9999-0000')).status).toBe(404);
    await save();
    expect((await test('9999-0000')).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ url: `${SERVICE}/Verifications`, form: { To: '+50499990000', Channel: 'sms', Locale: 'es' } });
    const n = sent.length;
    for (const phone of ['2662-0000', '+1 305 555 0100', '999', '', 99990000, null]) expect((await test(phone)).status).toBe(400);
    expect(sent).toHaveLength(n);
    expect((await call('/api/boveda/sms', { token: boss.token, method: 'DELETE' })).data.sms).toEqual({ source: 'ninguna' });
  });

  it('entiende cómo escriben los teléfonos', () => {
    expect(['9999-0000', '99990000', '+504 9999 0000', '(504) 9999-0000', '50499990000'].map(mobileOf)).toEqual(Array(5).fill('+50499990000'));
    expect(['2662-0000', '1234567', '+1 305 555 0100', '+50222334455', '', '00004821'].map(mobileOf)).toEqual(Array(6).fill(null));
  });
});

describe('entrar con el SMS', () => {
  it('le llega a su teléfono, Twilio lo comprueba, y el código nunca pasa por la respuesta', async () => {
    const sent = twilio();
    await save();
    const a = await ask();
    expect(a.data).toEqual({ request: expect.any(String) as string, ends: '44', expiresAt: expect.any(Number) as number });
    expect(sent.at(-1)?.form).toEqual({ To: '+50433334444', Channel: 'sms', Locale: 'es' });

    const wrong = await enter(a.data.request, '000000');
    expect([wrong.status, wrong.data.error?.message]).toEqual([401, expect.stringContaining('quedan 4 intentos')]);
    const calls = sent.length;
    expect((await enter(a.data.request, '12')).status).toBe(401);
    expect(sent).toHaveLength(calls); // Mal escrito ni se pregunta.

    const r = await enter(a.data.request);
    expect(sent.at(-1)).toMatchObject({ url: `${SERVICE}/VerificationCheck`, form: { VerificationSid: VE, Code: PIN } });
    expect(r.data).toMatchObject({ name: 'Julio L.', token: expect.stringMatching(/^vc_/) as string });
    expect((await call('/api/app/cuenta', { token: r.data.token })).status).toBe(200);
    expect((await enter(a.data.request)).data.error?.code).toBe('pin_vencido');
  });

  it('un cliente inventado nunca gasta un mensaje, y su código sigue en la pantalla', async () => {
    const sent = twilio();
    await save();
    const n = sent.length;
    expect((await ask('1002')).data.test).toMatch(/^\d{6}$/);
    expect(sent).toHaveLength(n);
  });

  it('un fijo no recibe mensajes, y lo que Twilio rechaza se explica sin dejar un pedido abierto', async () => {
    twilio();
    await save();
    expect((await ask('5003')).data.error?.code).toBe('sin_telefono');
    for (const [answer, status, code] of [[fails(400, 60205), 409, 'sin_telefono'], [fails(429, 60203), 429, 'demasiados_intentos'], [fails(403, 60410), 503, 'sin_mensajes'], [fails(401, 20003), 503, 'sin_mensajes']] as const) {
      vi.restoreAllMocks();
      twilio(answer);
      const r = await ask();
      expect([r.status, r.data.error?.code]).toEqual([status, code]);
    }
    expect(await pins()).toBe(0);
  });

  it('si Twilio no contesta al comprobar, no entra nadie y se puede volver a probar', async () => {
    twilio();
    await save();
    const { request: req } = (await ask()).data;
    vi.restoreAllMocks();
    twilio((s) => (s.url.endsWith('/VerificationCheck') ? Response.json({}, { status: 500 }) : undefined));
    expect((await enter(req)).data.error?.code).toBe('sin_respuesta');
    vi.restoreAllMocks();
    twilio();
    expect((await enter(req)).status).toBe(200);
  });

  it('hay un tope de mensajes al día entre todos', async () => {
    const sent = twilio();
    await save();
    const n = sent.length;
    const codes = Array.from({ length: APP.smsPerDay + 5 }, (_, i) => String(6000 + i));
    await env.DB.batch(codes.map((c, i) => env.DB.prepare('INSERT INTO customers (code, name, phone, demo) VALUES (?1, ?2, ?3, 0)').bind(c, 'Cliente De Tope', String(90000000 + i))));
    const got: number[] = [];
    for (const c of codes) got.push((await ask(c)).status);
    expect(got.filter((s) => s === 200)).toHaveLength(APP.smsPerDay);
    expect(got.slice(APP.smsPerDay)).toEqual(Array(5).fill(503));
    expect(sent.length - n).toBe(APP.smsPerDay);
    await env.DB.prepare('UPDATE login_attempts SET first_at = 1').run();
    expect((await ask()).status).toBe(200);
  });
});
