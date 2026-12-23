import { useEffect, useLayoutEffect } from 'preact/hooks';
import { stopMedia } from './media.ts';

const open = new Set<MediaStream>();
const ask = async (c: MediaStreamConstraints): Promise<MediaStream> => {
  const s = await navigator.mediaDevices.getUserMedia(c);
  open.add(s);
  return s;
};

/**
 * Para la página que tiene adentro al tótem: pide la cámara y el micrófono por él (vea `askSenses`)
 * y los suelta cuando cambia `visit`, por si el de adentro se fue sin hacerlo.
 */
export function useSenses(visit: unknown): void {
  useLayoutEffect(() => {
    if (navigator.mediaDevices) window.pedirSentidos = ask;
    return () => delete window.pedirSentidos;
  }, []);
  useEffect(() => () => {
    open.forEach(stopMedia);
    open.clear();
  }, [visit]);
}
