import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_CUSTOMERS, normalize, type Payment } from '@ventanilla/core';
import { resolvePending, type Pending, type Receipt } from '../src/admin.ts';
import type { Login } from '../src/auth.ts';
import { D1DataPort } from '../src/data-d1.ts';
import { api, audits, hub, installSupervisor, kioskScreen, loadDemo, newKiosk, newOperator, operatorScreen, SITE, toCall, type KioskScreen, type OperatorScreen, type PairedKiosk } from './kit.ts';

let boss: Login;
let agent: Login;
let paired: PairedKiosk;
let k: KioskScreen;
let o: OperatorScreen;
let n = 0;

beforeAll(async () => {
  boss = await installSupervisor();
});
/** Cada prueba con su tótem y su asesor nuevos, y las facturas como al principio. */
beforeEach(async () => {
  await loadDemo();
  n++;
  agent = await newOperator(boss, `asesor${n}`);
  paired = await newKiosk(boss, `Tótem ${n}`);
  k = await kioskScreen(paired.token);
  o = await operatorScreen(agent.token);
  await Promise.all([k.until('bienvenida'), o.until('bienvenida')]);
  return async () => {
    await api(`/api/totems/${paired.kiosk.id}`, { method: 'DELETE', token: boss.token });
    await api(`/api/asesores/${agent.operator.id}`, { method: 'DELETE', token: boss.token });
  };
});

const status = (code: string) => env.DB.prepare('SELECT status FROM customers WHERE code = ?1').bind(code).first<string>('status');
async function charge(code: string, invoiceIds: string[]): Promise<string> {
  o.send({ t: 'abrir_cuenta', code });
  await o.until('cuenta', (m) => m.code === code);
  o.send({ t: 'cobrar', code, invoiceIds });
  const { payment } = await k.until('cobro', (m) => m.payment.state === 'esperando_tarjeta');
  return payment.id;
}

