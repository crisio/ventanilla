/** Dónde guarda la app de pagos sus cosas en el teléfono. */
export const KEY_CODE = 'ventanilla.pagos.codigo';
export const KEY_STORE = 'ventanilla.pagos.datos';

/** Este teléfono, ya comprobado por el servidor. Lo leen la app, el tótem que se abre desde ella y el recibo. */
const KEY_APP = 'ventanilla.app';
export interface AppKey {
  token: string;
  /** «Ramón M.» */
  name: string;
}
export function appKey(): AppKey | null {
  try {
    const k = JSON.parse(localStorage.getItem(KEY_APP) ?? 'null') as Partial<AppKey> | null;
    return typeof k?.token === 'string' ? { token: k.token, name: String(k.name ?? '') } : null;
  } catch {
    return null;
  }
}
export function saveAppKey(k: AppKey | null): void {
  if (k) localStorage.setItem(KEY_APP, JSON.stringify(k));
  else localStorage.removeItem(KEY_APP);
}
