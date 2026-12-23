import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanUp, type OperatorRow } from '../src/admin.ts';
import { newLink, readOperator, type Login, type Role } from '../src/auth.ts';
import { sha256 } from '../src/crypto.ts';
import { api, asCaller, audits, freshMinute, hub, key, newIp, newKiosk, newOperator, operatorScreen, SETUP, ticketFor, upgrade } from './kit.ts';

/** Entrar con un enlace, una sola vez, y que el equipo quede recordado. */

const DAY = 24 * 60 * 60_000;
interface Link { token: string; expiresAt: number | null }
let boss: Login;

const person = async (user: string, role: Role = 'asesor') =>
  (await api<{ operator: { id: string } }>('/api/asesores', { token: boss.token, body: { user, name: 'Ana Prueba', title: 'Asesora', role } })).data.operator.id;
/** Sin pasar por la ruta, que frena a quien hace más de veinte por minuto. */
const link = async (id: string, always = false): Promise<Link> => (await newLink(env, await asCaller(boss.token), id, always))!;
const enter = (token: unknown) => api<Login>('/api/sesion/enlace', { body: { token } });
const device = async (id: string): Promise<Login> => (await enter((await link(id)).token)).data;
const status = async (token: string) => (await api('/api/sesion', { token })).status;
const row = async (id: string) => (await api<{ asesores: OperatorRow[] }>('/api/asesores', { token: boss.token })).data.asesores.find((o) => o.id === id)!;
const daysLeft = (at: number): number => (at - Date.now()) / DAY;
const setExpiry = (id: string, at: number) => env.DB.prepare('UPDATE operator_sessions SET expires_at = ?2 WHERE operator_id = ?1').bind(id, at).run();
const expiries = async (id: string) => (await env.DB.prepare('SELECT expires_at AS at FROM operator_sessions WHERE operator_id = ?1').bind(id).all<{ at: number }>()).results.map((r) => r.at);

beforeAll(async () => {
  const r = await api<Login>('/api/instalacion', { body: { setupToken: SETUP, user: 'jefa', name: 'Jefa Prueba', title: 'Supervisora', key: await key('jefa'), remember: true } });
  expect(r.status).toBe(200);
  boss = r.data;
});

describe('enlace de una vez', () => {
  it('entra sin contraseña y deja el equipo recordado', async () => {
    const id = await person('ana@correo.prueba');
    const made = await api<Link>(`/api/asesores/${id}/enlace`, { token: boss.token, body: {} });
    expect(made.status).toBe(201);
    const l = made.data;
    expect(l.token).toMatch(/^ve_[\w-]{43}$/);
    expect(daysLeft(l.expiresAt!)).toBeCloseTo(7, 1);
    const r = await enter(l.token);
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ token: expect.stringMatching(/^va_[\w-]{43}$/), operator: { id, name: 'Ana Prueba', title: 'Asesora' }, role: 'asesor', expiresAt: expect.any(Number), remembered: true });
    expect(daysLeft(r.data.expiresAt)).toBeCloseTo(400, 1);
    const { token: _, ...me } = r.data;
    expect((await api('/api/sesion', { token: r.data.token })).data).toEqual(me);
    const last = await env.DB.prepare("SELECT actor FROM audit WHERE action = 'sesion.enlace' ORDER BY id DESC").first('actor');
    expect(last).toBe(id);
  });

  it('dos a la vez con el mismo enlace: entra uno', async () => {
    const id = await person('a.la.vez');
    const { token } = await link(id);
    const rs = await Promise.all(Array.from({ length: 6 }, () => enter(token)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401, 401, 401, 401, 401]);
    expect(await expiries(id)).toHaveLength(1);
  });

  it('inventado, mal escrito, usado, vencido, anulado o de alguien dado de baja: exactamente la misma respuesta', async () => {
    const id = await person('respuestas');
    const used = await link(id);
    await enter(used.token);
    const answers = [await enter(used.token), await enter(`ve_${'x'.repeat(43)}`), await enter('hola'), await enter(''), await enter(undefined), await enter({ a: 1 })];
    const expired = await link(id);
    await env.DB.prepare('UPDATE operator_links SET expires_at = ?2 WHERE operator_id = ?1').bind(id, Date.now() - 1).run();
    answers.push(await enter(expired.token));
    const replaced = await link(id);
    await link(id);
    answers.push(await enter(replaced.token));
    const gone = await person('se.fue');
    const orphan = await link(gone);
    // Aunque quedara la fila: lo que manda es que la persona esté de alta.
    await env.DB.prepare('UPDATE operators SET disabled_at = 1 WHERE id = ?1').bind(gone).run();
    answers.push(await enter(orphan.token));
    for (const a of answers) {
      expect(a.status).toBe(401);
      expect(a.data).toEqual({ error: { code: 'enlace_invalido', message: 'Este enlace ya se usó o venció. Pídale otro a su supervisor.' } });
    }
    const failed = await env.DB.prepare("SELECT DISTINCT actor, subject, detail FROM audit WHERE action = 'sesion.enlace_fallido'").all();
    expect(failed.results).toEqual([{ actor: 'desconocido', subject: null, detail: null }]);
  });

  it('si la base falla a la mitad, el enlace no se gasta', async () => {
    const id = await person('a.medias');
    const { token } = await link(id);
    await env.DB.prepare("CREATE TRIGGER falla BEFORE INSERT ON audit WHEN NEW.action = 'sesion.enlace' BEGIN SELECT RAISE(ABORT, 'se cayó'); END").run();
    try {
      expect((await enter(token)).status).toBe(500);
    } finally {
      await env.DB.prepare('DROP TRIGGER falla').run();
    }
    expect(await expiries(id)).toEqual([]);
    expect((await enter(token)).status).toBe(200);
  });

  it('el valor no queda en la base, y no sirve como ficha de sesión', async () => {
    const id = await person('huella');
    const l = await link(id);
    const dump = JSON.stringify((await env.DB.batch([env.DB.prepare('SELECT * FROM operator_links'), env.DB.prepare('SELECT * FROM audit')])).map((r) => r.results));
    expect(dump).not.toContain(l.token);
    expect(await status(l.token)).toBe(401);
    const s = await enter(l.token);
    expect(await status(s.data.token)).toBe(200);
  });

  it('comparte el límite de la puerta con la contraseña', async () => {
    const ip = newIp();
    const codes: number[] = [];
    await freshMinute();
    for (let i = 0; i < 24; i++) codes.push((i % 2 ? await api('/api/sesion/enlace', { ip, body: { token: 'x' } }) : await api('/api/sesion', { ip, body: { user: `p${i}00` } })).status);
    expect(codes.slice(0, 20).every((c) => c === 401)).toBe(true);
    expect(codes.slice(20)).toContain(429);
  });
});

