import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Login } from '../src/auth.ts';
import { api, audits, freshMinute, key, kioskScreen, newIp, newKiosk, newOperator, operatorScreen, SETUP, SITE, ticketFor, upgrade } from './kit.ts';

let boss: Login;

describe('instalación', () => {
  it('sin instalar lo dice, y una clave de instalación equivocada no crea a nadie', async () => {
    const s = await api('/api/estado');
    expect(s.data).toEqual({ ok: true, installed: false, company: { name: 'ASI Network', assistantName: 'Lucía' }, simulated: true });
    const bad = await api('/api/instalacion', { body: { setupToken: 'otra', user: 'jefa', name: 'X', title: 'Y', key: await key('a') } });
    expect(bad.status).toBe(403);
    expect((await api<{ installed: boolean }>('/api/estado')).data.installed).toBe(false);
  });

  it('un salto de línea pegado al final del secreto no impide instalar', async () => {
    const kept = env.SETUP_TOKEN ?? SETUP;
    env.SETUP_TOKEN = `${SETUP}\n`;
    const r = await api('/api/instalacion', { body: { setupToken: ` ${SETUP}`, user: '', name: 'X', title: 'Y', key: await key('a') } });
    env.SETUP_TOKEN = kept;
    // Pasó de la clave: lo que rechaza es el usuario vacío.
    expect(r.status).toBe(400);
  });

  it('dos instalaciones a la vez crean un solo supervisor, y después ya no se puede', async () => {
    const body = async (user: string) => ({ setupToken: SETUP, user, name: 'Ana Prueba', title: 'Supervisora', key: await key('clave de ana') });
    const rs = await Promise.all([api<Login>('/api/instalacion', { body: await body('jefa') }), api<Login>('/api/instalacion', { body: await body('intrusa') })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    boss = rs.find((r) => r.status === 200)!.data;
    expect(boss.role).toBe('supervisor');
    expect(boss.operator).toEqual({ id: expect.any(String), name: 'Ana Prueba', title: 'Supervisora' });
    expect((await api('/api/instalacion', { body: await body('otra') })).error?.code).toBe('ya_instalado');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM operators').first('n')).toBe(1);
  });
});

describe('sesión de asesores', () => {
  it('entra, se identifica y sale; la base solo guarda huellas', async () => {
    const d = await newOperator(boss, 'daniel');
    expect(d.expiresAt - Date.now()).toBeGreaterThan(11.9 * 3600_000);
    const me = await api('/api/sesion', { token: d.token });
    expect(me.data).toEqual({ operator: d.operator, role: 'asesor', expiresAt: d.expiresAt, remembered: false });

    const dump = JSON.stringify((await env.DB.batch([env.DB.prepare('SELECT * FROM operators'), env.DB.prepare('SELECT * FROM operator_sessions'), env.DB.prepare('SELECT * FROM audit')])).map((r) => r.results));
    expect(dump).not.toContain(d.token);
    expect(dump).not.toContain(await key('daniel'));

    expect((await api('/api/sesion', { method: 'DELETE', token: d.token })).status).toBe(200);
    expect((await api('/api/sesion', { token: d.token })).status).toBe(401);
  });

  it('usuario que no existe y clave equivocada responden exactamente lo mismo', async () => {
    const a = await api('/api/sesion', { body: { user: 'daniel', key: await key('mala') } });
    const b = await api('/api/sesion', { body: { user: 'nadie', key: await key('mala') } });
    const c = await api('/api/sesion', { body: { user: 'daniel' } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(b.data).toEqual(a.data);
    expect(c.data).toEqual(a.data);
  });

  it('a la sexta clave equivocada se cierra la puerta, también con la correcta y también si el usuario no existe', async () => {
    for (const user of ['daniel', 'fantasma']) {
      const ip = newIp();
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await api('/api/sesion', { ip, body: { user, key: await key('mala') } })).status);
      expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
      const good = await api('/api/sesion', { ip, body: { user, key: await key(user) } });
      expect(good.status).toBe(429);
      expect(Number(good.headers.get('retry-after'))).toBeGreaterThan(600);
    }
    // Desde otra parte el asesor de verdad sí puede entrar: nadie lo deja afuera a propósito.
    expect((await api('/api/sesion', { body: { user: 'daniel', key: await key('daniel') } })).status).toBe(200);
    expect(await audits()).toContain('sesion.bloqueada');
  });

  it('insistir desde pocos lugares no le cierra la puerta al asesor en todos los demás', async () => {
    await newOperator(boss, 'constante');
    // Dos direcciones porque el límite por minuto frena antes a una sola.
    for (const ip of [newIp(), newIp()]) {
      const codes: number[] = [];
      for (let i = 0; i < 18; i++) codes.push((await api('/api/sesion', { ip, body: { user: 'constante', key: await key('mala') } })).status);
      expect(codes.filter((c) => c === 401)).toHaveLength(5);
    }
    expect((await api('/api/sesion', { body: { user: 'constante', key: await key('constante') } })).status).toBe(200);
  });

  it('desde muchos lugares a la vez sí se cierra: 25 intentos por usuario', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 27; i++) codes.push((await api('/api/sesion', { body: { user: 'repartido', key: await key('mala') } })).status);
    expect(codes).toEqual([...Array<number>(25).fill(401), 429, 429]);
  });

  it('en IPv6, todo el bloque de una conexión cuenta como un solo lugar', async () => {
    const from = async (ip: string) => (await api('/api/sesion', { ip, body: { user: 'seis', key: await key('mala') } })).status;
    const codes: number[] = [];
    for (const ip of ['2001:db8:0:7::1', '2001:db8:0:7:aaaa::2', '2001:db8::7:1:2:3:4', '2001:DB8:0:7:1:2:3:5', '2001:0db8:0000:0007::9', '2001:db8:0:7::a']) codes.push(await from(ip));
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
    expect(await from('2001:db8:0:8::1')).toBe(401);
  });

  it('intentos en paralelo no se saltan el límite', async () => {
    const ip = newIp();
    const k = await key('mala');
    const rs = await Promise.all(Array.from({ length: 15 }, () => api('/api/sesion', { ip, body: { user: 'jefa', key: k } })));
    expect(rs.filter((r) => r.status === 401)).toHaveLength(5);
    expect(rs.filter((r) => r.status === 429)).toHaveLength(10);
  });

  it('una sesión vencida ya no sirve', async () => {
    const d = await newOperator(boss, 'vencida');
    await env.DB.prepare('UPDATE operator_sessions SET expires_at = ?1 WHERE operator_id = ?2').bind(Date.now() - 1, d.operator.id).run();
    expect((await api('/api/sesion', { token: d.token })).status).toBe(401);
  });

  it('el límite por minuto frena una misma dirección', async () => {
    const ip = newIp();
    const codes: number[] = [];
    await freshMinute();
    for (let i = 0; i < 25; i++) codes.push((await api('/api/totems/vincular', { ip, body: { code: 'ABCD1234' } })).status);
    expect(codes.slice(0, 20).every((c) => c === 404)).toBe(true);
    expect(codes.slice(20)).toContain(429);
  });
});

