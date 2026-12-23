import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { closeDevices, createOperator, newLink, removeOperator, type Login, type Role } from '../src/auth.ts';
import { randomToken, sha256 } from '../src/crypto.ts';
import readme from '../../../README.md?raw';
import { api, asCaller, audits, freshMinute, hub, installSupervisor, key, kioskScreen, newKiosk, operatorScreen, ticketFor, toCall, upgrade } from './kit.ts';

/** Quién puede entrar, quién puede sacar a quién, y que nunca se queden todos afuera sin saberlo. */

const HOUR = 60 * 60_000;
let n = 0;

/** Una fila puesta a mano, sin contraseña, como los primeros usuarios de una instalación. */
async function person(role: Role = 'supervisor', user = `persona${++n}`): Promise<string> {
  await env.DB.prepare("INSERT INTO operators (id, user, name, title, role, key_hash, created_at) VALUES (?1, ?1, 'Ana Prueba', 'Atención', ?2, '', 1)").bind(user, role).run();
  return user;
}
async function handmadeLink(id: string): Promise<string> {
  const token = randomToken('ve_');
  await env.DB.prepare('INSERT INTO operator_links (token_hash, operator_id, created_at, expires_at) VALUES (?1, ?2, 1, ?3)').bind(await sha256(token), id, Date.now() + HOUR).run();
  return token;
}
const enter = (token: string) => api<Login>('/api/sesion/enlace', { body: { token } });
const device = async (id: string): Promise<Login> => (await enter(await handmadeLink(id))).data;
const me = (token: string) => api<{ last?: boolean }>('/api/sesion', { token });
const leave = (token: string, query = '') => api(`/api/sesion${query}`, { method: 'DELETE', token });
const count = async (sql: string, ...bound: unknown[]) => (await env.DB.prepare(sql).bind(...bound).first<number>('n'))!;
const sessionsOf = (id: string) => count('SELECT COUNT(*) AS n FROM operator_sessions WHERE operator_id = ?1', id);

