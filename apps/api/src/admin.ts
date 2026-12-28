import { toPublic, type KioskInfo, type OperatorInfo, type Payment } from '@ventanilla/core';
import { charging, hubOf, LIVE_LINK, newPairingCode, pepperOf, type Role } from './auth.ts';
import { companyOf, LIFE } from './config.ts';
import { randomHex, sameSecret, seal, sha256 } from './crypto.ts';
import { auditStatement, D1DataPort, type StoredPayment } from './data-d1.ts';
import { ApiError, notFound } from './http.ts';
import { cleanHumans } from './humans.ts';

/** Lo que administra el supervisor, los pendientes que dejan los tótems y los recibos. */

/* ───────── tótems ───────── */

export interface KioskRow extends KioskInfo {
  /** Ya tiene un equipo vinculado. */
  paired: boolean;
  online: boolean;
  /** Tiene secreto para firmar resultados de un pinpad real. */
  bridge: boolean;
  /** Hasta cuándo sirve el código pendiente, si hay uno. */
  codeExpiresAt: number | null;
}

export async function listKiosks(env: Env): Promise<KioskRow[]> {
  const [{ results }, online] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, place, token_hash IS NOT NULL AS paired, bridge_secret IS NOT NULL AS bridge,
         CASE WHEN pairing_expires_at > ?1 THEN pairing_expires_at END AS codeExpiresAt
       FROM kiosks WHERE disabled_at IS NULL ORDER BY name`,
    ).bind(Date.now()).all<KioskInfo & { paired: number; bridge: number; codeExpiresAt: number | null }>(),
    hubOf(env).onlineKiosks(),
  ]);
  return results.map((k) => ({ id: k.id, name: k.name, place: k.place, paired: k.paired === 1, online: online.includes(k.id), bridge: k.bridge === 1, codeExpiresAt: k.codeExpiresAt }));
}

const noKiosk = (): ApiError => notFound('Ese tótem ya no existe. Recargue la lista.');

export async function createKiosk(env: Env, by: string, name: string, place: string): Promise<{ kiosk: KioskInfo; code: string; expiresAt: number }> {
  pepperOf(env);
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO kiosks (id, name, place, created_at) VALUES (?1, ?2, ?3, ?4)').bind(id, name, place, now),
    auditStatement(env.DB, { at: now, actor: by, action: 'totem.crear', subject: id, detail: `${name} · ${place}` }),
  ]);
  const c = await newPairingCode(env, id);
  if (!c) throw noKiosk();
  return { kiosk: { id, name, place }, ...c };
}

export async function recodeKiosk(env: Env, by: string, id: string): Promise<{ code: string; expiresAt: number }> {
  const c = await newPairingCode(env, id);
  if (!c) throw noKiosk();
  await auditStatement(env.DB, { at: Date.now(), actor: by, action: 'totem.codigo', subject: id }).run();
  return c;
}

/** `force`: aunque tenga un cobro abierto. Un equipo robado podría tener siempre uno para que no lo quiten. */
export async function removeKiosk(env: Env, by: string, id: string, force = false): Promise<void> {
  const hub = hubOf(env);
  const busy = await hub.isCharging(id);
  if (busy && !force) throw charging();
  const now = Date.now();
  const r = await env.DB.prepare(
    'UPDATE kiosks SET disabled_at = ?2, token_hash = NULL, pairing_hash = NULL, pairing_expires_at = NULL, bridge_secret = NULL WHERE id = ?1 AND disabled_at IS NULL',
  ).bind(id, now).run();
  // Antes que nada y también al repetir: si el intento anterior se cortó aquí, el equipo seguiría conectado.
  await hub.revoke(`totem:${id}`);
  if (r.meta.changes !== 1) throw noKiosk();
  await auditStatement(env.DB, { at: now, actor: by, action: 'totem.baja', subject: id, ...(busy ? { detail: 'con un cobro abierto' } : {}) }).run();
}

/** Se muestra una sola vez. Cambiarlo invalida el anterior en el acto. */
export async function rotateBridge(env: Env, by: string, id: string): Promise<string> {
  const pepper = pepperOf(env);
  if (await hubOf(env).isCharging(id)) throw charging();
  const secret = randomHex(32);
  const r = await env.DB.prepare('UPDATE kiosks SET bridge_secret = ?2 WHERE id = ?1 AND disabled_at IS NULL').bind(id, await seal(pepper, id, secret)).run();
  if (r.meta.changes !== 1) throw noKiosk();
  await auditStatement(env.DB, { at: Date.now(), actor: by, action: 'totem.puente', subject: id }).run();
  return secret;
}

/* ───────── asesores ───────── */

export interface OperatorRow extends OperatorInfo {
  user: string;
  role: Role;
  createdAt: number;
  /** Equipos recordados que todavía entran solos. */
  devices: number;
  /** El enlace que le sirve ahora, si tiene uno. */
  link: 'siempre' | 'pendiente' | null;
  linkExpiresAt: number | null;
}

export async function listOperators(env: Env): Promise<OperatorRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.user, o.name, o.title, o.role, o.created_at AS createdAt,
       (SELECT COUNT(*) FROM operator_sessions s WHERE s.operator_id = o.id AND s.remembered = 1 AND s.expires_at > ?1) AS devices,
       CASE WHEN l.token_hash IS NULL THEN NULL WHEN l.expires_at IS NULL THEN 'siempre' ELSE 'pendiente' END AS link, l.expires_at AS linkExpiresAt
     FROM operators o LEFT JOIN operator_links l ON l.operator_id = o.id AND ${LIVE_LINK}
     WHERE o.disabled_at IS NULL GROUP BY o.id ORDER BY o.name`,
  ).bind(Date.now()).all<OperatorRow>();
  return results;
}