describe('la atención completa por WebSockets de verdad', () => {
  it('llega, pide una persona, paga, se reactiva el servicio y abre su recibo', async () => {
    expect(k.last('bienvenida')).toMatchObject({ company: { name: 'ASI Network', assistantName: 'Lucía' }, simulated: true, kiosk: paired.kiosk });
    const { callId } = await toCall(k, o);
    expect(k.last('llamada')).toMatchObject({ operator: agent.operator, ice: [{ urls: ['stun:stun.cloudflare.com:3478'] }] });

    k.send({ t: 'rtc', callId, signal: { kind: 'description', description: { type: 'offer', sdp: 'v=0' } } });
    expect((await o.until('rtc')).signal).toEqual({ kind: 'description', description: { type: 'offer', sdp: 'v=0' } });
    o.send({ t: 'rtc', callId, signal: { kind: 'media', audio: true, video: false } });
    expect((await k.until('rtc')).signal).toEqual({ kind: 'media', audio: true, video: false });

    o.send({ t: 'buscar', query: 'ramon mejia' });
    expect((await o.until('resultados')).hits).toEqual([{ code: '1002', name: 'Ramón Antonio Mejía Rivera', town: 'Santa Rosa de Copán', status: 'suspendido', pendingCents: 99999 }]);

    const id = await charge('1002', ['F-1002-202612']);
    expect(o.last('cuenta')!.account).toMatchObject({ phoneMasked: '•••• 4821', status: 'suspendido' });
    expect(k.last('cobro')).toMatchObject({ description: 'Factura de internet', payment: { amountCents: 99999, simulated: true } });
    k.send({ t: 'pago_avance', paymentId: id });
    await o.until('cobro', (m) => m.payment.state === 'procesando');
    k.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: '482913', last4: '4242', brand: 'VISA' } });
    const paid = (await k.until('cobro', (m) => m.payment.state === 'aprobado')).payment;
    await o.until('cuenta', (m) => m.account?.status === 'activo');
    expect(await status('1002')).toBe('activo');

    const r = await api<Receipt>(`/api/recibos/${id}?k=${paid.receiptKey}`);
    expect(r.data).toEqual({
      company: 'ASI Network', amountCents: 99999, currency: 'HNL', authCode: '482913', brand: 'VISA', last4: '4242', decidedAt: paid.decidedAt,
      customer: { code: '1002', displayName: 'Ramón M.' }, periods: ['2026-12'], simulated: true,
    });
    const refused = await Promise.all(['', '?k=', `?k=${crypto.randomUUID()}`].map((q) => api(`/api/recibos/${id}${q}`)));
    const missing = await api(`/api/recibos/${crypto.randomUUID()}?k=${paid.receiptKey}`);
    for (const x of [...refused, missing]) expect([x.status, x.data]).toEqual([404, refused[0]!.data]);
    expect(JSON.stringify((await env.DB.prepare('SELECT * FROM payments').all()).results)).not.toContain(paid.receiptKey!);

    o.send({ t: 'colgar' });
    await k.until('llamada_fin');
    expect(await audits()).toEqual(expect.arrayContaining(['llamada.atender', 'cliente.buscar', 'cliente.abrir', 'cobro.crear', 'cobro.aprobado']));
  });

  it('mandar el resultado tres veces cobra una sola', async () => {
    await toCall(k, o);
    const id = await charge('2045', ['F-2045-202611']);
    for (let i = 0; i < 3; i++) k.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: `A${i}` } });
    await k.until('cobro', (m) => m.payment.state === 'aprobado');
    k.send({ t: 'calificar', stars: 5 });
    o.send({ t: 'colgar' });
    await k.until('llamada_fin');
    expect(k.got.filter((m) => m.t === 'cobro' && m.payment.state === 'aprobado')).toHaveLength(1);
    expect(await env.DB.prepare('SELECT auth_code FROM payments WHERE id = ?1').bind(id).first('auth_code')).toBe('A0');
    // Todavía debe diciembre: pagar un mes no reactiva.
    expect(await status('2045')).toBe('suspendido');
  });
});

describe('hibernación', () => {
  it('se duerme a media llamada y a medio cobro, y todo sigue donde estaba', async () => {
    const { callId } = await toCall(k, o);
    await evictDurableObject(hub());
    k.send({ t: 'rtc', callId, signal: { kind: 'candidate', candidate: null } });
    expect((await o.until('rtc')).callId).toBe(callId);

    const id = await charge('1002', ['F-1002-202612']);
    await evictDurableObject(hub());
    k.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: '1' } });
    await o.until('cobro', (m) => m.payment.state === 'aprobado');
    expect(await status('1002')).toBe('activo');

    await evictDurableObject(hub());
    o.send({ t: 'colgar' });
    expect((await k.until('llamada_fin')).reason).toBe('colgo_asesor');
    expect(k.closed).toBeNull();
    expect(o.closed).toBeNull();
  });

  it('la alarma sobrevive: el lector se apaga solo aunque el objeto haya dormido', async () => {
    await toCall(k, o);
    const id = await charge('1002', ['F-1002-202612']);
    expect(await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm())).toBeGreaterThan(Date.now());
    // Se adelanta el vencimiento en el almacén y se despierta de nuevo.
    await runInDurableObject(hub(), (_i, s) => {
      const row = s.storage.sql.exec<{ value: string }>("SELECT value FROM state WHERE key = 'payments'").one();
      const all = JSON.parse(row.value) as Record<string, Payment>;
      all[id]!.expiresAt = Date.now() - 1;
      s.storage.sql.exec("UPDATE state SET value = ? WHERE key = 'payments'", JSON.stringify(all));
    });
    await evictDurableObject(hub());
    expect(await runDurableObjectAlarm(hub())).toBe(true);
    await k.until('cobro', (m) => m.payment.state === 'vencido');
    expect(await env.DB.prepare('SELECT state FROM payments WHERE id = ?1').bind(id).first('state')).toBe('vencido');

    // El banco contestó tarde: el dinero cuenta, pero lo revisa una persona.
    k.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: 'TARDE' } });
    await k.until('cobro', (m) => m.payment.state === 'aprobado' && m.payment.needsReview === true);
    const p = await api<Pending>('/api/pendientes', { token: agent.token });
    expect(p.data.cobros).toEqual([expect.objectContaining({ id, customerCode: '1002', amountCents: 99999, authCode: 'TARDE', kiosk: paired.kiosk })]);
    expect(JSON.stringify(p.data)).not.toMatch(/nonce|receipt/i);
    expect((await api(`/api/pendientes/cobros/${id}/resolver`, { token: agent.token, body: { charged: false } })).status).toBe(200);
    expect((await api(`/api/pendientes/cobros/${id}/resolver`, { token: agent.token, body: { charged: false } })).error?.code).toBe('ya_resuelto');
    expect((await api<Pending>('/api/pendientes', { token: agent.token })).data.cobros).toEqual([]);
  });

  it('si se cae todo sin avisar, el estado no se queda creyendo que hay alguien conectado', async () => {
    await toCall(k, o);
    await evictDurableObject(hub(), { webSockets: 'close' });
    const back = await operatorScreen(agent.token);
    expect((await back.until('totems')).kiosks.find((x) => x.id === paired.kiosk.id)).toMatchObject({ online: false, session: 'llamada' });
    // La llamada se retoma con otro id en cuanto el tótem también vuelve.
    const again = await kioskScreen(paired.token);
    await Promise.all([again.until('llamada'), back.until('llamada')]);
  });
});

