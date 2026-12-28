import { CODE_LENGTH, freshDemoStore, shortNameOf, toPublic, type KioskInfo, type PublicAccount } from '@ventanilla/core';
import { hubOf, pepperOf, type AppCaller } from './auth.ts';
import { APP, companyOf, isSimulated, LIFE } from './config.ts';
import { hmac, randomDigits, randomToken, sameSecret, sha256 } from './crypto.ts';
import { auditStatement, D1DataPort } from './data-d1.ts';
import { ApiError, clientIp, notFound, tooMany, type Fields } from './http.ts';
import { checkSms, mobileOf, sendSms } from './sms.ts';

/**
 * La app del cliente. Un tótem lo vincula un supervisor; un teléfono entra solo, desde cualquier parte,
 * pero antes comprueba de quién es: a la línea que la empresa ya tenía anotada le llega un código de seis
 * números. Desde ahí es como un tótem que solo conoce esa cuenta (`KioskInfo.app`).
 */

/* ───────── el código que llega al teléfono ───────── */

interface Holder { code: string; name: string; phone: string; demo: number }

/** Lo que se guarda para comprobarlo: la huella de un código nuestro, o con cuál de Twilio se pregunta. */
const BY_SMS = 'sms:';
/**
 * Cómo le llega. A un cliente inventado se le enseña en la pantalla: ahí no comprueba nada, y sus teléfonos no
 * existen. A uno de verdad le llega por SMS o no entra; nunca se le enseña.
 */
async function deliver(env: Env, who: Holder, pepper: string, requestHash: string): Promise<{ proof: string; shown?: string }> {
  if (who.demo === 1) {
    if (!isSimulated(env)) throw new ApiError(503, 'sin_mensajes', 'Ese es un cliente de prueba, y aquí ya se cobra de verdad.');
    const shown = randomDigits(APP.digits);
    return { proof: await pinHash(pepper, requestHash, shown), shown };
  }
  const to = mobileOf(who.phone);
  if (!to) throw new ApiError(409, 'sin_telefono', 'El teléfono que tenemos anotado no recibe mensajes. Pase por una oficina y lo cambiamos.');
  return { proof: BY_SMS + (await sendSms(env, to)) };
}

interface Tally { fails: number; first_at: number }
/** Cuenta antes de mandar: aunque lleguen cien pedidos a la vez, solo pasan los primeros. */
const tally = (db: D1Database, key: string, now: number): D1PreparedStatement => db.prepare(
  `INSERT INTO login_attempts (key, fails, first_at) VALUES (?1, 1, ?2)
   ON CONFLICT (key) DO UPDATE SET
     fails = CASE WHEN first_at <= ?2 - ${APP.windowMs} THEN 1 ELSE fails + 1 END,
     first_at = CASE WHEN first_at <= ?2 - ${APP.windowMs} THEN ?2 ELSE first_at END
   RETURNING fails, first_at`,
).bind(key, now);

export interface PinAsked {
  /** Con esto se presenta el código: sin él, saber los seis números no sirve. */
  request: string;
  /** Los dos últimos números del teléfono, para que sepa cuál revisar. */
  ends: string;
  expiresAt: number;
  /** Solo con los clientes inventados: lo que habría llegado en el mensaje. */
  test?: string;
}

