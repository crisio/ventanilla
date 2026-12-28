import { APP, LIFE } from './config.ts';
import { sha256 } from './crypto.ts';
import { ApiError, bad, notFound, type Fields } from './http.ts';
import { dropVault, readVault, saveVault, type VaultNote } from './vault.ts';

/**
 * El código por SMS, con Twilio Verify: el que llega a los teléfonos con el remitente «AUTHMSG».
 * Twilio inventa el código, lo manda y lo comprueba; aquí nunca se conoce, solo el número de la verificación.
 */

const API = 'https://verify.twilio.com/v2/Services';
const NAME = 'sms';

interface TwilioKey { service: string; id: string; secret: string }
export interface SmsStatus extends Partial<VaultNote> {
  source: 'boveda' | 'ninguna';
  /** Hay una guardada, pero ya no abre: hay que escribirla otra vez. */
  unreadable?: true;
}

/* ───────── la llave ───────── */

async function findKey(env: Env): Promise<{ key: TwilioKey | null; status: SmsStatus }> {
  const saved = await readVault<TwilioKey>(env, NAME);
  if (!saved?.value) return { key: null, status: { source: 'ninguna', ...(saved ? { unreadable: true } : {}) } };
  const { value, ...note } = saved;
  return { key: value, status: { source: 'boveda', ...note } };
}
export const smsStatus = async (env: Env): Promise<SmsStatus> => (await findKey(env)).status;

interface Answer { status: number; body: { code?: unknown; code_length?: unknown; sid?: unknown; status?: unknown } }
/** `null`: no contestó. Los errores de Twilio traen su número en `code`. */
async function ask(k: TwilioKey, path = '', form?: Record<string, string>): Promise<Answer | null> {
  try {
    const r = await fetch(`${API}/${k.service}${path}`, {
      method: form ? 'POST' : 'GET',
      headers: { accept: 'application/json', authorization: `Basic ${btoa(`${k.id}:${k.secret}`)}`, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
      ...(form ? { body: new URLSearchParams(form).toString() } : {}),
      // Seguir una redirección le daría la llave a otra dirección.
      redirect: 'manual',
      signal: AbortSignal.timeout(LIFE.smsMs),
    });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Answer['body'] };
  } catch {
    return null;
  }
}

/** Pregunta por el servicio: no manda nada ni cuesta. */
async function check(k: TwilioKey): Promise<void> {
  const r = await ask(k);
  if (r?.status === 200) {
    if (r.body.code_length === APP.digits) return;
    throw bad(`Ese servicio manda códigos de otro largo. En Twilio, ábralo y ponga el código en ${APP.digits} números.`);
  }
  if (r?.status === 401) throw new ApiError(400, 'llave_rechazada', 'Twilio no aceptó esa llave. Revise que el SID y el secreto sean de la misma llave y que estén completos.');
  if (r?.status === 403) throw new ApiError(400, 'llave_rechazada', 'Esa llave no tiene permiso de usar Verify. Haga una de tipo Standard.');
  if (r?.status === 404) throw new ApiError(400, 'llave_rechazada', 'La llave es de otra cuenta, o ese servicio de Verify no existe. Copie el que empieza con VA.');
  throw new ApiError(503, 'sin_respuesta', 'Twilio no contestó, así que no se pudo comprobar la llave. Pruebe de nuevo en un momento.');
}

/** Solo se guarda si Twilio la acepta: una llave mal copiada no reemplaza a una que sirve. */
export async function saveSms(env: Env, by: string, f: Fields): Promise<SmsStatus> {
  const text = (v: unknown, ok: RegExp): string => (typeof v === 'string' && ok.test(v.trim()) ? v.trim() : '');
  const key = { service: text(f.service, /^VA[0-9a-f]{32}$/i), id: text(f.id, /^(SK|AC)[0-9a-f]{32}$/i), secret: text(f.secret, /^[\w-]{16,128}$/) };
  if (!key.service) throw bad('El servicio de Verify empieza con VA y tiene 34 letras y números.');
  if (!key.id || !key.secret) throw bad('Copie completos el SID de la llave, que empieza con SK, y su secreto.');
  await check(key);
  await saveVault(env, by, NAME, key, key.id.slice(-4));
  return smsStatus(env);
}

export async function dropSms(env: Env, by: string): Promise<SmsStatus> {
  if (!(await dropVault(env, by, NAME))) throw notFound('Esa llave ya no está en la bóveda.');
  return smsStatus(env);
}