describe('conexiones', () => {
  it('abrir en otra pantalla cierra la anterior con 4001, y su cierre tardío no tumba a la nueva', async () => {
    const second = await kioskScreen(paired.token);
    await second.until('bienvenida');
    expect((await k.untilClosed()).code).toBe(4001);
    o.forget();
    second.send({ t: 'hola' });
    await second.until('avatar');
    expect((await o.until('totems')).kiosks.find((x) => x.id === paired.kiosk.id)).toMatchObject({ online: true, present: true });
  });

  it('contesta ping sin molestar al hub, y los mensajes raros no hacen daño', async () => {
    const pong = new Promise((yes) => k.ws.addEventListener('message', (e) => { if (e.data === 'pong') yes(true); }));
    k.ws.send('ping');
    expect(await pong).toBe(true);
    for (const raw of ['{', '[]', '{"t":"cobrar","code":"1002","invoiceIds":["x"]}', '{"t":"pago_resultado","paymentId":"x","outcome":{"approved":true,"last4":"4111111111111111"}}']) {
      k.forget();
      k.ws.send(raw);
      expect((await k.until('error')).code).toBe('mensaje_invalido');
    }
  });

  it('un tótem que grita sin parar se frena y uno que inunda se desconecta', async () => {
    k.send({ t: 'hola' });
    await k.until('avatar');
    for (let i = 0; i < 12; i++) k.send({ t: 'dice', text: 'hola' });
    expect((await k.until('error')).message).toContain('Un momento');
    for (let i = 0; i < 400; i++) if (!k.closed) try { k.send({ t: 'silencio' }); } catch { break; }
    expect((await k.untilClosed()).code).toBe(1008);
  });

  it('cuando toca comprobar la sesión otra vez se corta la consola para que vuelva, pero no a media llamada', async () => {
    await toCall(k, o);
    const expire = () => runInDurableObject(hub(), (_i, s) => {
      for (const ws of s.getWebSockets(`asesor:${agent.operator.id}`)) ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), expiresAt: Date.now() - 1 });
    });
    await expire();
    await runDurableObjectAlarm(hub());
    expect(o.closed).toBeNull();
    o.send({ t: 'colgar' });
    await o.until('llamada_fin');
    await runDurableObjectAlarm(hub());
    // 4002 y no 4003: la consola pide otro boleto sola, y ahí se sabe si la sesión sigue viva.
    expect((await o.untilClosed()).code).toBe(4002);
    await (await operatorScreen(agent.token)).until('bienvenida');
    await env.DB.prepare('DELETE FROM operator_sessions WHERE operator_id = ?1').bind(agent.operator.id).run();
    expect((await api('/api/ticket', { method: 'POST', token: agent.token })).status).toBe(401);
  });

  it('si a una oficina se le va la luz, no queda un cliente fantasma ni un asesor fantasma', async () => {
    const age = (peer: string, ms: number) => runInDurableObject(hub(), (_i, s) => {
      for (const ws of s.getWebSockets(peer)) ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), openedAt: Date.now() - ms });
    });
    await toCall(k, o);
    // En llamada se revisa cada 10 segundos.
    expect((await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm()))! - Date.now()).toBeLessThanOrEqual(10_000);
    // Se adelanta el reloj de las dos conexiones; el objeto despierta sin memoria de haberlas oído.
    await age(`totem:${paired.kiosk.id}`, 60_000);
    await age(`asesor:${agent.operator.id}`, 30_000);
    await evictDurableObject(hub());
    expect(await runDurableObjectAlarm(hub())).toBe(true);
    expect((await k.untilClosed()).code).toBe(4000);
    expect((await o.until('totems', (m) => m.kiosks.some((x) => x.id === paired.kiosk.id && !x.online))).t).toBe('totems');
    expect(o.closed).toBeNull();

    // El tótem vuelve; ahora el que desaparece es el asesor, y el cliente recupera su lugar.
    const back = await kioskScreen(paired.token);
    await back.until('llamada');
    await age(`asesor:${agent.operator.id}`, 40_000);
    await evictDurableObject(hub());
    back.send({ t: 'presencia', present: true });
    expect((await o.untilClosed()).code).toBe(4000);
    const at = await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm());
    expect(at! - Date.now()).toBeLessThanOrEqual(15_000);
  });

  it('con la oficina quieta, un tótem sin luz deja de salir como conectado', async () => {
    const age = () => runInDurableObject(hub(), (_i, s) => {
      for (const ws of s.getWebSockets(`totem:${paired.kiosk.id}`)) ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), openedAt: Date.now() - 3_600_000 });
    });
    // Nadie enfrente y un asesor mirando: se revisa sola cada 5 minutos.
    const at = await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm());
    expect(at! - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    await age();
    await evictDurableObject(hub());
    const list = await api<{ totems: { id: string; online: boolean }[] }>('/api/totems', { token: boss.token });
    expect(list.data.totems.find((t) => t.id === paired.kiosk.id)?.online).toBe(false);
    expect((await k.untilClosed()).code).toBe(4000);
  });

  it('sin llamada, un asesor con la pestaña escondida no pierde la conexión por callar un minuto', async () => {
    k.send({ t: 'hola' });
    await k.until('avatar');
    for (const [ms, code] of [[60_000, undefined], [140_000, 4000]] as const) {
      await runInDurableObject(hub(), (_i, s) => {
        for (const ws of s.getWebSockets(`asesor:${agent.operator.id}`)) ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), openedAt: Date.now() - ms });
      });
      await evictDurableObject(hub());
      await runDurableObjectAlarm(hub());
      expect((code ? await o.untilClosed() : o.closed)?.code).toBe(code);
    }
  });

  it('un ping reciente basta para saber que alguien sigue ahí', async () => {
    k.send({ t: 'hola' });
    await k.until('avatar');
    k.ws.send('ping');
    await new Promise((r) => setTimeout(r, 50));
    await runInDurableObject(hub(), (_i, s) => {
      for (const ws of s.getWebSockets()) ws.serializeAttachment({ ...(ws.deserializeAttachment() as object), openedAt: 0 });
    });
    await evictDurableObject(hub());
    await runDurableObjectAlarm(hub());
    expect(k.closed).toBeNull();
    // El asesor nunca mandó ping y su conexión es "de 1970".
    expect((await o.untilClosed()).code).toBe(4000);
  });

  it('con el lector encendido no se borra ni se cambia el tótem', async () => {
    await toCall(k, o);
    const id = await charge('1002', ['F-1002-202612']);
    expect((await api(`/api/totems/${paired.kiosk.id}`, { method: 'DELETE', token: boss.token })).error?.code).toBe('cobro_en_curso');
    expect((await api(`/api/totems/${paired.kiosk.id}/puente`, { method: 'POST', token: boss.token })).error?.code).toBe('cobro_en_curso');
    const c = await api<{ code: string }>(`/api/totems/${paired.kiosk.id}/codigo`, { method: 'POST', token: boss.token });
    expect((await api('/api/totems/vincular', { body: { code: c.data.code } })).error?.code).toBe('cobro_en_curso');
    o.send({ t: 'cancelar_cobro', paymentId: id });
    await k.until('cobro', (m) => m.payment.state === 'cancelado');
    // El código no se gastó en el intento.
    expect((await api('/api/totems/vincular', { body: { code: c.data.code } })).status).toBe(200);
  });
});