/* ───────── pendientes ───────── */

interface KioskCols { kioskId: string; kioskName: string | null; kioskPlace: string | null }
const kioskOf = (r: KioskCols): KioskInfo => (r.kioskId.startsWith('app-') ? { id: r.kioskId, name: 'App', place: 'Desde su teléfono' } : { id: r.kioskId, name: r.kioskName ?? 'Tótem dado de baja', place: r.kioskPlace ?? '' });
const KIOSK = 't.kiosk_id AS kioskId, k.name AS kioskName, k.place AS kioskPlace';

export interface Pending {
  llamadas: { id: string; at: number; phone: string; customerCode: string | null; reason: string; kiosk: KioskInfo }[];
  fallas: { id: string; at: number; customerCode: string; customerName: string | null; kiosk: KioskInfo }[];
  cobros: (Omit<Payment, 'nonce' | 'receiptKey' | 'invoiceIds'> & { kiosk: KioskInfo })[];
  /** Cuántos hay en total: las listas traen solo los más viejos. */
  total: { llamadas: number; fallas: number; cobros: number };
}

const SHOWN = 200;
export async function pending(env: Env): Promise<Pending> {
  const [calls, outages, payments, total] = await env.DB.batch<unknown>([
    env.DB.prepare(`SELECT t.id, t.at, t.phone, t.customer_code AS customerCode, t.reason, ${KIOSK} FROM callbacks t LEFT JOIN kiosks k ON k.id = t.kiosk_id WHERE t.resolved_at IS NULL ORDER BY t.at LIMIT ${SHOWN}`),
    env.DB.prepare(`SELECT t.id, t.at, t.customer_code AS customerCode, c.name AS customerName, ${KIOSK} FROM outages t LEFT JOIN kiosks k ON k.id = t.kiosk_id LEFT JOIN customers c ON c.code = t.customer_code WHERE t.resolved_at IS NULL ORDER BY t.at LIMIT ${SHOWN}`),
    env.DB.prepare(`SELECT t.*, ${KIOSK} FROM payments t LEFT JOIN kiosks k ON k.id = t.kiosk_id WHERE t.needs_review = 1 ORDER BY t.decided_at LIMIT ${SHOWN}`),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM callbacks WHERE resolved_at IS NULL) AS llamadas, (SELECT COUNT(*) FROM outages WHERE resolved_at IS NULL) AS fallas,
         (SELECT COUNT(*) FROM payments WHERE needs_review = 1) AS cobros`,
    ),
  ]);
  const rows = <T>(r: D1Result<unknown> | undefined): T[] => (r?.results ?? []) as T[];
  return {
    llamadas: rows<Omit<Pending['llamadas'][number], 'kiosk'> & KioskCols>(calls).map((r) => ({ id: r.id, at: r.at, phone: r.phone, customerCode: r.customerCode, reason: r.reason, kiosk: kioskOf(r) })),
    fallas: rows<Omit<Pending['fallas'][number], 'kiosk'> & KioskCols>(outages).map((r) => ({ id: r.id, at: r.at, customerCode: r.customerCode, customerName: r.customerName, kiosk: kioskOf(r) })),
    cobros: rows<StoredPayment & KioskCols>(payments).map((r) => ({
      id: r.id, sessionId: r.session_id, kioskId: r.kiosk_id, kiosk: kioskOf(r), customerCode: r.customer_code, amountCents: r.amount_cents, currency: r.currency, state: r.state,
      requestedBy: r.requested_by, createdAt: r.created_at, expiresAt: r.expires_at, simulated: r.simulated === 1, needsReview: true,
      ...card(r), ...(r.decided_at ? { decidedAt: r.decided_at } : {}),
    })),
    total: rows<Pending['total']>(total)[0]!,
  };
}

const card = (p: StoredPayment): { authCode?: string; brand?: string; last4?: string } => ({
  ...(p.auth_code ? { authCode: p.auth_code } : {}), ...(p.brand ? { brand: p.brand } : {}), ...(p.last4 ? { last4: p.last4 } : {}),
});

/** Se pueden repetir: si la base guardó pero su respuesta se perdió, la segunda vez encuentra lo mismo. */
const RESOLVE: Record<string, { sql: string; action: string }> = {
  llamadas: { sql: 'UPDATE callbacks SET resolved_at = ?2, resolved_by = ?3 WHERE id = ?1 AND (resolved_at IS NULL OR (resolved_at = ?2 AND resolved_by = ?3))', action: 'pendiente.llamada' },
  fallas: { sql: 'UPDATE outages SET resolved_at = ?2, resolved_by = ?3 WHERE id = ?1 AND (resolved_at IS NULL OR (resolved_at = ?2 AND resolved_by = ?3))', action: 'pendiente.falla' },
  cobros: { sql: 'UPDATE payments SET needs_review = 0, reviewed_at = ?2, reviewed_by = ?3 WHERE id = ?1 AND (needs_review = 1 OR (reviewed_at = ?2 AND reviewed_by = ?3))', action: 'pendiente.cobro' },
};

/** `charged`: el reporte del banco dice que ese cobro incierto sí pasó. Solo un supervisor puede afirmarlo. */
export async function resolvePending(env: Env, by: string, kind: string, id: string, charged = false): Promise<void> {
  const r = Object.hasOwn(RESOLVE, kind) ? RESOLVE[kind] : undefined;
  if (!r) throw notFound('Ese tipo de pendiente no existe.');
  const now = Date.now();
  // Vuelve a la lista para poder repetirlo: si el hub no se enteró, la factura sigue bloqueada. Al hub no le
  // afecta oírlo dos veces. La hora evita deshacer la revisión de otra persona.
  const giveBack = async () => {
    if (kind !== 'cobros') return;
    await env.DB.prepare('UPDATE payments SET needs_review = 1, reviewed_at = NULL, reviewed_by = NULL WHERE id = ?1 AND reviewed_at = ?2').bind(id, now).run()
      .catch(() => console.error('cobro sin devolver a pendientes', id));
  };
  const write = () => env.DB.prepare(r.sql).bind(id, now, by).run();
  const done = await write().catch(write).catch(async (e: unknown) => {
    await giveBack();
    throw e;
  });
  if (done.meta.changes !== 1) throw new ApiError(409, 'ya_resuelto', 'Alguien más ya lo resolvió. Recargue la lista.');
  try {
    if (kind === 'cobros') await hubOf(env).reviewed(id, charged, by);
    await auditStatement(env.DB, { at: now, actor: by, action: r.action, subject: id, ...(kind === 'cobros' ? { detail: charged ? 'el banco sí cobró' : 'revisado' } : {}) }).run();
  } catch (e) {
    await giveBack();
    throw e;
  }
}

/* ───────── recibos ───────── */

export interface Receipt {
  company: string;
  amountCents: number;
  currency: 'HNL';
  authCode?: string;
  brand?: string;
  last4?: string;
  decidedAt: number;
  customer: { code: string; displayName: string };
  periods: string[];
  simulated: boolean;
}

/** Se abre con el código QR del tótem, o en la app si el pago es de esa cuenta. Si no, no se dice ni si el cobro existe. */
export async function receipt(env: Env, paymentId: string, by: { key: string } | { customer: string }): Promise<Receipt> {
  const none = (): ApiError => notFound('No encontramos ese recibo. Revise que el enlace esté completo.');
  const p = await env.DB.prepare("SELECT * FROM payments WHERE id = ?1 AND state = 'aprobado'").bind(paymentId.slice(0, 64)).first<StoredPayment>();
  const ok = 'customer' in by ? p?.customer_code === by.customer : await sameSecret(await sha256(by.key.slice(0, 200)), p?.receipt_key_hash ?? 'nada');
  if (!p || !ok) throw none();
  const [account, periods] = await Promise.all([
    new D1DataPort(env.DB).findCustomer(p.customer_code),
    env.DB.prepare('SELECT i.period FROM payment_invoices pi JOIN invoices i ON i.id = pi.invoice_id WHERE pi.payment_id = ?1 ORDER BY i.period').bind(p.id).all<{ period: string }>(),
  ]);
  return {
    company: companyOf(env).company.name, amountCents: p.amount_cents, currency: p.currency, ...card(p), decidedAt: p.decided_at ?? p.created_at,
    customer: { code: p.customer_code, displayName: account ? toPublic(account).displayName : p.customer_code }, periods: periods.results.map((x) => x.period), simulated: p.simulated === 1,
  };
}

/* ───────── limpieza diaria ───────── */

const DAY = 24 * 60 * 60_000;
export async function cleanUp(env: Env, now = Date.now()): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM operator_sessions WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM operator_links WHERE expires_at IS NOT NULL AND (used_at IS NOT NULL OR expires_at <= ?1)').bind(now),
    env.DB.prepare('DELETE FROM app_sessions WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM app_pins WHERE expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM login_attempts WHERE first_at <= ?1').bind(now - DAY),
    env.DB.prepare('UPDATE kiosks SET pairing_hash = NULL, pairing_expires_at = NULL WHERE pairing_expires_at <= ?1').bind(now),
    env.DB.prepare('DELETE FROM voice_cache WHERE used_on < ?1').bind(Math.floor(now / DAY) - 30),
    env.DB.prepare('DELETE FROM voice_usage WHERE day < ?1').bind(Math.floor(now / DAY) - 90),
    env.DB.prepare('DELETE FROM visits WHERE ended_at < ?1').bind(now - LIFE.visitDays * DAY),
    env.DB.prepare('DELETE FROM callbacks WHERE resolved_at < ?1').bind(now - LIFE.visitDays * DAY),
    env.DB.prepare('DELETE FROM outages WHERE resolved_at < ?1').bind(now - LIFE.visitDays * DAY),
    env.DB.prepare('DELETE FROM audit WHERE at < ?1').bind(now - LIFE.auditDays * DAY),
    ...cleanHumans(env, now),
  ]);
}
