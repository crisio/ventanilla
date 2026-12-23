/**
 * Un teléfono guarda la página y sigue abriendo la de ayer. Al abrirla, y al volver a ella,
 * se pregunta si ya hay otra; si la hay, se recarga sola.
 */
const PARTS = /\/assets\/[\w.-]+/g;

/** Si `html` pide algún archivo que esta página no conoce, es de otra versión. */
export const isNewer = (html: string, mine: string): boolean => (html.match(PARTS) ?? []).some((p) => !mine.includes(p));

/** `idle`: si se puede recargar sin interrumpir a nadie. */
export function keepFresh(idle: () => boolean): void {
  // Solo una vez por versión: si lo que llega sigue sin cuadrar, no se queda recargando.
  const KEY = `ventanilla.version.${location.pathname}`;
  const check = async () => {
    if (!idle() || document.visibilityState !== 'visible') return;
    // `reload` también cambia lo que el navegador tenía guardado.
    const r = await fetch(location.href.split('#')[0]!, { cache: 'reload', signal: AbortSignal.timeout(8000) });
    if (!r.ok) return;
    const html = await r.text();
    const version = (html.match(PARTS) ?? []).join();
    if (!isNewer(html, document.documentElement.outerHTML) || !idle() || sessionStorage.getItem(KEY) === version) return;
    sessionStorage.setItem(KEY, version);
    location.reload();
  };
  const quiet = () => void check().catch(() => undefined);
  quiet();
  document.addEventListener('visibilitychange', quiet);
}