describe('pendientes', () => {
  it('la llamada pedida y la falla reportada llegan a la lista del asesor', async () => {
    k.send({ t: 'hola' });
    await k.until('avatar');
    k.send({ t: 'toca', id: 'que_me_llamen' });
    await k.until('avatar', (m) => m.say.view.kind === 'teclado');
    k.send({ t: 'toca', id: 'telefono', value: '99990000' });
    await k.until('avatar', (m) => m.say.text.includes('9999-0000'));
    k.send({ t: 'toca', id: 'sin_servicio' });
    await k.until('avatar', (m) => m.say.view.kind === 'teclado' && m.say.view.what === 'codigo');
    k.send({ t: 'toca', id: 'codigo', value: '3310' });
    await k.until('avatar', (m) => m.say.text.includes('falla'));
    k.send({ t: 'toca', id: 'si' });
    await k.until('avatar', (m) => m.say.text.includes('reportada'));
    const p = (await api<Pending>('/api/pendientes', { token: agent.token })).data;
    expect(p.llamadas).toEqual([{ id: expect.any(String), at: expect.any(Number), phone: '99990000', customerCode: null, reason: 'que_me_llamen', kiosk: paired.kiosk }]);
    expect(p.fallas).toEqual([{ id: expect.any(String), at: expect.any(Number), customerCode: '3310', customerName: 'José Santos Alvarado Ramos', kiosk: paired.kiosk }]);
    expect((await api(`/api/pendientes/llamadas/${p.llamadas[0]!.id}/resolver`, { method: 'POST', token: agent.token })).status).toBe(200);
    expect((await api('/api/pendientes/constructor/x/resolver', { method: 'POST', token: agent.token })).status).toBe(404);
  });
});