describe('permisos', () => {
  it('un asesor no administra y un tótem tampoco', async () => {
    const d = await newOperator(boss, 'permisos');
    const k = await newKiosk(boss, 'Tótem permisos');
    for (const token of [d.token, k.token]) {
      expect((await api('/api/totems', { token })).status).toBe(403);
      expect((await api('/api/asesores', { token })).status).toBe(403);
      expect((await api('/api/totems', { token, body: { name: 'a', place: 'b' } })).status).toBe(403);
      expect((await api(`/api/totems/${k.kiosk.id}/puente`, { method: 'POST', token })).status).toBe(403);
    }
    expect((await api('/api/pendientes', { token: k.token })).status).toBe(403);
    expect((await api('/api/pendientes', { token: d.token })).status).toBe(200);
    expect((await api('/api/voz/decir', { token: d.token, body: { text: 'hola' } })).status).toBe(403);
    expect((await api('/api/totems')).status).toBe(401);
    expect((await api('/api/totems', { token: `va_${'x'.repeat(43)}` })).status).toBe(401);
  });

  it('dar de baja a un asesor cierra su pantalla y su sesión; el supervisor no se borra a sí mismo', async () => {
    const d = await newOperator(boss, 'saliente');
    const s = await operatorScreen(d.token);
    await s.until('bienvenida');
    expect((await api(`/api/asesores/${d.operator.id}`, { method: 'DELETE', token: boss.token })).status).toBe(200);
    expect((await s.untilClosed()).code).toBe(4003);
    expect((await api('/api/ticket', { method: 'POST', token: d.token })).status).toBe(401);
    expect((await api('/api/sesion', { body: { user: 'saliente', key: await key('saliente') } })).status).toBe(401);
    expect((await api(`/api/asesores/${boss.operator.id}`, { method: 'DELETE', token: boss.token })).error?.code).toBe('es_usted');
    // Volver a crearlo con el mismo usuario es la forma de cambiarle la clave.
    const again = await api<{ operator: { id: string } }>('/api/asesores', { token: boss.token, body: { user: 'saliente', name: 'Daniel Prueba', title: 'Asesor', role: 'asesor', key: await key('nueva') } });
    expect(again.status).toBe(201);
    expect(again.data.operator.id).toBe(d.operator.id);
    expect((await api('/api/asesores', { token: boss.token, body: { user: 'saliente', name: 'Otro', title: 'Asesor', role: 'asesor', key: await key('nueva') } })).error?.code).toBe('usuario_ocupado');
  });

  it('si la base falla a media baja, repetirla sí saca al asesor y al tótem', async () => {
    const d = await newOperator(boss, 'despedido');
    const robbed = await newKiosk(boss, 'Tótem robado');
    const [op, kiosk] = [await operatorScreen(d.token), await kioskScreen(robbed.token)];
    await Promise.all([op.until('bienvenida'), kiosk.until('bienvenida')]);
    await env.DB.prepare("CREATE TRIGGER falla BEFORE INSERT ON audit WHEN NEW.action LIKE '%.baja' BEGIN SELECT RAISE(ABORT, 'se cayó'); END").run();
    try {
      expect((await api(`/api/asesores/${d.operator.id}`, { method: 'DELETE', token: boss.token })).status).toBe(500);
      expect((await api(`/api/totems/${robbed.kiosk.id}`, { method: 'DELETE', token: boss.token })).status).toBe(500);
    } finally {
      await env.DB.prepare('DROP TRIGGER falla').run();
    }
    expect((await op.untilClosed()).code).toBe(4003);
    expect((await kiosk.untilClosed()).code).toBe(4003);
  });

  it('salir cierra la pantalla abierta con esa sesión', async () => {
    const d = await newOperator(boss, 'puntual');
    const s = await operatorScreen(d.token);
    await s.until('bienvenida');
    // Un boleto pedido justo antes de salir tampoco sirve; el de su otra sesión, sí.
    const kept = await ticketFor(d.token);
    const other = await api<Login>('/api/sesion', { body: { user: 'puntual', key: await key('puntual') } });
    const good = await ticketFor(other.data.token);
    await api('/api/sesion', { method: 'DELETE', token: d.token });
    expect((await s.untilClosed()).code).toBe(4003);
    expect((await upgrade(kept)).status).toBe(401);
    const r = await upgrade(good);
    expect(r.status).toBe(101);
    r.webSocket!.accept();
  });
});

