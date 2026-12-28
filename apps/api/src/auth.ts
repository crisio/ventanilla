import type { KioskInfo, OperatorInfo, PeerId } from '@ventanilla/core';
import { phoneOf } from './clientes.ts';
import { LIFE, LOGIN, MAX_DEVICES } from './config.ts';
import { hmac, pairingCode, randomToken, readPairingCode, sameSecret, sha256 } from './crypto.ts';
import { auditStatement } from './data-d1.ts';
import { HUB_NAME, type HubDO } from './hub-do.ts';
import { ApiError, bad, clientIp, line, tooMany, unauthorized, type Fields } from './http.ts';

/** Quién es quién. Del lado del servidor solo se guardan huellas: con la base sola no entra nadie. */

export type Role = 'asesor' | 'supervisor';
export type Caller =
  | { kind: 'totem'; kiosk: KioskInfo }
  /** Un cliente con la app, que ya comprobó su teléfono. Para el hub es un tótem que solo conoce esa cuenta. */
  | { kind: 'app'; kiosk: KioskInfo; code: string; sid: string }
  | { kind: 'asesor'; operator: OperatorInfo; role: Role; sid: string; expiresAt: number; remembered: boolean };
export type Operator = Extract<Caller, { kind: 'asesor' }>;
export type AppCaller = Extract<Caller, { kind: 'app' }>;

/** `remembered`: el equipo queda recordado y no vuelve a pedir nada mientras se use. */
export interface Login { token: string; operator: OperatorInfo; role: Role; expiresAt: number; remembered: boolean }

export const hubOf = (env: Env): DurableObjectStub<HubDO> =>
  // Miami y Ashburn son lo más cercano a Honduras; sin la pista nace donde caiga la primera visita.
  env.HUB.getByName(HUB_NAME, { locationHint: 'enam' });

export function pepperOf(env: Env): string {
  if (!env.AUTH_PEPPER) throw new ApiError(503, 'sin_configurar', 'Falta configurar el secreto AUTH_PEPPER en el servidor. Avise a quien instaló el sistema.');
  return env.AUTH_PEPPER;
}

/* ───────── fichas ───────── */

export async function identify(env: Env, req: Request): Promise<Caller | null> {
  const token = /^[Bb]earer (v[act]_[\w-]{43})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const hash = await sha256(token);
  if (token.startsWith('vt_')) {
    const kiosk = await env.DB.prepare('SELECT id, name, place FROM kiosks WHERE token_hash = ?1 AND disabled_at IS NULL').bind(hash).first<KioskInfo>();
    return kiosk && { kind: 'totem', kiosk };
  }
  const now = Date.now();
  if (token.startsWith('vc_')) {
    const s = await env.DB.prepare('SELECT s.id, s.customer_code AS code, s.expires_at, c.name FROM app_sessions s JOIN customers c ON c.code = s.customer_code WHERE s.token_hash = ?1 AND s.expires_at > ?2')
      .bind(hash, now).first<{ id: string; code: string; expires_at: number; name: string }>();
    if (!s) return null;
    await renew(env, 'app_sessions', hash, s.expires_at, now);
    return { kind: 'app', kiosk: phoneOf(s.id, s.code, s.name), code: s.code, sid: hash };
  }
  const row = await env.DB.prepare(
    `SELECT o.id, o.name, o.title, o.role, s.expires_at, s.remembered FROM operator_sessions s JOIN operators o ON o.id = s.operator_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND o.disabled_at IS NULL`,
  ).bind(hash, now).first<OperatorInfo & { role: Role; expires_at: number; remembered: number }>();
  if (!row) return null;
  const remembered = row.remembered === 1;
  const expiresAt = remembered ? await renew(env, 'operator_sessions', hash, row.expires_at, now) : row.expires_at;
  return { kind: 'asesor', operator: { id: row.id, name: row.name, title: row.title }, role: row.role, sid: hash, expiresAt, remembered };
}

/** Alarga la sesión de un equipo recordado. La condición se repite en la escritura: veinte pedidos a la vez escriben una. */
async function renew(env: Env, table: 'operator_sessions' | 'app_sessions', sid: string, expiresAt: number, now: number): Promise<number> {
  const next = now + LIFE.rememberedSession;
  if (expiresAt >= next - LIFE.renewEvery) return expiresAt;
  try {
    await env.DB.prepare(`UPDATE ${table} SET expires_at = ?2 WHERE token_hash = ?1 AND expires_at < ?3`).bind(sid, next, next - LIFE.renewEvery).run();
    return next;
  } catch {
    // La sesión sigue siendo buena: se alarga en el próximo pedido.
    return expiresAt;
  }
}