describe('la lista de pendientes', () => {
  it('trae los 200 más viejos y dice cuántos hay de verdad', async () => {
    await env.DB.prepare("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 203) INSERT INTO callbacks (id, at, kiosk_id, phone, reason) SELECT 'muchas-' || i, i, 'k', '99990000', 'saldo' FROM n").run();
    const p = (await api<Pending>('/api/pendientes', { token: agent.token })).data;
    expect(p.llamadas).toHaveLength(200);
    expect(p.llamadas[0]!.id).toBe('muchas-1');
    expect(p.total).toEqual({ llamadas: 203, fallas: p.fallas.length, cobros: 0 });
    await env.DB.prepare("DELETE FROM callbacks WHERE id LIKE 'muchas-%'").run();
  });

  it('si el hub no se enteró de la revisión, el cobro vuelve a la lista y se puede repetir', async () => {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO payments (id, session_id, kiosk_id, customer_code, amount_cents, currency, state, requested_by, created_at, expires_at, nonce, simulated, needs_review) VALUES (?1, 's', 'k', '1002', 1, 'HNL', 'vencido', 'avatar', 1, 2, 'n', 0, 1)").bind(id).run();
    const told: unknown[][] = [];
    let down = true;
    const reviewed = async (...a: unknown[]) => {
      if (down) throw new Error('el objeto se reinició');
      told.push(a);
    };
    const e = { ...env, HUB: { getByName: () => ({ reviewed }) } } as unknown as Env;
    const row = () => env.DB.prepare('SELECT needs_review, reviewed_by FROM payments WHERE id = ?1').bind(id).first();
    await expect(resolvePending(e, 'ana', 'cobros', id, true)).rejects.toThrow('se reinició');
    expect(await row()).toEqual({ needs_review: 1, reviewed_by: null });
    down = false;
    await resolvePending(e, 'ana', 'cobros', id, true);
    expect(told).toEqual([[id, true, 'ana']]);
    expect(await row()).toEqual({ needs_review: 0, reviewed_by: 'ana' });
    await expect(resolvePending(e, 'eva', 'cobros', id, false)).rejects.toThrow('Alguien más ya lo resolvió');
  });
});

