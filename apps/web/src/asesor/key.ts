/**
 * La contraseña nunca sale del equipo: se envía una clave derivada. El trabajo
 * pesado se hace aquí porque el Worker tiene muy poco presupuesto de CPU.
 */
const ROUNDS = 600_000;

export async function deriveKey(user: string, password: string): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode(`ventanilla:v1:${user.trim().toLowerCase()}`);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 256);
  return hex(bits);
}
export const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export const MIN_PASSWORD = 10;

/** Dice qué le falta a la contraseña; null si está bien. El servidor no puede revisarla porque nunca la ve. */
export function passwordProblem(password: string, user: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use al menos ${MIN_PASSWORD} caracteres; una frase corta funciona bien.`;
  const u = user.trim().toLowerCase();
  if (u.length >= 3 && password.toLowerCase().includes(u)) return 'No incluya su usuario en la contraseña.';
  if (new Set(password).size < 5) return 'Mezcle más letras: esa contraseña se adivina muy fácil.';
  return null;
}