/* ───────── usuarios y claves ───────── */

const USER = /^[a-z0-9][a-z0-9._@-]{2,59}$/;
const KEY = /^[0-9a-f]{64}$/;
const cleanUser = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const keyHash = (pepper: string, user: string, key: string): Promise<string> => hmac(pepper, `${user}:${key}`);

/** `key` vacía: sin contraseña, solo entra con enlace. */
export interface NewOperator { user: string; name: string; title: string; key: string }
export function readOperator(f: Fields, keyless = false): NewOperator {
  const user = cleanUser(f.user);
  if (!USER.test(user)) throw bad('El usuario lleva de 3 a 60 letras o números, sin espacios ni tildes.');
  const key = keyless && f.key === undefined ? '' : typeof f.key === 'string' && KEY.test(f.key) ? f.key : null;
  if (key === null) throw bad('La clave no llegó bien. Recargue la página y pruebe de nuevo.');
  return { user, name: line(f.name, 'el nombre', 60), title: line(f.title, 'el puesto', 40), key };
}

/**
 * Cuenta el intento antes de revisar la clave: aunque lleguen cien a la vez, solo los
 * primeros se comprueban. Vale igual para usuarios que no existen, así no se delatan.
 * `place`: solo se cuenta si ese lugar no está cerrado. Así, insistir desde un solo lugar no
 * le cierra la puerta al asesor en todos los demás.
 */
