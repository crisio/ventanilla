import { pepperOf } from './auth.ts';
import { open, seal } from './crypto.ts';
import { auditStatement } from './data-d1.ts';

/**
 * La bóveda guarda llaves de otros servicios, escritas por un supervisor en la consola.
 * Solo recibe: ninguna ruta las devuelve, ni a quien las escribió. La base tiene el texto
 * cifrado y AUTH_PEPPER vive aparte, en el Worker: hacen falta los dos para abrirla.
 */

export interface VaultNote { hint: string; savedAt: number; savedBy: string | null }

/** `value: null` si hay algo guardado que ya no abre, porque AUTH_PEPPER cambió. */
export async function readVault<T>(env: Env, name: string): Promise<(VaultNote & { value: T | null }) | null> {
  const row = await env.DB.prepare(
    'SELECT v.sealed, v.hint, v.saved_at AS savedAt, o.name AS savedBy FROM vault v LEFT JOIN operators o ON o.id = v.saved_by WHERE v.name = ?1',
  ).bind(name).first<VaultNote & { sealed: string }>();
  if (!row) return null;
  const { sealed, ...note } = row;
  const text = env.AUTH_PEPPER ? await open(env.AUTH_PEPPER, name, sealed, 'boveda') : null;
  return { ...note, value: text === null ? null : (JSON.parse(text) as T) };
}

export async function saveVault(env: Env, by: string, name: string, value: object, hint: string): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO vault (name, sealed, hint, saved_at, saved_by) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed, hint = excluded.hint, saved_at = excluded.saved_at, saved_by = excluded.saved_by`,
    ).bind(name, await seal(pepperOf(env), name, JSON.stringify(value), 'boveda'), hint, now, by),
    auditStatement(env.DB, { at: now, actor: by, action: 'boveda.guardar', subject: name }),
  ]);
}

/** Las dos en un solo lote: nada se borra sin que quede quién lo hizo. */
export async function dropVault(env: Env, by: string, name: string): Promise<boolean> {
  const [, gone] = await env.DB.batch([
    env.DB.prepare("INSERT INTO audit (at, actor, action, subject) SELECT ?1, ?2, 'boveda.borrar', name FROM vault WHERE name = ?3").bind(Date.now(), by, name),
    env.DB.prepare('DELETE FROM vault WHERE name = ?1').bind(name),
  ]);
  return gone!.meta.changes === 1;
}
