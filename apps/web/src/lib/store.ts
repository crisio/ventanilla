type Where = 'sessionStorage' | 'localStorage';

/** Hay navegadores que no dejan guardar nada, y ahí hasta leer falla. Se trabaja igual, sin recordar. */
export function recall(where: Where, key: string): string | null {
  try {
    return window[where].getItem(key);
  } catch {
    return null;
  }
}

/** Con `null`, borra. `false` si el navegador no lo dejó guardar. */
export function keep(where: Where, key: string, value: string | null): boolean {
  try {
    if (value === null) window[where].removeItem(key);
    else window[where].setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
