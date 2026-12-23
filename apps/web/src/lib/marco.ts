/**
 * GitHub Pages no permite la cabecera que impide incrustar una página en otra. Dentro
 * de un sitio ajeno, alguien podría poner botones transparentes encima de la consola;
 * por eso las pantallas se niegan a abrir ahí. La demostración sí las incrusta: es el mismo sitio.
 */
export function refuseForeignFrame(): void {
  if (window.top === window.self) return;
  try {
    if (window.top?.location.origin === location.origin) return;
  } catch {
    // El navegador no deja leer la página de afuera: es de otro sitio.
  }
  document.documentElement.replaceChildren();
  throw new Error('Esta pantalla no se abre dentro de otro sitio.');
}