describe('enlace que sirve siempre', () => {
  it('entra en cualquier equipo, las veces que sea, hasta que se cambia; los equipos recordados siguen', async () => {
    const id = await person('demo');
    const l = await link(id, true);
    expect(l.expiresAt).toBeNull();
    const [a, b] = await Promise.all([enter(l.token), enter(l.token)]);
    const c = await enter(l.token);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect(new Set([a.data.token, b.data.token, c.data.token]).size).toBe(3);
    await cleanUp(env, Date.now() + 100 * DAY);
    expect((await enter(l.token)).status).toBe(200);

    const next = await link(id);
    expect((await enter(l.token)).error?.code).toBe('enlace_invalido');
    expect(await status(a.data.token)).toBe(200);
    expect((await enter(next.token)).status).toBe(200);
  });

  it('nunca para un supervisor, ni aunque la fila aparezca en la base', async () => {
    const id = await person('otra.jefa', 'supervisor');
    const kept = await link(id);
    const r = await api(`/api/asesores/${id}/enlace`, { token: boss.token, body: { always: true } });
    expect(r.status).toBe(400);
    expect(r.error?.code).toBe('enlace_de_supervisor');
    // El rechazo no le anula el que tenía.
    expect((await row(id)).link).toBe('pendiente');
    await env.DB.prepare('UPDATE operator_links SET expires_at = NULL WHERE operator_id = ?1').bind(id).run();
    expect((await enter(kept.token)).status).toBe(401);
    expect((await row(id)).link).toBeNull();
  });
});