beforeEach(async () => {
  await env.DB.batch(['operator_sessions', 'operator_links', 'operators', 'audit'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});

describe('la última puerta', () => {
  it('la única supervisora sin contraseña no se queda afuera sin saberlo', async () => {
    const boss = await device(await person());
    expect((await me(boss.token)).data.last).toBe(true);
    const s = await operatorScreen(boss.token);
    await s.until('bienvenida');

    const r = await leave(boss.token);
    expect([r.status, r.error?.code]).toEqual([409, 'ultima_puerta']);
    // No se cerró nada: ni la sesión, ni la pantalla, ni quedó anotado que salió.
    expect((await me(boss.token)).status).toBe(200);
    expect(s.closed).toBeNull();
    expect(await audits()).not.toContain('sesion.cerrar');

    expect((await leave(boss.token, '?aun=1')).status).toBe(200);
    expect((await me(boss.token)).status).toBe(401);
    expect((await s.untilClosed()).code).toBe(4003);
    expect(await audits()).toContain('sesion.cerrar');
  });

  it('deja salir si a algún supervisor le queda cómo entrar', async () => {
    const other = await person();
    const doors: Record<string, () => Promise<unknown>> = {
      'un enlace suyo sin usar': () => handmadeLink('jefa'),
      'otro equipo suyo': () => device('jefa'),
      'contraseña propia': () => env.DB.prepare("UPDATE operators SET key_hash = 'x' WHERE id = 'jefa'").run(),
      'otra supervisora con enlace': () => handmadeLink(other),
      'otra supervisora con un equipo': () => device(other),
      'otra supervisora con contraseña': () => env.DB.prepare("UPDATE operators SET key_hash = 'x' WHERE id = ?1").bind(other).run(),
    };
    for (const [why, open] of Object.entries(doors)) {
      const boss = await device(await person('supervisor', 'jefa'));
      await open();
      expect((await me(boss.token)).data, why).not.toHaveProperty('last');
      expect((await leave(boss.token)).status, why).toBe(200);
      await env.DB.batch([env.DB.prepare('DELETE FROM operator_sessions'), env.DB.prepare('DELETE FROM operator_links'), env.DB.prepare("DELETE FROM operators WHERE id = 'jefa'"), env.DB.prepare("UPDATE operators SET key_hash = ''")]);
    }
  });

  it('no cuenta lo que no sirve para volver: vencido, usado, de baja, de asesor o sin recordar', async () => {
    const boss = await device(await person());
    const [gone, other, agent] = [await person(), await person(), await person('asesor')];
    await device(agent);
    await handmadeLink(agent);
    await device(gone);
    await env.DB.prepare("UPDATE operators SET disabled_at = 1, key_hash = 'x' WHERE id = ?1").bind(gone).run();
    await device(other); // Deja también un enlace usado.
    await env.DB.prepare('UPDATE operator_sessions SET expires_at = 1 WHERE operator_id = ?1').bind(other).run();
    await handmadeLink(other);
    await env.DB.prepare('UPDATE operator_links SET expires_at = 1 WHERE operator_id = ?1 AND used_at IS NULL').bind(other).run();
    await env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at) VALUES (?1, ?2, 1, ?3)').bind('pestana', other, Date.now() + HOUR).run();
    expect((await me(boss.token)).data.last).toBe(true);
    expect((await leave(boss.token)).status).toBe(409);
  });

  it('si las dos últimas salen a la vez, sale una', async () => {
    const [a, b] = [await device(await person()), await device(await person())];
    const rs = await Promise.all([leave(a.token), leave(b.token)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('un asesor sale siempre, aunque no quede nadie', async () => {
    const agent = await device(await person('asesor'));
    expect((await me(agent.token)).data).not.toHaveProperty('last');
    expect((await leave(agent.token)).status).toBe(200);
  });

  it('la salida corta del README funciona tal como está escrita', async () => {
    await person('supervisor', 'su-usuario');
    const sql = readme.split('## Si nadie puede entrar')[1]!.match(/INSERT INTO operator_links[^;]+/)![0];
    const token = randomToken('ve_');
    await env.DB.prepare(sql.replace('LA_HUELLA', await sha256(token))).run();
    const r = await enter(token);
    expect(r.data).toMatchObject({ role: 'supervisor', operator: { id: 'su-usuario' } });
    expect((await enter(token)).status).toBe(401);
  });
});

describe('lo que escribe un supervisor', () => {
  const newcomer = { user: 'colada', name: 'Ana Prueba', title: 'Supervisora', key: '' };

  it('no vale si le cerraron la sesión, venció, o dejó de ser supervisor mientras su pedido venía en camino', async () => {
    const [boss, id] = [await person(), await person('asesor')];
    const kept = await handmadeLink(id);
    await env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at, remembered) VALUES (?1, ?2, 1, ?3, 1)').bind('de-otro', id, Date.now() + HOUR).run();
    const lost = [
      'DELETE FROM operator_sessions WHERE operator_id = ?1',
      'UPDATE operator_sessions SET expires_at = 1 WHERE operator_id = ?1',
      'UPDATE operators SET disabled_at = 1 WHERE id = ?1',
      "UPDATE operators SET disabled_at = NULL, role = 'asesor' WHERE id = ?1",
    ];
    for (const sql of lost) {
      const by = await asCaller((await device(boss)).token).catch(() => null);
      expect(by?.role).toBe('supervisor');
      await env.DB.prepare(sql).bind(boss).run();
      const tries = [() => createOperator(env, by!, newcomer, 'supervisor'), () => newLink(env, by!, id, false), () => closeDevices(env, by!, id), () => removeOperator(env, by!, id)];
      for (const attempt of tries) await expect(attempt(), sql).rejects.toMatchObject({ status: 401 });
      if (sql.includes('disabled_at = 1')) await env.DB.prepare('UPDATE operators SET disabled_at = NULL WHERE id = ?1').bind(boss).run();
    }
    expect(await count("SELECT COUNT(*) AS n FROM operators WHERE user = 'colada' OR (id = ?1 AND disabled_at IS NOT NULL)", id)).toBe(0);
    expect(await sessionsOf(id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM audit WHERE action LIKE 'asesor.%'")).toBe(0);
    expect((await enter(kept)).status).toBe(200);
  });

  it('dos supervisoras que se sacan una a la otra a la vez: queda una', async () => {
    for (const act of [closeDevices, removeOperator]) {
      const [a, b] = [await person(), await person()];
      const [byA, byB] = [await asCaller((await device(a)).token), await asCaller((await device(b)).token)];
      const rs = await Promise.allSettled([act(env, byA, b), act(env, byB, a)]);
      expect(rs.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await sessionsOf(a)) + (await sessionsOf(b))).toBe(1);
    }
  });

  it('hacer enlaces tiene freno por persona, no por lugar', async () => {
    const [boss, other] = [await device(await person()), await device(await person())];
    const id = await person('asesor');
    const codes: number[] = [];
    await freshMinute();
    for (let i = 0; i < 24; i++) codes.push((await api(`/api/asesores/${id}/enlace`, { token: boss.token, body: {} })).status);
    expect(codes.slice(0, 20).every((c) => c === 201)).toBe(true);
    expect(codes.slice(20)).toContain(429);
    expect((await api(`/api/asesores/${id}/enlace`, { token: other.token, body: {} })).status).toBe(201);
  });
});

describe('cerrar equipos', () => {
  it('sobre uno mismo, repetirlo también corta la pantalla que quedó abierta', async () => {
    const id = await person();
    const [stolen, mine] = [await device(id), await device(id)];
    const s = await operatorScreen(stolen.token);
    await s.until('bienvenida');
    // Como si el primer intento se hubiera cortado entre la base y el hub.
    await env.DB.prepare('DELETE FROM operator_sessions WHERE token_hash = ?1').bind(await sha256(stolen.token)).run();
    const r = await api(`/api/asesores/${id}/equipos`, { method: 'DELETE', token: mine.token });
    expect(r.data).toEqual({ closed: 0 });
    expect((await s.untilClosed()).code).toBe(4003);
  });

  it('una consola que se está conectando en ese instante no queda abierta', async () => {
    const id = await person('asesor');
    const ticket = await ticketFor((await device(id)).token);
    const status = await runInDurableObject(hub(), async (instance) => {
      const o = instance as unknown as { env: Env };
      const { env: real } = o;
      // La base alcanza a decir que la sesión sigue viva, y la orden de cerrar llega antes que esa respuesta.
      o.env = { ...real, DB: { prepare: (sql: string) => { void instance.release(`asesor:${id}`); return real.DB.prepare(sql); } } as unknown as D1Database };
      try {
        return (await instance.fetch(new Request(`https://hub.prueba/?ticket=${ticket}`))).status;
      } finally {
        o.env = real;
      }
    });
    expect(status).toBe(401);
  });

  it('a quien se quitó y se volvió a agregar le sirve su enlace enseguida', async () => {
    const [boss, id] = [await device(await person()), await person('asesor')];
    expect((await api(`/api/asesores/${id}`, { method: 'DELETE', token: boss.token })).status).toBe(200);
    expect((await api('/api/asesores', { token: boss.token, body: { user: id, name: 'Ana Prueba', title: 'Asesora', role: 'asesor' } })).status).toBe(201);
    const s = await operatorScreen((await device(id)).token);
    await s.until('bienvenida');
  });
});

describe('equipos recordados', () => {
  it('son 20 por persona: al sumar otro se olvida el que lleva más tiempo sin usarse', async () => {
    const [id, other] = [await person('asesor'), await device(await person('asesor'))];
    await env.DB.prepare("UPDATE operators SET key_hash = 'x' WHERE id = ?1").bind(id).run();
    const at = Date.now() + 100 * 24 * HOUR;
    await env.DB.batch(Array.from({ length: 20 }, (_, i) =>
      env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at, remembered) VALUES (?1, ?2, ?3, ?4, 1)').bind(`equipo${i}`, id, i, at + i)));
    // Una de 12 horas no ocupa lugar ni se borra por esto.
    await env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at) VALUES (?1, ?2, 0, ?3)').bind('pestana', id, Date.now() + HOUR).run();
    const fresh = await device(id);
    expect((await me(fresh.token)).status).toBe(200);
    const left = async () => (await env.DB.prepare('SELECT token_hash AS sid FROM operator_sessions WHERE operator_id = ?1').bind(id).all<{ sid: string }>()).results.map((r) => r.sid);
    expect(await left()).toHaveLength(21);
    expect(await left()).not.toContain('equipo0');
    expect(await left()).toEqual(expect.arrayContaining(['equipo1', 'equipo19', 'pestana']));
    expect((await me(other.token)).status).toBe(200);
  });

  it('con contraseña cuentan igual', async () => {
    const boss = await installSupervisor();
    const given = await key('clave de ana');
    const byKey = (remember: boolean) => api<Login>('/api/sesion', { body: { user: 'jefa', key: given, remember } });
    for (let i = 0; i < 22; i++) expect((await byKey(true)).status).toBe(200);
    expect((await byKey(false)).status).toBe(200);
    // Las 20 recordadas, la de instalar y la última, que duran 12 horas.
    expect(await sessionsOf(boss.operator.id)).toBe(22);
  });

  it('una consola conectada vuelve a comprobar su sesión antes de 12 horas', async () => {
    const id = await person('asesor');
    const { token } = await device(id);
    const s = await operatorScreen(token);
    await s.until('bienvenida');
    const due = () => runInDurableObject(hub(), async (_i, st) => [(st.getWebSockets(`asesor:${id}`)[0]!.deserializeAttachment() as { expiresAt: number }).expiresAt, (await st.storage.getAlarm())!]);
    for (const at of await due()) expect(at - Date.now()).toBeLessThanOrEqual(12 * HOUR);
    await runInDurableObject(hub(), (_i, st) => {
      const [ws] = st.getWebSockets(`asesor:${id}`);
      ws!.serializeAttachment({ ...(ws!.deserializeAttachment() as object), expiresAt: Date.now() - 1 });
    });
    await runDurableObjectAlarm(hub());
    expect((await s.untilClosed()).code).toBe(4002);
    await (await operatorScreen(token)).until('bienvenida');
  });
});

describe('la cuenta se abre en otro equipo a media llamada', () => {
  const ticket = (token: string, query = '') => api<{ ticket: string }>(`/api/ticket${query}`, { method: 'POST', token });
  let boss: Login;
  let id: string;
  beforeEach(async () => {
    boss = await device(await person());
    id = await person('asesor');
  });
  async function inCall() {
    const [here, there] = [await device(id), await device(id)];
    const early = await ticketFor(there.token);
    const k = await kioskScreen((await newKiosk(boss)).token);
    const a = await operatorScreen(here.token);
    await Promise.all([k.until('bienvenida'), a.until('bienvenida')]);
    await toCall(k, a);
    return { here, there, early, k, a };
  }

  it('se le dice sin quitarle la llamada a nadie, y la toma solo si lo pide', async () => {
    const { there, early, a, k } = await inCall();
    const r = await ticket(there.token);
    expect([r.status, r.error?.code]).toEqual([409, 'en_llamada']);
    // Ni con un boleto de antes de que empezara la llamada.
    expect((await upgrade(early)).status).toBe(401);
    expect(a.closed).toBeNull();

    const taken = await ticket(there.token, '?tomar=1');
    expect(taken.status).toBe(200);
    k.forget();
    const ws = await upgrade(taken.data.ticket);
    expect(ws.status).toBe(101);
    ws.webSocket!.accept();
    expect((await a.untilClosed()).code).toBe(4001);
    await k.until('llamada');
    // Ahora la llamada es de esa sesión: reconectarse ya no pregunta.
    expect((await ticket(there.token)).status).toBe(200);
  });

  it('la misma sesión la retoma sola, y al terminar cualquiera entra como siempre', async () => {
    const { here, there, a } = await inCall();
    const again = await operatorScreen(here.token);
    await again.until('llamada');
    expect((await a.untilClosed()).code).toBe(4001);
    again.send({ t: 'colgar' });
    await again.until('llamada_fin');
    await (await operatorScreen(there.token)).until('bienvenida');
  });

  it('si el equipo que atiende se cae, su lugar no lo toma otro sin preguntar', async () => {
    const { here, there, a } = await inCall();
    a.ws.close(1000);
    // El hub ya sabe que no está: la llamada queda guardada para él unos segundos.
    await expect.poll(() => runInDurableObject(hub(), (_i, s) => s.getWebSockets(`asesor:${id}`).length)).toBe(0);
    expect((await ticket(there.token)).status).toBe(409);
    await (await operatorScreen(here.token)).until('llamada');
  });
});
