import { useState } from 'preact/hooks';
import { BASE } from '../lib/config.ts';
import { install, installable, InstallSteps } from '../lib/instalar.tsx';
import { useSenses } from '../lib/sentidos.ts';
import { Download, Moon, Refresh, Sun } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';

/** Lo que mide un teléfono, de pie o acostado. Va también en `demo.css`. */
export const PHONE = '(max-width: 639px), (max-height: 500px)';

/**
 * En un teléfono la demostración es solo el tótem: se toca, se le habla y se usa, sin guion ni
 * consola. De día, el asesor que contesta es simulado. Cada visita empieza de cero.
 */
export function Solo() {
  const [visit, setVisit] = useState({ night: false, n: 0 });
  const go = (night: boolean) => setVisit({ night, n: visit.n + 1 });
  const mode = visit.night ? 'noche' : 'dia';
  useSenses(visit.n);
  return (
    <div class="demo solo" data-hora={mode} data-instalar={installable.value}>
      <h1 class="oculto">Demostración de Ventanilla</h1>
      <main class="escenario">
        <div class="mueble">
          <div class="marco">
            <i class="camara" />
            <div class="pantalla"><iframe key={visit.n} title="Pantalla del tótem" src={`${BASE}totem/?demo&marco=0&solo=${mode}`} allow="camera; microphone; autoplay; fullscreen; screen-wake-lock" /></div>
          </div>
        </div>
      </main>
      <footer class="barra">
        <a class="casa" href={BASE} aria-label="ASI, volver a la portada"><Logo alto="100%" tone="claro" /></a>
        {installable.value && <button type="button" class="b instalar" onClick={install}><Download size={18} />Instalar</button>}
        <div class="hora" role="group" aria-label="Hora de la demostración">
          <button type="button" aria-pressed={!visit.night} onClick={() => go(false)}><Sun size={18} />Día</button>
          <button type="button" aria-pressed={visit.night} onClick={() => go(true)}><Moon size={18} />Noche</button>
        </div>
        <button type="button" class="b" aria-label="Empezar de nuevo" title="Empezar de nuevo" onClick={() => go(visit.night)}><Refresh size={20} /></button>
      </footer>
      <InstallSteps />
    </div>
  );
}