describe('equipo recordado', () => {
  it('recuerda al entrar con contraseña y al instalar solo si se pide', async () => {
    expect(boss.remembered).toBe(true);
    expect(daysLeft(boss.expiresAt)).toBeCloseTo(400, 1);
    const plain = await newOperator(boss, 'con.clave');
    expect(plain.remembered).toBe(false);
    expect(daysLeft(plain.expiresAt)).toBeCloseTo(0.5, 1);
    for (const remember of ['si', 1, false]) {
      const r = await api<Login>('/api/sesion', { body: { user: 'con.clave', key: await key('con.clave'), remember } });
      expect(r.data.remembered).toBe(false);
    }
    const kept = await api<Login>('/api/sesion', { body: { user: 'con.clave', key: await key('con.clave'), remember: true } });
    expect(kept.data.remembered).toBe(true);
    expect(daysLeft(kept.data.expiresAt)).toBeCloseTo(400, 1);
  });

  it('se alarga sola al usarse, y como mucho una vez al día', async () => {
    const id = await person('constante');
    const { token } = await device(id);
    const fresh = Date.now() + 399.5 * DAY;
    await setExpiry(id, fresh);
    expect((await api<Login>('/api/sesion', { token })).data.expiresAt).toBe(fresh);
    expect(await expiries(id)).toEqual([fresh]);

    // Casi un año sin usarla: todavía entra y vuelve a tener 400 días.
    await setExpiry(id, Date.now() + DAY);
    const seen = (await api<Login>('/api/sesion', { token })).data.expiresAt;
    expect(daysLeft(seen)).toBeCloseTo(400, 1);
    expect(await expiries(id)).toEqual([seen]);
    await api('/api/pendientes', { token });
    expect(await expiries(id)).toEqual([seen]);
  });

  it('muchos pedidos juntos la escriben una sola vez', async () => {
    const id = await person('de.golpe');
    const { token } = await device(id);
    await setExpiry(id, Date.now() + 300 * DAY);
    await env.DB.batch([env.DB.prepare('CREATE TABLE escrituras (n INTEGER)'), env.DB.prepare('CREATE TRIGGER cuenta AFTER UPDATE ON operator_sessions BEGIN INSERT INTO escrituras VALUES (1); END')]);
    try {
      const rs = await Promise.all(Array.from({ length: 12 }, () => api('/api/sesion', { token })));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM escrituras').first('n')).toBe(1);
    } finally {
      await env.DB.batch([env.DB.prepare('DROP TRIGGER cuenta'), env.DB.prepare('DROP TABLE escrituras')]);
    }
  });

  it('si no se puede alargar en este momento, igual deja trabajar', async () => {
    const id = await person('sin.escritura');
    const { token } = await device(id);
    await setExpiry(id, Date.now() + 10 * DAY);
    await env.DB.prepare("CREATE TRIGGER falla BEFORE UPDATE ON operator_sessions BEGIN SELECT RAISE(ABORT, 'se cayó'); END").run();
    try {
      expect(daysLeft((await api<Login>('/api/sesion', { token })).data.expiresAt)).toBeCloseTo(10, 1);
    } finally {
      await env.DB.prepare('DROP TRIGGER falla').run();
    }
  });

  it('abandonada hasta vencer no revive, y una sesión corriente no se alarga', async () => {
    const id = await person('abandonada');
    const { token } = await device(id);
    await setExpiry(id, Date.now() - 1);
    expect(await status(token)).toBe(401);
    expect((await row(id)).devices).toBe(0);
    const plain = await newOperator(boss, 'corriente');
    const soon = Date.now() + 60_000;
    await setExpiry(plain.operator.id, soon);
    expect((await api<Login>('/api/sesion', { token: plain.token })).data.expiresAt).toBe(soon);
  });

  it('abre la consola en vivo como cualquier sesión', async () => {
    const s = await operatorScreen((await device(await person('en.vivo'))).token);
    await s.until('bienvenida');
  });
});

