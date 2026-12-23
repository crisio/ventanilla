import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { X } from '../ui/icons.tsx';
import './instalar.css';

interface Prompt extends Event {
  prompt(): Promise<unknown>;
}

/** Ya abierta desde su ícono, sin las barras del navegador. */
export const INSTALLED = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
const APPLE = navigator.maxTouchPoints > 1 && /apple/i.test(navigator.vendor);

/** Android y las computadoras avisan que se puede instalar. Un iPhone no avisa: hay que explicarle los pasos. */
const offer = signal<Prompt | null>(null);
const steps = signal(false);
/** Hay cómo instalarla desde aquí. */
export const installable = signal(APPLE && !INSTALLED);
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  offer.value = e as Prompt;
  installable.value = true;
});
addEventListener('appinstalled', () => {
  offer.value = null;
  installable.value = false;
});

export function install(): void {
  const p = offer.value;
  if (!p) return void (steps.value = true);
  // Cada aviso sirve una sola vez.
  offer.value = null;
  installable.value = false;
  void p.prompt();
}

const Share = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3.500M8 7l4-4 4 4M8 10.500H6.500A1.5 1.5 0 0 0 5 12v7.500A1.5 1.5 0 0 0 6.500 21h11a1.5 1.5 0 0 0 1.500-1.500V12a1.5 1.5 0 0 0-1.500-1.500H16" /></svg>
);
const Plus = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.500v7M8.500 12h7" /></svg>
);

/** Los tres toques de un iPhone. */
export function InstallSteps() {
  const el = useRef<HTMLDialogElement>(null);
  const on = steps.value;
  useEffect(() => {
    if (on) el.current?.showModal();
    else el.current?.close();
  }, [on]);
  const close = () => (steps.value = false);
  return (
    <dialog ref={el} class="instalar-pasos" aria-labelledby="instalar-t" onClose={close} onClick={(e) => e.target === el.current && close()}>
      <div>
        <button type="button" class="instalar-x" aria-label="Cerrar" onClick={close}><X size={22} /></button>
        <h2 id="instalar-t">Póngala en su <b>pantalla de inicio</b></h2>
        <ol>
          <li><i><Share /></i><span>Toque <b>Compartir</b><small>Está abajo en Safari. Si no lo ve, toque antes los tres puntos.</small></span></li>
          <li><i><Plus /></i><span>Elija <b>Agregar a inicio</b><small>Deslice la lista hacia abajo hasta encontrarlo.</small></span></li>
          <li><i>3</i><span>Toque <b>Agregar</b><small>Se abre sola, a pantalla completa.</small></span></li>
        </ol>
      </div>
    </dialog>
  );
}