describe('la base guarda la respuesta de Pendientes, pero la confirmación se pierde', () => {
  /** Las primeras `lost` escrituras de la revisión se guardan y aun así fallan. */
  const flaky = (lost: number, told: unknown[][]): Env => {
    const DB = {
      prepare: (sql: string) => {
        const real = env.DB.prepare(sql);
        if (!sql.includes('needs_review = 0')) return real;
        return { bind: (...a: unknown[]) => ({ run: async () => { const r = await real.bind(...a).run(); if (lost-- > 0) throw new Error('D1_ERROR: Network connection lost.'); return r; } }) };
      },
    };
    return { ...env, DB, HUB: { getByName: () => ({ reviewed: async (...a: unknown[]) => void told.push(a) }) } } as unknown as Env;
  };
  const doubtful = async () => {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO payments (id, session_id, kiosk_id, customer_code, amount_cents, currency, state, requested_by, created_at, expires_at, nonce, simulated, needs_review) VALUES (?1, 's', 'k', '1002', 1, 'HNL', 'vencido', 'avatar', 1, 2, 'n', 0, 1)").bind(id).run();
    return [id, () => env.DB.prepare('SELECT needs_review, reviewed_by FROM payments WHERE id = ?1').bind(id).first()] as const;
  };

  it('una vez: se repite y el hub se entera', async () => {
    const [id, row] = await doubtful();
    const told: unknown[][] = [];
    await resolvePending(flaky(1, told), 'ana', 'cobros', id, true);
    expect(told).toEqual([[id, true, 'ana']]);
    expect(await row()).toEqual({ needs_review: 0, reviewed_by: 'ana' });
  });

  it('dos veces: avisa del error y el cobro vuelve a la lista', async () => {
    const [id, row] = await doubtful();
    const told: unknown[][] = [];
    await expect(resolvePending(flaky(2, told), 'ana', 'cobros', id, false)).rejects.toThrow('connection lost');
    expect(told).toEqual([]);
    expect(await row()).toEqual({ needs_review: 1, reviewed_by: null });
    await env.DB.prepare('DELETE FROM payments WHERE id = ?1').bind(id).run();
  });
});

