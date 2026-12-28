/** Primitivas de seguridad. Todo sale de WebCrypto; aquí no se inventa nada. */

const utf8 = new TextEncoder();

export const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));
const b64url = (b: Uint8Array): string => b.toBase64({ alphabet: 'base64url', omitPadding: true });
const fromB64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.fromBase64(s, { alphabet: 'base64url' });

/** 256 bits al azar. El prefijo solo dice de quién es ("vt_" tótem, "vc_" cliente con la app, "va_" asesor, "ve_" enlace para entrar). */
export const randomToken = (prefix = ''): string => prefix + b64url(randomBytes(32));
/** Parejo: se descartan los bytes que harían salir unos números más que otros. */
export function randomDigits(n: number): string {
  let out = '';
  while (out.length < n) for (const b of randomBytes(n)) if (b < 250 && out.length < n) out += String(b % 10);
  return out;
}
export const randomHex = (bytes: number): string => randomBytes(bytes).toHex();

/** Sin I, L, O ni U: se lee en una pantalla y se escribe en otra. 32 letras = 5 bits exactos cada una. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const pairingCode = (): string => [...randomBytes(8)].map((b) => ALPHABET[b & 31]).join('');
/** Perdona guiones, minúsculas y las confusiones de siempre. `null` si no puede ser un código. */
export function readPairingCode(raw: string): string | null {
  const c = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(c) ? c : null;
}

export const sha256 = async (text: string): Promise<string> => new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text))).toHex();

export async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(text))).toHex();
}

/** Compara sin revelar en cuánto se parecen, ni siquiera el largo. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', utf8.encode(a)), crypto.subtle.digest('SHA-256', utf8.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

/** Cada uso tiene su propia clave: lo cifrado para uno no abre en el otro. */
type Use = 'secreto-del-puente' | 'boveda';

async function sealingKey(pepper: string, use: Use): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8.encode(pepper), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('ventanilla:v1'), info: utf8.encode(use) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Cifra atado a `owner`: el secreto de un tótem copiado en la fila de otro no abre. */
export async function seal(pepper: string, owner: string, text: string, use: Use = 'secreto-del-puente'): Promise<string> {
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(owner) }, await sealingKey(pepper, use), utf8.encode(text));
  return `v1.${b64url(iv)}.${b64url(new Uint8Array(data))}`;
}

export async function open(pepper: string, owner: string, sealed: string, use: Use = 'secreto-del-puente'): Promise<string | null> {
  const [version, iv, data] = sealed.split('.');
  if (version !== 'v1' || !iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv), additionalData: utf8.encode(owner) }, await sealingKey(pepper, use), fromB64url(data));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
