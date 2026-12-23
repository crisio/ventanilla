import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import { IS_LOCAL } from '../lib/config.ts';
import { Alert, Exit, Settings, Volume, VolumeOff, WifiOff, X } from '../ui/icons.tsx';
import { Logo, Wordmark } from '../ui/logo.tsx';
import { Access } from './access.tsx';
import { Admin, pendingCount, refreshPending } from './admin.tsx';
import { chime, ringOn } from './audio.ts';
import { Spinner } from './bits.tsx';
import { CallScreen } from './call.tsx';
import type { Desk } from './desk.ts';
import { Floor, useAnswerKey } from './floor.tsx';
import { Mirror } from './mirror.tsx';
import { Fibers } from './scene.tsx';
import { leave, session, start, takeBack, type Session } from './session.ts';

export function App() {
  const boot = useSignal<string>('cargando');
  const go = () => {
    boot.value = 'cargando';
    start().then(
      () => { boot.value = 'listo'; },
      () => { boot.value = 'Puede ser su internet o que el servidor se esté reiniciando.'; },
    );
  };
  useEffect(go, []);
  const s = session.value;
  if (!s) return <Access boot={boot.value} retry={go} />;
  return <Console key={s.desk} s={s} />;
}

function Console({ s }: { s: Session }) {
  const { desk } = s;
  const status = desk.status.value;
  const live = desk.live.value;
  useAnswerKey(desk);

  useEffect(() => {
    if (status === 'no_autorizado') leave('Su sesión terminó. Entre otra vez para seguir atendiendo.');
  }, [status]);
  useEffect(() => {
    if (!live) return;
    const hold = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', hold);
    return () => removeEventListener('beforeunload', hold);
  }, [!live]);
  useEffect(() => {
    if (!s.token || live) return;
    void refreshPending(s.token);
    const t = setInterval(() => void refreshPending(s.token), 120_000);
    return () => clearInterval(t);
  }, [s.token, !live]);

  // En una pantalla chica cada etapa empieza desde arriba: el cliente, no la cuenta.
  useLayoutEffect(() => scrollTo(0, 0), [!live, desk.ready.value]);

  if (status === 'reemplazado') return <Replaced />;
  return (
    <>
      {live ? <CallScreen desk={desk} live={live} /> : (
        <div class="oficina">
          <Bar s={s} />
          <NetStrip desk={desk} />
          {desk.ready.value ? <Floor desk={desk} /> : <Mirror desk={desk} />}
        </div>
      )}
      <Messages desk={desk} />
    </>
  );
}

function Bar({ s }: { s: Session }) {
  const { desk } = s;
  const admin = useSignal(false);
  const on = desk.wantAvailable.value;
  const n = pendingCount.value;
  const bell = ringOn.value ? 'Timbre encendido' : 'Timbre apagado';
  const drawer = s.role === 'supervisor' ? 'Administrar' : 'Pendientes';
  return (
    <header class="barra">
      <Wordmark alto={30} />
      {desk.ready.value && (
        <div class="turno" role="radiogroup" aria-label="Su disponibilidad">
          <button type="button" role="radio" aria-checked={on} onClick={() => desk.setAvailable(true)}>Disponible</button>
          <button type="button" role="radio" aria-checked={!on} onClick={() => desk.setAvailable(false)}>En pausa</button>
        </div>
      )}
      {desk.simulated.value && <p class="barra-demo">Demostración, cobros simulados</p>}
      <div class="barra-fin">
        <button type="button" class="boton boton-texto barra-timbre" aria-label={bell} title={bell} onClick={() => { ringOn.value = !ringOn.value; if (ringOn.value) chime(); }}>
          {ringOn.value ? <Volume /> : <VolumeOff />}<span>{bell}</span>
        </button>
        {!IS_LOCAL && (
          <button type="button" class="boton boton-texto" aria-label={n > 0 ? `${drawer}, ${n} por resolver` : drawer} title={drawer} onClick={() => { admin.value = true; }}>
            <Settings /><span>{drawer}</span>{n > 0 && <b class="cuenta-n">{n}</b>}
          </button>
        )}
        <p class="barra-quien" data-disponible={desk.ready.value && on ? '' : undefined}><i aria-hidden="true">{initials(desk.operator.name)}</i><b>{desk.operator.name}</b><span>{desk.operator.title}</span></p>
        <button type="button" class="boton boton-texto" aria-label="Salir" title="Salir" onClick={() => leave()}><Exit /><span>Salir</span></button>
      </div>
      {admin.value && <Admin s={s} onClose={() => { admin.value = false; }} />}
    </header>
  );
}

const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');

function Replaced() {
  return (
    <main class="reemplazo">
      <Fibers tone="suave" />
      <Logo alto={72} />
      <h1>Usted abrió la consola <span class="tono">en otra ventana</span></h1>
      <p>Solo una puede recibir llamadas. Puede cerrar esta, o seguir trabajando aquí.</p>
      <button type="button" class="boton boton-principal boton-grande" onClick={takeBack}>Seguir en esta ventana</button>
    </main>
  );
}

/** Al abrir, «conectando» dura un instante: no hace falta asustar a nadie. */
function useOffline(desk: Desk): boolean {
  const s = desk.status.value;
  const slow = useSignal(false);
  useEffect(() => {
    slow.value = false;
    if (s !== 'conectando') return;
    const t = setTimeout(() => { slow.value = true; }, 2500);
    return () => clearTimeout(t);
  }, [s]);
  return s === 'sin_conexion' || slow.value;
}

const NetWords = ({ desk }: { desk: Desk }) => (
  <>{desk.status.value === 'sin_conexion' ? <WifiOff /> : <Spinner />}<span><b>Sin conexión con el servidor.</b> Reintentando; {desk.live.value ? 'la videollamada puede seguir mientras tanto.' : 'no le llegarán llamadas hasta que vuelva.'}</span></>
);

/** En la sala va arriba, a todo el ancho: abajo taparía los tótems. */
function NetStrip({ desk }: { desk: Desk }) {
  const offline = useOffline(desk);
  return <div role="status">{offline && <p class="franja-red"><NetWords desk={desk} /></p>}</div>;
}

function Messages({ desk }: { desk: Desk }) {
  const n = desk.notice.value;
  const offline = useOffline(desk);
  const live = !!desk.live.value;
  return (
    <div class={`mensajes ${live ? 'mensajes-llamada' : ''}`}>
      <div role="status">{live && offline && <p class="mensaje mensaje-red"><NetWords desk={desk} /></p>}</div>
      <div role="alert">
        {n && (
          <p key={n.id} class={`mensaje mensaje-${n.tone}`}>{n.tone === 'error' && <Alert />}<span>{n.text}</span><button type="button" class="mensaje-cerrar" aria-label="Cerrar mensaje" onClick={() => { desk.notice.value = null; }}><X /></button></p>
        )}
      </div>
    </div>
  );
}