describe('persona sin contraseña', () => {
  it('con contraseña no entra nunca, y se responde y se cuenta igual que a cualquiera', async () => {
    const id = await person('sin.clave');
    expect(await env.DB.prepare('SELECT key_hash FROM operators WHERE id = ?1').bind(id).first('key_hash')).toBe('');
    const nobody = await api('/api/sesion', { body: { user: 'no.existe', key: await key('') } });
    for (const given of [undefined, '', await key('')]) {
      const r = await api('/api/sesion', { body: { user: 'sin.clave', key: given } });
      expect(r.status).toBe(401);
      expect(r.data).toEqual(nobody.data);
    }
    const ip = newIp();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await api('/api/sesion', { ip, body: { user: 'sin.clave', key: await key('x') } })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('una clave que llega mal sigue sin crear a nadie, y para instalar hace falta', async () => {
    for (const bad of ['corta', '', null, 7]) {
      const r = await api('/api/asesores', { token: boss.token, body: { user: 'mal.hecho', name: 'Ana Prueba', title: 'Asesora', role: 'asesor', key: bad } });
      expect(r.status).toBe(400);
    }
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM operators WHERE user = 'mal.hecho'").first('n')).toBe(0);
    expect(() => readOperator({ user: 'jefa', name: 'Jefa Prueba', title: 'Supervisora' })).toThrow('La clave no llegó bien');
  });
});

describe('quién puede y a quién', () => {
  it('solo un supervisor crea enlaces y cierra equipos', async () => {
    const id = await person('protegida');
    const agent = await device(await person('curiosa'));
    const k = await newKiosk(boss);
    for (const [token, code] of [[agent.token, 403], [k.token, 403], [undefined, 401]] as const) {
      const auth = token ? { token } : {};
      expect((await api(`/api/asesores/${id}/enlace`, { ...auth, body: {} })).status).toBe(code);
      expect((await api(`/api/asesores/${id}/equipos`, { ...auth, method: 'DELETE' })).status).toBe(code);
    }
    expect((await row(id)).link).toBeNull();
  });

  it('alguien que no existe o de baja: 404', async () => {
    const gone = await person('ausente');
    await api(`/api/asesores/${gone}`, { method: 'DELETE', token: boss.token });
    for (const id of [gone, crypto.randomUUID()]) {
      expect((await api(`/api/asesores/${id}/enlace`, { token: boss.token, body: {} })).status).toBe(404);
      expect((await api(`/api/asesores/${id}/enlace`, { token: boss.token, body: { always: true } })).status).toBe(404);
      expect((await api(`/api/asesores/${id}/equipos`, { token: boss.token, method: 'DELETE' })).status).toBe(404);
    }
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM operator_links WHERE operator_id = ?1').bind(gone).first('n')).toBe(0);
  });

  it('un supervisor se hace un enlace para agregar otro equipo suyo', async () => {
    const other = await device(boss.operator.id);
    expect(other).toMatchObject({ role: 'supervisor', operator: boss.operator, remembered: true });
    expect(await status(boss.token)).toBe(200);
  });

  it('la bitácora dice quién hizo cada enlace, para quién y de qué tipo', async () => {
    const id = await person('anotada');
    await link(id);
    await link(id, true);
    const { results } = await env.DB.prepare("SELECT actor, detail FROM audit WHERE action = 'asesor.enlace' AND subject = ?1 ORDER BY id").bind(id).all();
    expect(results).toEqual([{ actor: boss.operator.id, detail: 'una_vez' }, { actor: boss.operator.id, detail: 'siempre' }]);
  });
});

describe('cerrar en todos sus equipos', () => {
  it('corta las sesiones, la pantalla abierta, los boletos y los enlaces de esa persona, y de nadie más', async () => {
    const id = await person('robada');
    const other = await device(await person('vecina'));
    const [a, b] = [await device(id), await device(id)];
    const always = await link(id, true);
    const s = await operatorScreen(a.token);
    await s.until('bienvenida');
    const kept = await ticketFor(b.token);
    const r = await api(`/api/asesores/${id}/equipos`, { method: 'DELETE', token: boss.token });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ closed: 2 });
    expect((await s.untilClosed()).code).toBe(4003);
    expect((await upgrade(kept)).status).toBe(401);
    expect([await status(a.token), await status(b.token), await status(other.token)]).toEqual([401, 401, 200]);
    expect((await enter(always.token)).status).toBe(401);
    expect(await audits()).toContain('asesor.cerrar_equipos');
    // Sigue de alta: con otro enlace vuelve a entrar.
    expect(await status((await device(id)).token)).toBe(200);
  });

  it('repetirlo también corta una pantalla que quedó abierta', async () => {
    const id = await person('a.repetir');
    const s = await operatorScreen((await device(id)).token);
    await s.until('bienvenida');
    // Como si el primer intento se hubiera cortado entre la base y el hub.
    await env.DB.prepare('DELETE FROM operator_sessions WHERE operator_id = ?1').bind(id).run();
    expect((await api(`/api/asesores/${id}/equipos`, { method: 'DELETE', token: boss.token })).data).toEqual({ closed: 0 });
    expect((await s.untilClosed()).code).toBe(4003);
  });

  it('un boleto que venía en camino cuando se cerró la sesión tampoco abre', async () => {
    const id = await person('en.camino');
    const [a, b] = [await device(id), await device(id)];
    // El pedido ya había pasado la revisión y le llega al hub después del cierre.
    const ticket = async (l: Login) => (await hub().issueTicket({ role: 'asesor', info: l.operator, sid: await sha256(l.token), expiresAt: l.expiresAt }))!;
    expect((await api('/api/sesion', { method: 'DELETE', token: a.token })).status).toBe(200);
    expect((await upgrade(await ticket(a))).status).toBe(401);
    const kept = await upgrade(await ticket(b));
    expect(kept.status).toBe(101);
    kept.webSocket!.accept();
    await api(`/api/asesores/${id}/equipos`, { method: 'DELETE', token: boss.token });
    expect((await upgrade(await ticket(b))).status).toBe(401);
  });

  it('sobre uno mismo conserva el que está usando y cierra los demás', async () => {
    const lost = await device(boss.operator.id);
    const mine = await device(boss.operator.id);
    const pending = await link(boss.operator.id);
    const lostTicket = await ticketFor(lost.token);
    const s = await operatorScreen(mine.token);
    await s.until('bienvenida');
    const { closed } = (await api<{ closed: number }>(`/api/asesores/${boss.operator.id}/equipos`, { method: 'DELETE', token: mine.token })).data;
    expect(closed).toBeGreaterThanOrEqual(2);
    expect([await status(lost.token), await status(boss.token), await status(mine.token)]).toEqual([401, 401, 200]);
    expect((await upgrade(lostTicket)).status).toBe(401);
    expect((await enter(pending.token)).status).toBe(401);
    expect(s.closed).toBeNull();
    boss = mine;
    expect((await row(boss.operator.id)).devices).toBe(1);
  });
});