function countAttempt(db: D1Database, key: string, now: number, place = key): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO login_attempts (key, fails, first_at)
     SELECT ?1, 1, ?2 WHERE ?1 = ?3 OR (SELECT fails FROM login_attempts WHERE key = ?3) <= ${LOGIN.perPlace}
     ON CONFLICT (key) DO UPDATE SET
       fails = CASE WHEN first_at <= ?2 - ${LOGIN.windowMs} THEN 1 ELSE fails + 1 END,
       first_at = CASE WHEN first_at <= ?2 - ${LOGIN.windowMs} THEN ?2 ELSE first_at END
     RETURNING fails, first_at`,
  ).bind(key, now, place);
}
interface Attempt { fails: number; first_at: number }

export async function login(env: Env, req: Request, f: Fields): Promise<Login> {
  const pepper = pepperOf(env);
  const now = Date.now();
  const user = cleanUser(f.user).slice(0, 60);
  const key = typeof f.key === 'string' && KEY.test(f.key) ? f.key : '';
  const [placeKey, userKey, given] = await Promise.all([
    hmac(pepper, `intento:${user}|${clientIp(req)}`), hmac(pepper, `intento:${user}`), keyHash(pepper, user, key),
  ]);
  const [byPlace, byUser, found] = await env.DB.batch<unknown>([
    countAttempt(env.DB, placeKey, now),
    countAttempt(env.DB, userKey, now, placeKey),
    env.DB.prepare('SELECT id, name, title, role, key_hash FROM operators WHERE user = ?1 AND disabled_at IS NULL').bind(user),
  ]);
  const place = byPlace?.results[0] as Attempt;
  const anywhere = (byUser?.results[0] as Attempt | undefined) ?? { fails: 0, first_at: 0 };
  const row = found?.results[0] as (OperatorInfo & { role: Role; key_hash: string }) | undefined;

  const until = Math.max(place.fails > LOGIN.perPlace ? place.first_at : 0, anywhere.fails > LOGIN.perUser ? anywhere.first_at : 0);
  if (until > 0) {
    if (place.fails === LOGIN.perPlace + 1 || anywhere.fails === LOGIN.perUser + 1) await auditStatement(env.DB, { at: now, actor: row?.id ?? 'desconocido', action: 'sesion.bloqueada' }).run();
    const seconds = Math.ceil((until + LOGIN.windowMs - now) / 1000);
    throw tooMany(`Van varias claves equivocadas. Espere ${Math.max(1, Math.ceil(seconds / 60))} minutos y pruebe de nuevo.`, seconds);
  }

  const ok = await sameSecret(given, row?.key_hash ?? 'nadie');
  if (!row || !ok) {
    await auditStatement(env.DB, { at: now, actor: row?.id ?? 'desconocido', action: 'sesion.fallida' }).run();
    throw new ApiError(401, 'credenciales', 'El usuario o la clave no son correctos.');
  }
  return startSession(env, { id: row.id, name: row.name, title: row.title }, row.role, f.remember === true, [
    env.DB.prepare('DELETE FROM login_attempts WHERE key IN (?1, ?2)').bind(placeKey, userKey),
  ]);
}

async function startSession(env: Env, operator: OperatorInfo, role: Role, remembered: boolean, also: D1PreparedStatement[]): Promise<Login> {
  const now = Date.now();
  const token = randomToken('va_');
  const sid = await sha256(token);
  const expiresAt = now + (remembered ? LIFE.rememberedSession : LIFE.operatorSession);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at, remembered) VALUES (?1, ?2, ?3, ?4, ?5)').bind(sid, operator.id, now, expiresAt, remembered ? 1 : 0),
    ...(remembered ? [dropOldest(env.DB, sid)] : []),
    auditStatement(env.DB, { at: now, actor: operator.id, action: 'sesion.abrir' }),
    ...also,
  ]);
  return { token, operator, role, expiresAt, remembered };
}

/** Deja lugar para la sesión recordada que se acaba de crear, `sid`. No corta a quien la esté usando: eso se nota al comprobarla. */
const dropOldest = (db: D1Database, sid: string): D1PreparedStatement => db.prepare(
  `DELETE FROM operator_sessions WHERE token_hash IN (
     SELECT token_hash FROM operator_sessions
     WHERE operator_id = (SELECT operator_id FROM operator_sessions WHERE token_hash = ?1) AND remembered = 1 AND token_hash <> ?1
     ORDER BY expires_at DESC, created_at DESC LIMIT -1 OFFSET ${MAX_DEVICES - 1})`,
).bind(sid);

/** Cierra esta sesión. Si es la última puerta de los supervisores no cierra nada, salvo que ya lo sepa (`anyway`). */
export async function logout(env: Env, c: Operator, anyway: boolean): Promise<void> {
  const now = Date.now();
  const [, closed] = await env.DB.batch([
    // La condición va aquí adentro: si los dos últimos salen a la vez, el segundo ya es el último.
    env.DB.prepare(`DELETE FROM operator_sessions WHERE token_hash = ?2 AND (?3 OR ${OTHER_DOOR})`).bind(now, c.sid, anyway || c.role !== 'supervisor' ? 1 : 0),
    env.DB.prepare("INSERT INTO audit (at, actor, action) SELECT ?1, ?3, 'sesion.cerrar' WHERE NOT EXISTS (SELECT 1 FROM operator_sessions WHERE token_hash = ?2)").bind(now, c.sid, c.operator.id),
  ]);
  if (closed?.meta.changes !== 1) throw new ApiError(409, 'ultima_puerta', 'Si sale de aquí, ningún supervisor podrá volver a entrar. Antes hágase un enlace para otro equipo o agregue a otro supervisor.');
  await hubOf(env).endLogin(c.sid);
}

export const isInstalled = async (env: Env): Promise<boolean> => (await env.DB.prepare('SELECT EXISTS (SELECT 1 FROM operators) AS n').first<number>('n')) === 1;

/** Crea al primer supervisor. La condición va dentro del INSERT: dos a la vez no crean dos. */
export async function install(env: Env, f: Fields): Promise<Login> {
  const pepper = pepperOf(env);
  if (await isInstalled(env)) throw installed();
  if (!env.SETUP_TOKEN) throw new ApiError(503, 'sin_configurar', 'Falta configurar el secreto SETUP_TOKEN en el servidor.');
  if (typeof f.setupToken !== 'string' || !(await sameSecret(f.setupToken.trim(), env.SETUP_TOKEN.trim()))) {
    await auditStatement(env.DB, { at: Date.now(), actor: 'desconocido', action: 'instalacion.fallida' }).run();
    throw new ApiError(403, 'clave_de_instalacion', 'La clave de instalación no es correcta. Es el valor de SETUP_TOKEN.');
  }
  const o = readOperator(f);
  const id = crypto.randomUUID();
  const r = await env.DB.prepare(
    `INSERT INTO operators (id, user, name, title, role, key_hash, created_at)
     SELECT ?1, ?2, ?3, ?4, 'supervisor', ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM operators)`,
  ).bind(id, o.user, o.name, o.title, await keyHash(pepper, o.user, o.key), Date.now()).run();
  if (r.meta.changes !== 1) throw installed();
  return startSession(env, { id, name: o.name, title: o.title }, 'supervisor', f.remember === true, [auditStatement(env.DB, { at: Date.now(), actor: id, action: 'instalacion.crear', subject: id })]);
}
const installed = (): ApiError => new ApiError(409, 'ya_instalado', 'El sistema ya está instalado. Entre con su usuario y su clave.');

/**
 * Lo que escribe un supervisor. Entre que llegó el pedido y este momento pudieron cerrarle la sesión o darle de
 * baja: la transacción lo comprueba primero y, si ya no tiene permiso, `json('')` falla y no se escribe nada.
 */
async function asSupervisor<T>(env: Env, by: Operator, jobs: D1PreparedStatement[]): Promise<D1Result<T>[]> {
  const allowed = env.DB.prepare(
    `SELECT json(iif(EXISTS (SELECT 1 FROM operator_sessions s JOIN operators o ON o.id = s.operator_id
       WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND o.role = 'supervisor' AND o.disabled_at IS NULL), '1', ''))`,
  ).bind(by.sid, Date.now());
  try {
    return (await env.DB.batch<T>([allowed, ...jobs])).slice(1);
  } catch (e) {
    throw e instanceof Error && e.message.includes('malformed JSON') ? unauthorized() : e;
  }
}

/** Un usuario dado de baja se puede volver a crear: así también se cambia una clave olvidada. */
export async function createOperator(env: Env, by: Operator, o: NewOperator, role: Role): Promise<OperatorInfo & { user: string; role: Role }> {
  const now = Date.now();
  const old = 'operator_id IN (SELECT id FROM operators WHERE user = ?1 AND disabled_at IS NOT NULL)';
  const done = await asSupervisor<{ id: string }>(env, by, [
    // La baja ya los borró; esto es por una entrada que venía en camino justo entonces.
    env.DB.prepare(`DELETE FROM operator_sessions WHERE ${old}`).bind(o.user),
    env.DB.prepare(`DELETE FROM operator_links WHERE ${old}`).bind(o.user),
    env.DB.prepare(
      `INSERT INTO operators (id, user, name, title, role, key_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (user) DO UPDATE SET name = excluded.name, title = excluded.title, role = excluded.role, key_hash = excluded.key_hash, disabled_at = NULL
         WHERE operators.disabled_at IS NOT NULL
       RETURNING id`,
    ).bind(crypto.randomUUID(), o.user, o.name, o.title, role, o.key && (await keyHash(pepperOf(env), o.user, o.key)), now),
  ]);
  const row = done[2]?.results[0];
  if (!row) throw new ApiError(409, 'usuario_ocupado', 'Ya hay alguien con ese usuario. Escoja otro, o dé de baja al anterior primero.');
  await auditStatement(env.DB, { at: now, actor: by.operator.id, action: 'asesor.crear', subject: row.id, detail: role }).run();
  return { id: row.id, user: o.user, name: o.name, title: o.title, role };
}

export async function removeOperator(env: Env, by: Operator, id: string): Promise<boolean> {
  const [gone] = await asSupervisor(env, by, [
    env.DB.prepare('UPDATE operators SET disabled_at = ?2 WHERE id = ?1 AND disabled_at IS NULL').bind(id, Date.now()),
    env.DB.prepare('DELETE FROM operator_sessions WHERE operator_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM operator_links WHERE operator_id = ?1').bind(id),
  ]);
  // Antes que nada y también al repetir: si el intento anterior se cortó aquí, seguiría conectado.
  await hubOf(env).revoke(`asesor:${id}`);
  if (gone?.meta.changes !== 1) return false;
  await auditStatement(env.DB, { at: Date.now(), actor: by.operator.id, action: 'asesor.baja', subject: id }).run();
  return true;
}

/* ───────── enlaces y equipos recordados ───────── */

/** El enlace `l` le sirve hoy a la persona `o`: es de siempre y ella es asesora, o de una vez sin usar ni vencer. `?1` es la hora. */
export const LIVE_LINK = "((l.expires_at IS NULL AND o.role = 'asesor') OR (l.used_at IS NULL AND l.expires_at > ?1))";
const LINK = /^ve_[\w-]{43}$/;

/** Sin la sesión `?2` todavía podría entrar algún supervisor: con contraseña, en otro equipo recordado o con un enlace. `?1` es la hora. */
const OTHER_DOOR = `EXISTS (SELECT 1 FROM operators o WHERE o.role = 'supervisor' AND o.disabled_at IS NULL AND (o.key_hash <> ''
  OR EXISTS (SELECT 1 FROM operator_sessions s WHERE s.operator_id = o.id AND s.token_hash <> ?2 AND s.remembered = 1 AND s.expires_at > ?1)
  OR EXISTS (SELECT 1 FROM operator_links l WHERE l.operator_id = o.id AND ${LIVE_LINK})))`;
/** Si esta sesión se cierra, ningún supervisor vuelve a entrar. */
export const isLastDoor = async (env: Env, c: Operator): Promise<boolean> =>
  c.role === 'supervisor' && (await env.DB.prepare(`SELECT ${OTHER_DOOR} AS n`).bind(Date.now(), c.sid).first<number>('n')) === 0;

/**
 * Entra con un enlace y deja el equipo recordado. Todo va en una transacción que empieza por la
 * sesión: si dos usan a la vez el mismo enlace de una vez, entra uno; y si la base falla, no se gasta.
 */
export async function loginByLink(env: Env, f: Fields): Promise<Login> {
  const now = Date.now();
  const token = randomToken('va_');
  const expiresAt = now + LIFE.rememberedSession;
  const [link, sid] = await Promise.all([sha256(typeof f.token === 'string' && LINK.test(f.token) ? f.token : ''), sha256(token)]);
  const done = await env.DB.batch<OperatorInfo & { role: Role }>([
    env.DB.prepare(
      `INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at, remembered)
       SELECT ?3, o.id, ?1, ?4, 1 FROM operator_links l JOIN operators o ON o.id = l.operator_id
       WHERE l.token_hash = ?2 AND o.disabled_at IS NULL AND ${LIVE_LINK}`,
    ).bind(now, link, sid, expiresAt),
    env.DB.prepare('UPDATE operator_links SET used_at = ?1 WHERE token_hash = ?2 AND expires_at IS NOT NULL AND EXISTS (SELECT 1 FROM operator_sessions WHERE token_hash = ?3)').bind(now, link, sid),
    dropOldest(env.DB, sid),
    env.DB.prepare("INSERT INTO audit (at, actor, action) SELECT ?1, operator_id, 'sesion.enlace' FROM operator_sessions WHERE token_hash = ?2").bind(now, sid),
    env.DB.prepare('SELECT o.id, o.name, o.title, o.role FROM operator_sessions s JOIN operators o ON o.id = s.operator_id WHERE s.token_hash = ?1').bind(sid),
  ]);
  const who = done[4]?.results[0];
  if (!who) {
    await auditStatement(env.DB, { at: now, actor: 'desconocido', action: 'sesion.enlace_fallido' }).run();
    throw new ApiError(401, 'enlace_invalido', 'Este enlace ya se usó o venció. Pídale otro a su supervisor.');
  }
  return { token, operator: { id: who.id, name: who.name, title: who.title }, role: who.role, expiresAt, remembered: true };
}

/** Enlace nuevo; los anteriores de esa persona dejan de servir. Se muestra una sola vez. `null` si la persona ya no está. */
export async function newLink(env: Env, by: Operator, id: string, always: boolean): Promise<{ token: string; expiresAt: number | null } | null> {
  const role = await env.DB.prepare('SELECT role FROM operators WHERE id = ?1 AND disabled_at IS NULL').bind(id).first<Role>('role');
  if (!role) return null;
  if (always && role === 'supervisor') throw new ApiError(400, 'enlace_de_supervisor', 'Un enlace que sirve siempre es solo para asesores. A un supervisor hágale uno de una sola vez.');
  const now = Date.now();
  const token = randomToken('ve_');
  const expiresAt = always ? null : now + LIFE.link;
  const [, made] = await asSupervisor(env, by, [
    env.DB.prepare('DELETE FROM operator_links WHERE operator_id = ?1').bind(id),
    // Si le dieron de baja hace un instante, no le queda un enlace esperando.
    env.DB.prepare('INSERT INTO operator_links (token_hash, operator_id, created_at, expires_at) SELECT ?1, id, ?3, ?4 FROM operators WHERE id = ?2 AND disabled_at IS NULL').bind(await sha256(token), id, now, expiresAt),
  ]);
  if (made?.meta.changes !== 1) return null;
  await auditStatement(env.DB, { at: now, actor: by.operator.id, action: 'asesor.enlace', subject: id, detail: always ? 'siempre' : 'una_vez' }).run();
  return { token, expiresAt };
}

/** Saca a una persona de todos sus equipos y anula sus enlaces. Quien lo pide sobre sí mismo conserva el que está usando. */
export async function closeDevices(env: Env, by: Operator, id: string): Promise<number | null> {
  const now = Date.now();
  const [person, gone] = await asSupervisor<{ expiresAt: number }>(env, by, [
    env.DB.prepare("INSERT INTO audit (at, actor, action, subject) SELECT ?2, ?3, 'asesor.cerrar_equipos', id FROM operators WHERE id = ?1 AND disabled_at IS NULL").bind(id, now, by.operator.id),
    env.DB.prepare('DELETE FROM operator_sessions WHERE operator_id = ?1 AND token_hash <> ?2 RETURNING expires_at AS expiresAt').bind(id, by.sid),
    env.DB.prepare('DELETE FROM operator_links WHERE operator_id = ?1').bind(id),
  ]);
  if (person?.meta.changes !== 1) return null;
  // Siempre, haya cerrado algo o no: si el intento anterior se cortó aquí, su pantalla seguiría conectada.
  await hubOf(env).release(`asesor:${id}`, by.sid);
  return (gone?.results ?? []).filter((s) => s.expiresAt > now).length;
}

/* ───────── vinculación de tótems ───────── */

const codeHash = (pepper: string, code: string): Promise<string> => hmac(pepper, `codigo:${code}`);

/** Código nuevo para un tótem que ya existe. El anterior, si había, deja de servir. */
export async function newPairingCode(env: Env, kioskId: string): Promise<{ code: string; expiresAt: number } | null> {
  const code = pairingCode();
  const expiresAt = Date.now() + LIFE.pairing;
  const r = await env.DB.prepare('UPDATE kiosks SET pairing_hash = ?2, pairing_expires_at = ?3 WHERE id = ?1 AND disabled_at IS NULL').bind(kioskId, await codeHash(pepperOf(env), code), expiresAt).run();
  return r.meta.changes === 1 ? { code, expiresAt } : null;
}

/**
 * Cambia el código por la ficha del equipo. Hasta este momento el equipo anterior sigue
 * trabajando: pedir un código por error no deja muda a una oficina a dos horas de camino.
 */
export async function pair(env: Env, f: Fields): Promise<{ token: string; kiosk: KioskInfo }> {
  const wrong = (): ApiError => new ApiError(404, 'codigo_invalido', 'Ese código no es válido o ya venció. Pida uno nuevo a su supervisor.');
  const code = typeof f.code === 'string' && f.code.length <= 20 ? readPairingCode(f.code) : null;
  if (!code) throw wrong();
  const hash = await codeHash(pepperOf(env), code);
  const now = Date.now();
  const before = await env.DB.prepare('SELECT id, token_hash IS NOT NULL AS paired FROM kiosks WHERE pairing_hash = ?1 AND pairing_expires_at > ?2 AND disabled_at IS NULL')
    .bind(hash, now).first<{ id: string; paired: number }>();
  if (!before) throw wrong();
  const hub = hubOf(env);
  if (await hub.isCharging(before.id)) throw charging();

  const token = randomToken('vt_');
  // La condición se repite en la escritura: si dos equipos usan el código a la vez, gana uno.
  const kiosk = await env.DB.prepare(
    `UPDATE kiosks SET token_hash = ?3, paired_at = ?2, pairing_hash = NULL, pairing_expires_at = NULL
     WHERE pairing_hash = ?1 AND pairing_expires_at > ?2 AND disabled_at IS NULL RETURNING id, name, place`,
  ).bind(hash, now, await sha256(token)).first<KioskInfo>();
  if (!kiosk) throw wrong();
  const peer: PeerId = `totem:${kiosk.id}`;
  await auditStatement(env.DB, { at: now, actor: peer, action: before.paired ? 'totem.cambiar_equipo' : 'totem.vincular', subject: kiosk.id }).run();
  if (before.paired) await hub.release(peer);
  return { token, kiosk };
}

export const charging = (): ApiError => new ApiError(409, 'cobro_en_curso', 'Ese tótem tiene un cobro en curso. Espere a que termine y pruebe de nuevo.');
