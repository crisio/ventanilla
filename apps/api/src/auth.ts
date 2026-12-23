import type { KioskInfo, OperatorInfo, PeerId } from '@ventanilla/core';
import { LIFE, LOGIN } from './config.ts';
import { hmac, pairingCode, randomToken, readPairingCode, sameSecret, sha256 } from './crypto.ts';
import { auditStatement } from './data-d1.ts';
import { HUB_NAME, type HubDO } from './hub-do.ts';
import { ApiError, bad, clientIp, line, tooMany, type Fields } from './http.ts';

/** Quién es quién. Del lado del servidor solo se guardan huellas: con la base sola no entra nadie. */

export type Role = 'asesor' | 'supervisor';
export type Caller =
  | { kind: 'totem'; kiosk: KioskInfo }
  | { kind: 'asesor'; operator: OperatorInfo; role: Role; sid: string; expiresAt: number };

export interface Login { token: string; operator: OperatorInfo; role: Role; expiresAt: number }

export const hubOf = (env: Env): DurableObjectStub<HubDO> =>
  // Miami y Ashburn son lo más cercano a Honduras; sin la pista nace donde caiga la primera visita.
  env.HUB.getByName(HUB_NAME, { locationHint: 'enam' });

export function pepperOf(env: Env): string {
  if (!env.AUTH_PEPPER) throw new ApiError(503, 'sin_configurar', 'Falta configurar el secreto AUTH_PEPPER en el servidor. Avise a quien instaló el sistema.');
  return env.AUTH_PEPPER;
}

/* ───────── fichas ───────── */

export async function identify(env: Env, req: Request): Promise<Caller | null> {
  const token = /^[Bb]earer (v[at]_[\w-]{43})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const hash = await sha256(token);
  if (token.startsWith('vt_')) {
    const kiosk = await env.DB.prepare('SELECT id, name, place FROM kiosks WHERE token_hash = ?1 AND disabled_at IS NULL').bind(hash).first<KioskInfo>();
    return kiosk && { kind: 'totem', kiosk };
  }
  const row = await env.DB.prepare(
    `SELECT o.id, o.name, o.title, o.role, s.expires_at FROM operator_sessions s JOIN operators o ON o.id = s.operator_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND o.disabled_at IS NULL`,
  ).bind(hash, Date.now()).first<OperatorInfo & { role: Role; expires_at: number }>();
  return row && { kind: 'asesor', operator: { id: row.id, name: row.name, title: row.title }, role: row.role, sid: hash, expiresAt: row.expires_at };
}

/* ───────── usuarios y claves ───────── */

const USER = /^[a-z0-9][a-z0-9._@-]{2,59}$/;
const KEY = /^[0-9a-f]{64}$/;
const cleanUser = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const keyHash = (pepper: string, user: string, key: string): Promise<string> => hmac(pepper, `${user}:${key}`);

export interface NewOperator { user: string; name: string; title: string; key: string }
export function readOperator(f: Fields): NewOperator {
  const user = cleanUser(f.user);
  if (!USER.test(user)) throw bad('El usuario lleva de 3 a 60 letras o números, sin espacios ni tildes.');
  if (typeof f.key !== 'string' || !KEY.test(f.key)) throw bad('La clave no llegó bien. Recargue la página y pruebe de nuevo.');
  return { user, name: line(f.name, 'el nombre', 60), title: line(f.title, 'el puesto', 40), key: f.key };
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
  return startSession(env, { id: row.id, name: row.name, title: row.title }, row.role, [
    env.DB.prepare('DELETE FROM login_attempts WHERE key IN (?1, ?2)').bind(placeKey, userKey),
  ]);
}

async function startSession(env: Env, operator: OperatorInfo, role: Role, also: D1PreparedStatement[] = []): Promise<Login> {
  const now = Date.now();
  const token = randomToken('va_');
  const expiresAt = now + LIFE.operatorSession;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO operator_sessions (token_hash, operator_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)').bind(await sha256(token), operator.id, now, expiresAt),
    auditStatement(env.DB, { at: now, actor: operator.id, action: 'sesion.abrir' }),
    ...also,
  ]);
  return { token, operator, role, expiresAt };
}

export async function logout(env: Env, c: Extract<Caller, { kind: 'asesor' }>): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM operator_sessions WHERE token_hash = ?1').bind(c.sid),
    auditStatement(env.DB, { at: Date.now(), actor: c.operator.id, action: 'sesion.cerrar' }),
  ]);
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
  return startSession(env, { id, name: o.name, title: o.title }, 'supervisor', [auditStatement(env.DB, { at: Date.now(), actor: id, action: 'instalacion.crear', subject: id })]);
}
const installed = (): ApiError => new ApiError(409, 'ya_instalado', 'El sistema ya está instalado. Entre con su usuario y su clave.');

/** Un usuario dado de baja se puede volver a crear: así también se cambia una clave olvidada. */
export async function createOperator(env: Env, by: string, o: NewOperator, role: Role): Promise<OperatorInfo & { user: string; role: Role }> {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO operators (id, user, name, title, role, key_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (user) DO UPDATE SET name = excluded.name, title = excluded.title, role = excluded.role, key_hash = excluded.key_hash, disabled_at = NULL
       WHERE operators.disabled_at IS NOT NULL
     RETURNING id`,
  ).bind(crypto.randomUUID(), o.user, o.name, o.title, role, await keyHash(pepperOf(env), o.user, o.key), now).first<{ id: string }>();
  if (!row) throw new ApiError(409, 'usuario_ocupado', 'Ya hay alguien con ese usuario. Escoja otro, o dé de baja al anterior primero.');
  await auditStatement(env.DB, { at: now, actor: by, action: 'asesor.crear', subject: row.id, detail: role }).run();
  return { id: row.id, user: o.user, name: o.name, title: o.title, role };
}

export async function removeOperator(env: Env, by: string, id: string): Promise<boolean> {
  const [gone] = await env.DB.batch([
    env.DB.prepare('UPDATE operators SET disabled_at = ?2 WHERE id = ?1 AND disabled_at IS NULL').bind(id, Date.now()),
    env.DB.prepare('DELETE FROM operator_sessions WHERE operator_id = ?1').bind(id),
  ]);
  // Antes que nada y también al repetir: si el intento anterior se cortó aquí, seguiría conectado.
  await hubOf(env).revoke(`asesor:${id}`);
  if (gone?.meta.changes !== 1) return false;
  await auditStatement(env.DB, { at: Date.now(), actor: by, action: 'asesor.baja', subject: id }).run();
  return true;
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