export async function askPin(env: Env, req: Request, f: Fields): Promise<PinAsked> {
  const pepper = pepperOf(env);
  const code = typeof f.code === 'string' && new RegExp(`^\\d{${CODE_LENGTH}}$`).test(f.code) ? f.code : '';
  const now = Date.now();
  const ip = clientIp(req);
  // Por cliente y lugar, por cliente desde cualquier parte, y por lugar: ni se adivina un código, ni se le llena a nadie el teléfono de mensajes.
  const keys = await Promise.all([`app:${code}|${ip}`, `app:${code}`, `app|${ip}`].map((k) => hmac(pepper, k)));
  const [here, anywhere, place, found] = await env.DB.batch<unknown>([
    ...keys.map((k) => tally(env.DB, k, now)),
    env.DB.prepare('SELECT code, name, phone, demo FROM customers WHERE code = ?1').bind(code),
  ]);
  const over = ([[here, APP.perPlaceAndCustomer], [anywhere, APP.perCustomer], [place, APP.perPlace]] as const)
    .flatMap(([r, most]) => { const t = r?.results[0] as Tally | undefined; return t && t.fails > most ? [t.first_at] : []; });
  if (over.length) {
    const seconds = Math.max(60, Math.ceil((Math.max(...over) + APP.windowMs - now) / 1000));
    throw tooMany(`Ya pidió varios códigos. Espere ${Math.ceil(seconds / 60)} minutos y pruebe de nuevo.`, seconds);
  }

  const who = found?.results[0] as Holder | undefined;
  if (!who) throw notFound('No encontramos ese código. Revíselo en su recibo.');
  if (!/\d{2}$/.test(who.phone)) throw new ApiError(409, 'sin_telefono', 'Esa cuenta no tiene un teléfono anotado. Pase por una oficina y lo agregamos.');

  const request = randomToken();
  const requestHash = await sha256(request);
  const expiresAt = now + APP.pinMs;
  const { proof, shown } = await deliver(env, who, pepper, requestHash);
  await env.DB.prepare('INSERT INTO app_pins (request_hash, customer_code, pin_hash, expires_at) VALUES (?1, ?2, ?3, ?4)').bind(requestHash, code, proof, expiresAt).run();
  return { request, ends: who.phone.slice(-2), expiresAt, ...(shown ? { test: shown } : {}) };
}

const pinHash = (pepper: string, requestHash: string, pin: string): Promise<string> => hmac(pepper, `pin:${requestHash}:${pin}`);
const late = (): ApiError => new ApiError(404, 'pin_vencido', 'Ese código ya venció. Pida otro.');

export async function enter(env: Env, f: Fields): Promise<{ token: string; name: string; expiresAt: number }> {
  const pepper = pepperOf(env);
  const now = Date.now();
  const requestHash = await sha256(typeof f.request === 'string' ? f.request.slice(0, 60) : '');
  const pin = typeof f.pin === 'string' && new RegExp(`^\\d{${APP.digits}}$`).test(f.pin) ? f.pin : '';
  // El intento se cuenta antes de comparar: de mil a la vez, se comparan cinco.
  const row = await env.DB.prepare('UPDATE app_pins SET tries = tries + 1 WHERE request_hash = ?1 AND expires_at > ?2 AND tries < ?3 RETURNING customer_code, pin_hash, tries')
    .bind(requestHash, now, APP.tries).first<{ customer_code: string; pin_hash: string; tries: number }>();
  if (!row) throw late();
  let good: boolean;
  if (!row.pin_hash.startsWith(BY_SMS)) good = await sameSecret(await pinHash(pepper, requestHash, pin), row.pin_hash);
  else {
    const said = pin ? await checkSms(env, row.pin_hash.slice(BY_SMS.length), pin) : 'mal';
    if (said === 'vencido') throw late();
    good = said === 'bien';
  }
  if (!good) {
    const left = APP.tries - row.tries;
    throw new ApiError(401, 'pin_equivocado', left > 0 ? `Ese no es el código. Le ${left === 1 ? 'queda un intento' : `quedan ${left} intentos`}.` : 'Ese no es el código. Pida otro.');
  }

  const token = randomToken('vc_');
  const id = `app-${crypto.randomUUID()}`;
  const expiresAt = now + LIFE.rememberedSession;
  const sid = await sha256(token);
  // El código se gasta y el teléfono queda recordado en una sola transacción: si se manda dos veces, entra uno.
  const [made, , old, who] = await env.DB.batch<unknown>([
    env.DB.prepare('INSERT INTO app_sessions (token_hash, id, customer_code, created_at, expires_at) SELECT ?1, ?2, customer_code, ?3, ?4 FROM app_pins WHERE request_hash = ?5').bind(sid, id, now, expiresAt, requestHash),
    env.DB.prepare('DELETE FROM app_pins WHERE request_hash = ?1').bind(requestHash),
    env.DB.prepare(
      `DELETE FROM app_sessions WHERE customer_code = ?1 AND token_hash NOT IN (
         SELECT token_hash FROM app_sessions WHERE customer_code = ?1 ORDER BY expires_at DESC, created_at DESC LIMIT ${APP.phones}) RETURNING id`,
    ).bind(row.customer_code),
    env.DB.prepare('SELECT name FROM customers WHERE code = ?1').bind(row.customer_code),
    auditStatement(env.DB, { at: now, actor: `totem:${id}`, action: 'app.entrar', subject: row.customer_code }),
  ]);
  if (made?.meta.changes !== 1) throw late();
  for (const s of (old?.results ?? []) as { id: string }[]) await hubOf(env).revoke(`totem:${s.id}`);
  return { token, name: shortNameOf((who?.results[0] as { name: string }).name), expiresAt };
}