describe('vinculación de tótems', () => {
  it('el código sirve una sola vez, perdona cómo se escribe y no queda guardado', async () => {
    const c = await api<{ kiosk: { id: string }; code: string; expiresAt: number }>('/api/totems', { token: boss.token, body: { name: 'Tótem 2', place: 'Marcala' } });
    expect(c.data.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(c.data.expiresAt - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(JSON.stringify((await env.DB.prepare('SELECT * FROM kiosks').all()).results)).not.toContain(c.data.code);

    const typed = `${c.data.code.slice(0, 4)}-${c.data.code.slice(4)}`.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l');
    const rs = await Promise.all([api('/api/totems/vincular', { body: { code: typed } }), api('/api/totems/vincular', { body: { code: typed } })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 404]);
    expect((await api('/api/totems/vincular', { body: { code: c.data.code } })).status).toBe(404);
  });

  it('un código vencido no vincula', async () => {
    const c = await api<{ kiosk: { id: string }; code: string }>('/api/totems', { token: boss.token, body: { name: 'Tótem 3', place: 'Marcala' } });
    await env.DB.prepare('UPDATE kiosks SET pairing_expires_at = ?1 WHERE id = ?2').bind(Date.now() - 1, c.data.kiosk.id).run();
    expect((await api('/api/totems/vincular', { body: { code: c.data.code } })).error?.code).toBe('codigo_invalido');
  });

  it('al vincular otro equipo, el anterior deja de servir y se le cierra la pantalla', async () => {
    const k = await newKiosk(boss, 'Tótem 4');
    const old = await kioskScreen(k.token);
    await old.until('bienvenida');
    const c = await api<{ code: string }>(`/api/totems/${k.kiosk.id}/codigo`, { method: 'POST', token: boss.token });
    expect(c.status).toBe(200);
    // Pedir el código no apaga nada todavía.
    expect((await api('/api/ticket', { method: 'POST', token: k.token })).status).toBe(200);
    const fresh = await api<{ token: string }>('/api/totems/vincular', { body: { code: c.data.code } });
    expect((await old.untilClosed()).code).toBe(4003);
    expect((await api('/api/ticket', { method: 'POST', token: k.token })).status).toBe(401);
    const now = await kioskScreen(fresh.data.token);
    expect((await now.until('bienvenida')).kiosk).toEqual(k.kiosk);
  });

  it('un tótem dado de baja pierde la conexión y no vuelve a entrar, ni con un boleto que ya tenía', async () => {
    const k = await newKiosk(boss, 'Tótem 5');
    const s = await kioskScreen(k.token);
    await s.until('bienvenida');
    const kept = await ticketFor(k.token);
    expect((await api(`/api/totems/${k.kiosk.id}`, { method: 'DELETE', token: boss.token })).status).toBe(200);
    expect((await s.untilClosed()).code).toBe(4003);
    expect((await upgrade(kept)).status).toBe(401);
    expect((await api('/api/ticket', { method: 'POST', token: k.token })).status).toBe(401);
    const list = await api<{ totems: { id: string }[] }>('/api/totems', { token: boss.token });
    expect(list.data.totems.map((t) => t.id)).not.toContain(k.kiosk.id);
  });
});

describe('boletos y origen', () => {
  it('el boleto sirve una sola vez y vence', async () => {
    const k = await newKiosk(boss, 'Tótem 6');
    const t = await ticketFor(k.token);
    const rs = await Promise.all([upgrade(t), upgrade(t)]);
    expect(rs.map((r) => r.status).sort()).toEqual([101, 401]);
    rs.forEach((r) => r.webSocket?.accept());
    expect((await upgrade('x'.repeat(43))).status).toBe(401);
    expect((await upgrade(k.token)).status).toBe(401);
  });

  it('otra página no abre la conexión ni usa la API', async () => {
    const k = await newKiosk(boss, 'Tótem 7');
    for (const origin of ['https://otra.prueba', 'null', null]) expect((await upgrade(await ticketFor(k.token), origin)).status).toBe(403);
    expect((await api('/api/estado', { origin: 'https://otra.prueba' })).error?.code).toBe('origen_no_permitido');
    expect((await api('/api/estado', { origin: null })).status).toBe(200);
    const ok = await api('/api/estado');
    expect(ok.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    // Los errores también se pueden leer desde la página.
    expect((await api('/api/totems')).headers.get('access-control-allow-origin')).toBe(SITE);
  });

  it('responde la consulta previa del navegador', async () => {
    const r = await api('/api/ticket', { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(r.headers.get('access-control-allow-methods')).toContain('DELETE');
  });

  it('rechaza cuerpos enormes y JSON roto', async () => {
    expect((await api('/api/sesion', { raw: `{"user":"${'a'.repeat(20_000)}"}` })).status).toBe(413);
    expect((await api('/api/sesion', { raw: 'no soy json' })).status).toBe(400);
    expect((await api('/api/no-existe')).status).toBe(404);
  });
});

it('el diagnóstico solo lo ve un supervisor', async () => {
  const d = await newOperator(boss, 'curioso');
  expect((await api('/api/estado', { token: d.token })).data).not.toHaveProperty('diagnostico');
  const s = await api<{ diagnostico: { turn: string; avisos: string[] } }>('/api/estado', { token: boss.token });
  expect(s.data.diagnostico).toMatchObject({ turn: 'solo_stun', pagos: 'simulado' });
  expect(s.data.diagnostico.avisos.join(' ')).toContain('TURN');
});