describe('D1 con las mismas reglas que el núcleo', () => {
  const data = () => new D1DataPort(env.DB);

  it('la semilla es la misma demostración del núcleo', async () => {
    for (const c of DEMO_CUSTOMERS) expect(await data().findCustomer(c.code)).toEqual(c);
  });

  it('la columna de búsqueda coincide con normalize()', async () => {
    const names = ['Íngrid Nuñez Ñañez', 'ÁÉÍÓÚÜ áéíóúü', "D'Angelo Pérez-Lara", 'Gonçalves, João / Otros.'];
    for (const [i, name] of names.entries()) await env.DB.prepare("INSERT OR REPLACE INTO customers (code, name, town) VALUES (?1, ?2, 'El Níspero')").bind(`N${i}`, name).run();
    const { results } = await env.DB.prepare("SELECT code, name, town, search FROM customers WHERE code LIKE 'N%'").all<{ code: string; name: string; town: string; search: string }>();
    for (const r of results) expect(r.search.replace(/\s+/g, ' ').trim()).toBe(normalize(`${r.code} ${r.name} ${r.town}`));
    expect((await data().searchCustomers('nuñez nispero')).map((h) => h.code)).toEqual(['N0']);
    expect((await data().searchCustomers('INTIBUCÁ')).map((h) => h.code)).toEqual(['2045']);
    expect(await data().searchCustomers("zzz' OR 'a'='a")).toEqual([]);
    expect(await data().searchCustomers('!!')).toEqual([]);
  });

  const payment = (over: Partial<Payment> = {}): Payment => ({
    id: crypto.randomUUID(), sessionId: 's', kioskId: 'k', customerCode: '1002', invoiceIds: ['F-1002-202612'], amountCents: 99999, currency: 'HNL', state: 'esperando_tarjeta',
    requestedBy: 'avatar', createdAt: 1, expiresAt: 2, nonce: 'n', simulated: true, ...over,
  });

  it('liquidar es atómico y repetirlo no cambia nada, ni siquiera a la vez', async () => {
    const p = payment();
    await data().createPayment(p);
    Object.assign(p, { state: 'aprobado', decidedAt: 5, authCode: 'X', receiptKey: 'r' });
    const rs = await Promise.all([data().settlePayment(p), data().settlePayment(p), data().settlePayment(p)]);
    expect(rs.map((r) => r.clean)).toEqual([true, true, true]);
    expect(rs[0]!.account!.status).toBe('activo');
    // Lo suspenden después por otra razón: repetir el cobro viejo no lo reactiva.
    await env.DB.prepare("UPDATE customers SET status = 'suspendido' WHERE code = '1002'").run();
    expect((await data().settlePayment(p)).account!.status).toBe('suspendido');
    // Una escritura atrasada tampoco lo devuelve a "procesando".
    await data().updatePayment({ ...p, state: 'procesando' });
    expect(await env.DB.prepare('SELECT state FROM payments WHERE id = ?1').bind(p.id).first('state')).toBe('aprobado');
  });

  it('dos cobros por la misma factura: el segundo queda por revisar', async () => {
    const [a, b] = [payment(), payment()];
    await data().createPayment(a);
    await data().createPayment(b);
    const rs = await Promise.all([data().settlePayment({ ...a, state: 'aprobado', decidedAt: 5 }), data().settlePayment({ ...b, state: 'aprobado', decidedAt: 6 })]);
    expect(rs.map((r) => r.clean).sort()).toEqual([false, true]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE id IN (?1, ?2) AND needs_review = 1').bind(a.id, b.id).first('n')).toBe(1);
  });

  it('con pinpad real, vencer con la tarjeta puesta queda por revisar', async () => {
    for (const [simulated, review] of [[false, 1], [true, 0]] as const) {
      const p = payment({ simulated });
      await data().createPayment(p);
      await data().updatePayment({ ...p, state: 'procesando' });
      await data().updatePayment({ ...p, state: 'vencido', decidedAt: 9 });
      expect(await env.DB.prepare('SELECT needs_review FROM payments WHERE id = ?1').bind(p.id).first('needs_review')).toBe(review);
    }
  });
});

it('si D1 falla justo cuando el banco aprueba, el cliente ve su pago y la factura se marca después', async () => {
  await toCall(k, o);
  const id = await charge('1002', ['F-1002-202612']);
  // Se rompe solo la escritura de facturas, como si la base no contestara.
  await env.DB.prepare("CREATE TRIGGER falla BEFORE UPDATE ON invoices BEGIN SELECT RAISE(ABORT, 'sin base'); END").run();
  k.send({ t: 'pago_resultado', paymentId: id, outcome: { approved: true, authCode: 'OK1' } });
  await k.until('cobro', (m) => m.payment.state === 'aprobado' && m.payment.needsReview === true);
  expect(await status('1002')).toBe('suspendido');

  await env.DB.prepare('DROP TRIGGER falla').run();
  await evictDurableObject(hub());
  // La base volvió, pero la factura todavía no se marca: nadie la puede cobrar otra vez.
  o.forget();
  o.send({ t: 'abrir_cuenta', code: '1002' });
  expect((await o.until('cuenta')).account).toMatchObject({ status: 'activo', invoices: expect.arrayContaining([expect.objectContaining({ id: 'F-1002-202612', status: 'pagada' })]) });
  o.send({ t: 'cobrar', code: '1002', invoiceIds: ['F-1002-202612'] });
  expect((await o.until('error')).code).toBe('factura_no_pendiente');
  const other = await newKiosk(boss, 'Tótem de al lado');
  const lucia = await kioskScreen(other.token);
  lucia.send({ t: 'toca', id: 'pagar' });
  await lucia.until('avatar', (m) => m.say.view.kind === 'teclado');
  lucia.send({ t: 'toca', id: 'codigo', value: '1002' });
  await lucia.until('avatar', (m) => m.say.text.includes('al día'));
  expect(await status('1002')).toBe('suspendido');

  await runInDurableObject(hub(), (_i, s) => { s.storage.sql.exec('UPDATE outbox SET next_at = 0'); });
  expect(await runDurableObjectAlarm(hub())).toBe(true);
  expect(await status('1002')).toBe('activo');
  expect(await env.DB.prepare('SELECT auth_code, needs_review FROM payments WHERE id = ?1').bind(id).first()).toEqual({ auth_code: 'OK1', needs_review: 1 });
  expect(await runInDurableObject(hub(), (_i, s) => s.storage.sql.exec('SELECT COUNT(*) AS n FROM outbox').one().n)).toBe(0);
});

it('la limpieza diaria borra lo vencido y nada más', async () => {
  const { cleanUp } = await import('../src/admin.ts');
  await env.DB.prepare("INSERT INTO voice_cache (hash, audio, used_on) VALUES ('viejo', x'00', 1), ('nuevo', x'00', ?1)").bind(Math.floor(Date.now() / 86_400_000)).run();
  await env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at) VALUES (?1, ?2, 0, 1)').bind('vieja', boss.operator.id).run();
  const old = Date.now() - 366 * 86_400_000;
  await env.DB.prepare("INSERT INTO callbacks (id, at, kiosk_id, phone, reason, resolved_at) VALUES ('cerrada', ?1, 'k', '99990000', 'saldo', ?1), ('abierta', ?1, 'k', '99990000', 'saldo', NULL)").bind(old).run();
  await env.DB.prepare("INSERT INTO visits (id, kiosk_id, started_at, ended_at, talked_to_person, paid_cents) VALUES ('hace-mucho', 'k', ?1, ?1, 0, 0)").bind(old).run();
  await cleanUp(env);
  expect((await env.DB.prepare("SELECT id FROM callbacks WHERE id IN ('cerrada', 'abierta')").all()).results).toEqual([{ id: 'abierta' }]);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM visits WHERE id = 'hace-mucho'").first('n')).toBe(0);
  expect((await env.DB.prepare('SELECT hash FROM voice_cache').all()).results).toEqual([{ hash: 'nuevo' }]);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM operator_sessions WHERE token_hash = 'vieja'").first('n')).toBe(0);
  expect((await api('/api/sesion', { token: boss.token, origin: SITE })).status).toBe(200);
});