describe('dar de baja y volver a crear', () => {
  it('no revive sesiones ni enlaces viejos', async () => {
    const id = await person('regresa');
    const old = await device(id);
    const always = await link(id, true);
    await api(`/api/asesores/${id}`, { method: 'DELETE', token: boss.token });
    expect([await status(old.token), (await enter(always.token)).status]).toEqual([401, 401]);
    expect(await env.DB.prepare('SELECT (SELECT COUNT(*) FROM operator_sessions WHERE operator_id = ?1) + (SELECT COUNT(*) FROM operator_links WHERE operator_id = ?1) AS n').bind(id).first('n')).toBe(0);
    // Una entrada que terminó de guardarse justo después de la baja.
    await env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at, remembered) VALUES (?1, ?2, 0, ?3, 1)').bind('tardia', id, Date.now() + DAY).run();
    expect(await person('regresa')).toBe(id);
    expect([await status(old.token), (await enter(always.token)).status]).toEqual([401, 401]);
    expect(await expiries(id)).toEqual([]);
    expect(await row(id)).toMatchObject({ devices: 0, link: null });
  });

  it('un usuario ocupado no le cierra nada a quien ya lo tiene', async () => {
    const id = await person('ocupada');
    const { token } = await device(id);
    await link(id);
    expect((await api('/api/asesores', { token: boss.token, body: { user: 'ocupada', name: 'Otra', title: 'Asesora', role: 'asesor' } })).error?.code).toBe('usuario_ocupado');
    expect(await status(token)).toBe(200);
    expect((await row(id)).link).toBe('pendiente');
  });
});

describe('lo que ve el supervisor', () => {
  it('cuántos equipos recuerda cada quien y qué enlace tiene', async () => {
    const id = await person('a.la.vista');
    expect(await row(id)).toEqual({ id, user: 'a.la.vista', name: 'Ana Prueba', title: 'Asesora', role: 'asesor', createdAt: expect.any(Number), devices: 0, link: null, linkExpiresAt: null });
    const l = await link(id);
    expect(await row(id)).toMatchObject({ devices: 0, link: 'pendiente', linkExpiresAt: l.expiresAt });
    await enter(l.token);
    expect(await row(id)).toMatchObject({ devices: 1, link: null, linkExpiresAt: null });
    await link(id, true);
    expect(await row(id)).toMatchObject({ devices: 1, link: 'siempre', linkExpiresAt: null });
    // Una sesión de 12 horas no es un equipo recordado.
    expect((await row((await newOperator(boss, 'solo.pestana')).operator.id)).devices).toBe(0);
  });

  it('la limpieza borra los enlaces de una vez usados o vencidos, y nada más', async () => {
    const ids = [await person('usada'), await person('vencida'), await person('pendiente'), await person('eterna')];
    await enter((await link(ids[0]!)).token);
    await link(ids[1]!);
    await env.DB.prepare('UPDATE operator_links SET expires_at = 1 WHERE operator_id = ?1').bind(ids[1]).run();
    await link(ids[2]!);
    await link(ids[3]!, true);
    await cleanUp(env);
    const { results } = await env.DB.prepare('SELECT operator_id AS id FROM operator_links').all<{ id: string }>();
    const left = results.map((r) => r.id);
    expect(ids.map((id) => left.includes(id))).toEqual([false, false, true, true]);
    expect(await expiries(ids[0]!)).toHaveLength(1);
  });
});
