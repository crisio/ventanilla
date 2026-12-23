import { BASE } from './config.ts';

/** Guarda la aplicación para que abra al instante y sin red. La página siempre se busca primero en internet: nunca queda vieja. */
export function keepOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || window !== window.top) return;
  const go = () => void navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE, updateViaCache: 'none' }).catch((e: unknown) => console.warn('[sin red] no se pudo guardar', e));
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}