/* ───────── ya adentro ───────── */

/** Cómo lo ven la fila de atención, Lucía y el asesor. */
export const phoneOf = (id: string, code: string, name: string): KioskInfo => ({ id, name: 'App', place: 'la app', app: { code, name: shortNameOf(name) } });

export interface AppHome {
  account: PublicAccount;
  /** Lo ya pagado, del más nuevo al más viejo. */
  history: { id: string; period: string; amountCents: number; paymentId: string | null }[];
  company: { name: string; assistantName: string };
  simulated: boolean;
  /** Si aquí ya se puede pagar. Con cobros de verdad falta el procesador que apruebe Apple Pay y Google Pay. */
  pays: boolean;
  /** Cliente inventado: se puede volver a empezar. */
  demo: boolean;
}

export async function home(env: Env, who: AppCaller): Promise<AppHome> {
  const [account, demo, paid] = await Promise.all([
    new D1DataPort(env.DB).findCustomer(who.code),
    env.DB.prepare('SELECT demo FROM customers WHERE code = ?1').bind(who.code).first<number>('demo'),
    env.DB.prepare("SELECT id, period, amount_cents AS amountCents, payment_id AS paymentId FROM invoices WHERE customer_code = ?1 AND status = 'pagada' ORDER BY period DESC LIMIT 12").bind(who.code).all<AppHome['history'][number]>(),
  ]);
  if (!account) throw notFound('No encontramos su cuenta.');
  const { company } = companyOf(env);
  const simulated = isSimulated(env);
  return { account: toPublic(account), history: paid.results, company: { name: company.name, assistantName: company.assistantName }, simulated, pays: simulated, demo: simulated && demo === 1 };
}

export async function leave(env: Env, who: AppCaller): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM app_sessions WHERE token_hash = ?1').bind(who.sid),
    auditStatement(env.DB, { at: Date.now(), actor: `totem:${who.kiosk.id}`, action: 'app.salir', subject: who.code }),
  ]);
  await hubOf(env).revoke(`totem:${who.kiosk.id}`);
}

/** Deja la cuenta de un cliente inventado como al principio, para volver a probar el pago. A uno de verdad no lo toca. */
export async function restart(env: Env, who: AppCaller): Promise<void> {
  const fresh = freshDemoStore().customers.find((c) => c.code === who.code);
  if (!fresh || !isSimulated(env)) throw notFound('Esa dirección no existe.');
  const mine = "customer_code = ?1 AND EXISTS (SELECT 1 FROM customers WHERE code = ?1 AND demo = 1)";
  await env.DB.batch([
    ...fresh.invoices.map((i) => env.DB.prepare(`UPDATE invoices SET status = ?3, paid_at = NULL, payment_id = NULL WHERE id = ?2 AND ${mine}`).bind(who.code, i.id, i.status)),
    env.DB.prepare('UPDATE customers SET status = ?2 WHERE code = ?1 AND demo = 1').bind(who.code, fresh.status),
    auditStatement(env.DB, { at: Date.now(), actor: `totem:${who.kiosk.id}`, action: 'demo.reiniciar', subject: who.code }),
  ]);
}