/** Un mensaje de verdad a un teléfono, para ver que llegue. Cuesta lo mismo que cualquiera. */
export async function testSms(env: Env, f: Fields): Promise<void> {
  const to = typeof f.phone === 'string' ? mobileOf(f.phone) : null;
  if (!to) throw bad('Escriba un celular de Honduras, con sus 8 números.');
  if ((await smsStatus(env)).source === 'ninguna') throw notFound('Todavía no hay una llave de Twilio.');
  await sendSms(env, to);
}

/* ───────── mandar y comprobar ───────── */

/**
 * "9999-0000" o "+504 9999 0000" → "+50499990000". Los fijos, que empiezan con 2, no reciben mensajes.
 * A otro país no se manda: hay quien pide códigos por miles para cobrar una parte de cada SMS caro.
 */
export function mobileOf(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  const local = digits.length === 11 && digits.startsWith('504') ? digits.slice(3) : digits;
  return /^[3-9]\d{7}$/.test(local) ? `+504${local}` : null;
}

const DAY = 24 * 60 * 60_000;
/** Cuenta antes de mandar. El día es de 24 horas desde el primer mensaje. */
async function withinBudget(env: Env): Promise<boolean> {
  const now = Date.now();
  const n = await env.DB.prepare(
    `INSERT INTO login_attempts (key, fails, first_at) VALUES (?1, 1, ?2)
     ON CONFLICT (key) DO UPDATE SET fails = CASE WHEN first_at <= ?3 THEN 1 ELSE fails + 1 END, first_at = CASE WHEN first_at <= ?3 THEN ?2 ELSE first_at END
     RETURNING fails`,
  ).bind(await sha256('sms del dia'), now, now - DAY).first<number>('fails');
  return n !== null && n <= APP.smsPerDay;
}

const unsent = (message: string): ApiError => new ApiError(503, 'sin_mensajes', message);
const OFFICE = 'Mientras tanto le atendemos en cualquiera de nuestras oficinas.';

/** Lo que Twilio contesta cuando no manda, dicho a quien espera el mensaje. */
function refusal(r: Answer | null): ApiError {
  switch (r?.body.code) {
    case 60203: return new ApiError(429, 'demasiados_intentos', 'Ya le mandamos varios códigos. Use el último que le llegó, o espere 10 minutos y pida otro.', 600);
    case 60200:
    case 60205: return new ApiError(409, 'sin_telefono', 'El teléfono que tenemos anotado no recibe mensajes. Pase por una oficina y lo cambiamos.');
    default: return unsent(`Ahora no pudimos mandarle el código. Pruebe de nuevo en un momento. ${OFFICE}`);
  }
}

/** Manda el código y devuelve con qué se comprueba después. */
export async function sendSms(env: Env, to: string): Promise<string> {
  const { key } = await findKey(env);
  if (!key) throw unsent(`Todavía no podemos mandarle el código a su teléfono. ${OFFICE}`);
  if (!(await withinBudget(env))) {
    console.error('sms: se llegó al tope de mensajes del día');
    throw unsent(`Hoy ya no podemos mandar más códigos. ${OFFICE}`);
  }
  const r = await ask(key, '/Verifications', { To: to, Channel: 'sms', Locale: 'es' });
  if (r && r.status < 300 && typeof r.body.sid === 'string' && /^VE[0-9a-f]{32}$/i.test(r.body.sid)) return r.body.sid;
  // El teléfono no va en el registro.
  console.error('sms: Twilio no lo mandó', r?.status ?? 'sin respuesta', r?.body.code ?? '');
  throw refusal(r);
}

/** `vencido`: ya se usó, pasaron 10 minutos o se equivocó cinco veces. Twilio la borra, y contesta que no existe. */
export async function checkSms(env: Env, sid: string, pin: string): Promise<'bien' | 'mal' | 'vencido'> {
  const { key } = await findKey(env);
  const r = key && (await ask(key, '/VerificationCheck', { VerificationSid: sid, Code: pin }));
  if (r && r.status < 300) return r.body.status === 'approved' ? 'bien' : r.body.status === 'pending' ? 'mal' : 'vencido';
  if (r && (r.status === 404 || r.body.code === 60202)) return 'vencido';
  console.error('sms: Twilio no lo comprobó', r?.status ?? 'sin respuesta', r?.body.code ?? '');
  throw new ApiError(503, 'sin_respuesta', 'No pudimos comprobar el código. Pruebe otra vez en un momento.');
}
