import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { MediaProblem } from '../lib/media.ts';
import { Alert, Check, Volume } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import { askNotices, noticePermission } from './alerts.ts';
import { chime } from './audio.ts';
import { Arrow, LevelMeter, SelfView, Spinner } from './bits.tsx';
import type { Desk } from './desk.ts';
import { Fibers } from './scene.tsx';
import { plural } from './words.ts';

/** Qué falta y qué hacer, nombrando solo lo que de verdad falta. */
export function mediaHelp(problem: MediaProblem, hasCam: boolean, hasMic: boolean): { title: string; text: string } {
  const what = hasMic ? 'la cámara' : hasCam ? 'el micrófono' : 'la cámara y el micrófono';
  const a = hasMic ? 'una cámara' : hasCam ? 'un micrófono' : 'ni cámara ni micrófono';
  switch (problem) {
    case 'permiso': return { title: `El navegador tiene bloqueado el uso de ${what}`, text: 'Toque el ícono a la izquierda de la dirección, permita la cámara y el micrófono, y vuelva a intentar.' };
    case 'ocupado': return { title: `Otro programa está usando ${what}`, text: 'Cierre las otras videollamadas o programas de video y vuelva a intentar.' };
    case 'sin_equipo': return { title: `No encontramos ${a}`, text: 'Revise que esté bien conectado a esta computadora y vuelva a intentar.' };
    case 'no_soportado': return { title: 'Este navegador no puede usar la cámara', text: 'Abra la consola en Chrome, Edge o Firefox actualizado, con una dirección https.' };
  }
}

/** Antes de abrir la ventanilla uno se ve al espejo. */
export function Mirror({ desk }: { desk: Desk }) {
  const m = desk.media.value;
  const busy = desk.mediaBusy.value;
  const heard = useSignal(false);
  const quiet = useSignal(false);
  // Hasta conectarse no se sabe si esta cuenta ya atiende en otro equipo; mientras tanto no se enciende nada.
  const linked = desk.status.value === 'conectado';
  useEffect(() => {
    if (linked && !desk.media.peek().stream) void desk.openCamera();
  }, [desk, linked]);
  useEffect(() => {
    quiet.value = false;
    const t = setTimeout(() => { quiet.value = true; }, 6000);
    return () => clearTimeout(t);
  }, [m.stream]);

  const help = m.problem ? mediaHelp(m.problem, desk.hasCam.value, desk.hasMic.value) : null;
  const waiting = desk.queue.value.length;
  const using = (list: MediaDeviceInfo[], t: MediaStreamTrack | undefined): string => {
    const id = t?.getSettings().deviceId;
    return list.some((d) => d.deviceId === id) ? id! : '';
  };
  const cam = using(desk.cameras.value, m.stream?.getVideoTracks()[0]);
  const mic = using(desk.mics.value, m.stream?.getAudioTracks()[0]);
  const canGo = desk.hasMic.value && desk.status.value === 'conectado';

  return (
    <main class="revision">
      <section class="revision-vista" aria-label="Su cámara">
        <Fibers />
        <figure>
          <div class="revision-totem">
            <SelfView stream={m.stream} guide>
              {!desk.hasCam.value && (
                <div class="espejo-vacio">
                  {busy || desk.status.value === 'conectando' ? <><Spinner /><p>Abriendo la cámara</p></> : <p>{help ? 'Sin imagen' : 'La cámara está apagada'}</p>}
                </div>
              )}
            </SelfView>
          </div>
          <div class="revision-base"><Logo alto="20px" /></div>
          {desk.hasCam.value && <figcaption>Se ve como en un espejo. El cliente lo verá al derecho y de tamaño natural.</figcaption>}
        </figure>
      </section>

      <section class="revision-lado">
        <h1>Así lo van <span class="tono">a ver</span></h1>
        <p class="bajada">Ponga los ojos sobre la línea y llene la silueta. Cuando hable, mire a la cámara: el cliente sentirá que lo mira a él.</p>

        {help && !busy && (
          <div class="problema problema-grande" role="alert">
            <Alert />
            <div>
              <b>{help.title}</b>
              <p>{help.text}</p>
              <button type="button" class="boton" onClick={() => void desk.openCamera()}>Volver a intentar</button>
            </div>
          </div>
        )}

        <div class="revision-equipo">
          <label class="campo">
            <span>Cámara</span>
            <select disabled={desk.cameras.value.length === 0} value={cam} onChange={(e) => void desk.openCamera({ cameraId: e.currentTarget.value })}>
              {!cam && <option value="">{desk.cameras.value.length ? 'Elija una cámara' : 'Ninguna'}</option>}
              {desk.cameras.value.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Cámara ${i + 1}`}</option>)}
            </select>
          </label>
          <label class="campo">
            <span>Micrófono</span>
            <select disabled={desk.mics.value.length === 0} value={mic} onChange={(e) => void desk.openCamera({ micId: e.currentTarget.value })}>
              {!mic && <option value="">{desk.mics.value.length ? 'Elija un micrófono' : 'Ninguno'}</option>}
              {desk.mics.value.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Micrófono ${i + 1}`}</option>)}
            </select>
          </label>
        </div>

        <div class="revision-voz">
          <LevelMeter stream={m.stream} onHeard={(h) => { heard.value = h; }} />
          <p class={heard.value ? 'bien' : ''} aria-live="polite">
            {!desk.hasMic.value ? 'Sin micrófono no puede atender.'
              : heard.value ? <><Check size={20} /> Se le escucha bien</>
              : quiet.value ? 'No le escuchamos. Hable más fuerte o elija otro micrófono.'
              : 'Diga algo en voz alta para probar.'}
          </p>
        </div>

        <div class="revision-avisos">
          <button type="button" class="boton" onClick={() => chime()}><Volume /> Probar el timbre</button>
          {noticePermission.value === 'default' && <button type="button" class="boton" onClick={() => void askNotices()}>Avisarme también en otras ventanas</button>}
          {noticePermission.value === 'granted' && <p class="bien"><Check size={20} /> También le avisaremos en otras ventanas</p>}
          {noticePermission.value === 'denied' && <p>Los avisos del navegador están bloqueados; sonará el timbre.</p>}
        </div>

        <div class="revision-listo">
          <button type="button" class="boton boton-principal boton-grande" disabled={!canGo} onClick={() => desk.setAvailable(true)}>
            {desk.hasCam.value || !desk.hasMic.value ? 'Estoy disponible' : 'Atender solo con voz'} <Arrow />
          </button>
          {waiting > 0 && <p class="espera-aviso">{plural(waiting, 'persona está esperando', 'personas están esperando')} ahora mismo.</p>}
        </div>
      </section>
    </main>
  );
}
