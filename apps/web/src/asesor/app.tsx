import { type Signal, useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect } from 'preact/hooks';
import { IS_LOCAL } from '../lib/config.ts';
import { Alert, Settings, Volume, VolumeOff, WifiOff, X } from '../ui/icons.tsx';
import { Wordmark } from '../ui/logo.tsx';
import { Access } from './access.tsx';
import { Admin, type AdminDoor, pendingCount, refreshPending } from './admin.tsx';
import { chime, ringOn } from './audio.ts';
import { Arrow, Spinner } from './bits.tsx';
import { CallScreen } from './call.tsx';
import type { Desk } from './desk.ts';
import { Elsewhere, Leave, Places } from './enlace.tsx';
import { Floor, useAnswerKey } from './floor.tsx';
import { Mirror } from './mirror.tsx';
import { invite, leave, session, settle, start, takeBack, takeInvite, type Session } from './session.ts';
import { initials } from './words.ts';

export function App() {
  const boot = useSignal<string>('cargando');
  const go = () => {
    boot.value = 'cargando';
    start().then(
      () => { boot.value = 'listo'; },
      () => { boot.value = 'Puede ser su internet o que el servidor se esté reiniciando.'; },
    );
  };
  useEffect(() => {
    if (takeInvite() !== 'recarga') go();
    // Pegaron un enlace con la página ya abierta.
    const pasted = () => { if (takeInvite() === 'llego') go(); };
    // Si salió sin red, la sesión se cierra ahora. Y si era la última puerta, se le pregunta.
    const online = () => void settle().then((stuck) => { if (stuck.length && !session.value && invite.value === null) go(); });
    addEventListener('hashchange', pasted);
    addEventListener('online', online);
    return () => {
      removeEventListener('hashchange', pasted);
      removeEventListener('online', online);
    };
  }, []);
  const s = session.value;
  // Con un enlace por delante, primero escoge; a media llamada no se le interrumpe.
  if (!s || (invite.value !== null && !s.desk.live.value)) return <Access boot={boot.value} retry={go} />;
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
  if (status === 'en_llamada') return <Elsewhere desk={desk} />;
  return (
    <>
      {live ? <CallScreen desk={desk} live={live} /> : <Office s={s} />}
      <Messages desk={desk} />
    </>
  );
}

/** Lo que se ve entre llamadas. */
function Office({ s }: { s: Session }) {
  const { desk } = s;
  const admin = useSignal<AdminDoor | null>(null);
  return (
    <div class="oficina">
      <Bar s={s} admin={admin} />
      <NetStrip desk={desk} />
      {desk.ready.value ? <Floor desk={desk} addKiosk={!IS_LOCAL && s.role === 'supervisor' ? () => { admin.value = 'totem'; } : undefined} /> : <Mirror desk={desk} />}
    </div>
  );
}

function Bar({ s, admin }: { s: Session; admin: Signal<AdminDoor | null> }) {
  const { desk } = s;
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
          <button type="button" class="boton boton-texto" aria-label={n > 0 ? `${drawer}, ${n} por resolver` : drawer} title={drawer} onClick={() => { admin.value = 'menu'; }}>
            <Settings /><span>{drawer}</span>{n > 0 && <b class="cuenta-n">{n}</b>}
          </button>
        )}
        <p class="barra-quien" data-disponible={desk.ready.value && on ? '' : undefined}><i aria-hidden="true">{initials(desk.operator.name)}</i><b>{desk.operator.name}</b><span>{desk.operator.title}</span></p>
        <Leave s={s} />
      </div>
      {admin.value && <Admin s={s} door={admin.value} onClose={() => { admin.value = null; }} />}
    </header>
  );
}

function Replaced() {
  return (
    <Places>
      <h1>Esta cuenta se abrió <span class="tono">en otra ventana o en otro equipo</span></h1>
      <p>Solo se atiende desde un lugar a la vez. Puede cerrar esta ventana, o seguir trabajando aquí.</p>
      <div class="enlace-botones"><button type="button" class="boton boton-principal boton-grande" onClick={takeBack}>Seguir aquí <Arrow /></button></div>
    </Places>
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
