import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { Alert, Hangup, Mic, MicOff, Shield, Video, VideoOff, Volume } from '../ui/icons.tsx';
import { AccountPanel } from './account.tsx';
import { SelfView, Spinner, useNow } from './bits.tsx';
import { Fibers } from './scene.tsx';
import type { Desk, LiveCall } from './desk.ts';
import { IncomingStrip } from './floor.tsx';
import { mediaHelp } from './mirror.tsx';
import { accountLine, clock, firstName, goalWords, openingLine, paymentLine, qualityWords, thePlace } from './words.ts';

export function CallScreen({ desk, live }: { desk: Desk; live: LiveCall }) {
  const { call } = live;
  const confirming = useSignal(false);

  const hangUp = () => {
    if (desk.paying.peek() && !confirming.peek()) confirming.value = true;
    else {
      confirming.value = false;
      desk.hangUp();
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') confirming.value = false;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input:not([type=checkbox]), textarea, select')) return;
      const k = e.key.toLowerCase();
      if (k === 'm') call.setMic(!call.micOn.peek());
      else if (k === 'v') call.setCam(!call.camOn.peek());
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [call]);
  useEffect(() => {
    if (!desk.paying.value) confirming.value = false;
  }, [desk.paying.value]);

  return (
    <main class="llamada">
      <Guidebook desk={desk} live={live} />
      <section class="ventana" aria-label="Cliente">
        <CustomerWindow desk={desk} live={live} />
        <div class="controles">
          {confirming.value ? (
            <HangupConfirm desk={desk} onStay={() => { confirming.value = false; }} onLeave={hangUp} />
          ) : (
            <>
              <button type="button" class="mando" aria-pressed={!call.micOn.value} title="Micrófono (M)" onClick={() => call.setMic(!call.micOn.peek())}>
                {call.micOn.value ? <Mic /> : <MicOff />}<span>{call.micOn.value ? 'Silenciarme' : 'Activar mi voz'}</span>
              </button>
              <button type="button" class="mando" aria-pressed={!call.camOn.value} title="Cámara (V)" onClick={() => call.setCam(!call.camOn.peek())}>
                {call.camOn.value ? <Video /> : <VideoOff />}<span>{call.camOn.value ? 'Apagar cámara' : 'Encender cámara'}</span>
              </button>
              <button type="button" class="mando mando-colgar" onClick={hangUp}><Hangup /><span>Colgar</span></button>
            </>
          )}
        </div>
      </section>
      <AccountPanel desk={desk} />
    </main>
  );
}

function HangupConfirm({ desk, onStay, onLeave }: { desk: Desk; onStay(): void; onLeave(): void }) {
  const card = desk.payment.value?.state === 'procesando';
  return (
    <div class="confirmar" role="alertdialog" aria-label="Hay un cobro en curso">
      <p>{card ? 'El banco está contestando. Espere el resultado.' : 'Si cuelga, el cobro se cancela.'}</p>
      <button type="button" class="mando" ref={(b) => b?.focus()} onClick={onStay}>Seguir en la llamada</button>
      <button type="button" class="mando mando-colgar" onClick={onLeave}>Colgar de todos modos</button>
    </div>
  );
}

/* ───────── la persona ───────── */

function CustomerWindow({ desk, live }: { desk: Desk; live: LiveCall }) {
  const { call } = live;
  const ref = useRef<HTMLVideoElement>(null);
  const silent = useSignal(false);
  const drawn = useSignal(false);
  const stream = call.remote.value;
  const media = call.remoteMedia.value;
  const state = call.state.value;

  useEffect(() => {
    const v = ref.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    v.play().then(() => { silent.value = false; }).catch((e: unknown) => {
      if (e instanceof DOMException && e.name === 'NotAllowedError') silent.value = true;
    });
  }, [stream]);
  useEffect(() => { drawn.value = false; }, [call]);

  const { app } = live.brief.kiosk;
  const paying = desk.paying.value;
  const name = desk.account.value ? firstName(desk.account.value.name) : null;
  const cover = !media.video && paying && !app ? (
    <div class="cortina cortina-privada">
      <Fibers />
      <span class="cortina-escudo"><Shield size={56} /></span>
      <h2>Video en pausa para proteger la clave</h2>
      <p>{name ? `${name} está` : 'El cliente está'} usando el lector. Nadie puede ver lo que marca, tampoco usted.</p>
      <p>Al cliente sí le llegan su cara y su voz. Siga mirando a la cámara y háblele con calma.</p>
    </div>
  ) : state === 'conectando' || !stream || (media.video && !drawn.value) ? (
    <div class="cortina">
      <Spinner />
      <h2>{live.resumed ? 'Volviendo a la llamada' : app ? `Llamando a ${app.name}` : `Abriendo la ventanilla en ${thePlace(live.brief.kiosk.place)}`}</h2>
      <p>Mire a la cámara; aparecerá en un momento.</p>
    </div>
  ) : !media.video ? (
    <div class="cortina">
      <VideoOff size={56} />
      <h2>{app ? 'Su teléfono' : 'El tótem'} no está enviando video</h2>
      <p>Puede seguir por voz. Pregúntele si lo ve a usted en la pantalla.</p>
    </div>
  ) : null;

  return (
    <div class="cliente">
      <video ref={ref} autoplay playsinline disablePictureInPicture onPlaying={(e) => { if (e.currentTarget.videoWidth) drawn.value = true; }} onResize={(e) => { if (e.currentTarget.videoWidth) drawn.value = true; }} />
      {cover}
      {!cover && (state === 'inestable' || state === 'perdida') && <p class="cliente-aviso" role="status"><Spinner /> {state === 'perdida' ? 'Se perdió la señal; intentando volver' : 'La señal va y viene'}</p>}
      {!media.audio && !cover && <p class="cliente-aviso" role="status"><MicOff size={20} /> {app ? 'Su teléfono' : 'El tótem'} no está enviando sonido</p>}
      {silent.value && (
        <button type="button" class="boton boton-principal cliente-sonido" onClick={() => void ref.current?.play().then(() => { silent.value = false; })}><Volume /> Escuchar al cliente</button>
      )}
    </div>
  );
}

/* ───────── a la izquierda: qué decir y qué ya se sabe ───────── */

/** Lo que tapa el difuminado de arriba; en asesor.css es lo mismo que separa un mensaje de otro. */
const FADE = 12;

/**
 * Lo último que dijo es lo que más importa: queda a la vista aunque un aviso le quite espacio.
 * Arriba siempre empieza un mensaje entero; medio renglón asomado parece una letra encimada.
 */
function History({ brief }: { brief: LiveCall['brief'] }) {
  const box = useRef<HTMLOListElement>(null);
  const above = useSignal(false);
  const cramped = useSignal(false);
  const look = () => { above.value = (box.current?.scrollTop ?? 0) > 1; };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = new ResizeObserver(() => {
      el.style.paddingBottom = '0';
      const end = el.scrollHeight - el.clientHeight;
      if (end > 0) {
        const items = [...el.children] as HTMLElement[];
        const from = (items.find((li) => li.offsetTop - FADE >= end) ?? items.at(-1)!).offsetTop - FADE;
        el.style.paddingBottom = `${Math.max(0, from - end)}px`;
        el.scrollTop = from;
      }
      // Con dos avisos en una pantalla baja no queda lugar ni para un mensaje: mejor nada que un título sin lista.
      cramped.value = el.clientHeight < 40;
      look();
    });
    size.observe(el);
    return () => size.disconnect();
  }, []);

  const said = brief.transcript;
  return (
    <div class="apuntador-historia" data-sin-lugar={cramped.value ? '' : undefined}>
      <div class="historia-titulo">
        <h2>{said.length ? 'Lo que ya habló con Lucía' : goalWords(brief.goal)}</h2>
        {above.value && <button type="button" onClick={() => box.current?.scrollTo({ top: 0, behavior: 'smooth' })}>Ver todo</button>}
      </div>
      {said.length ? (
        <ol tabIndex={0} aria-label="Conversación con Lucía" ref={box} onScroll={look}>
          {said.map((l, i) => (
            <li key={i} class={`dijo-${l.who}`}><span class="oculto">{l.who === 'cliente' ? 'Cliente:' : 'Lucía:'}</span>{l.text.replace(/\bL (?=\d)/g, 'L\u00a0')}</li>
          ))}
        </ol>
      ) : <p>No alcanzó a contarle nada a Lucía.</p>}
    </div>
  );
}

function Guidebook({ desk, live }: { desk: Desk; live: LiveCall }) {
  const { brief, call } = live;
  const p = desk.payment.value;
  const customer = desk.account.value?.name;
  // Se fija al contestar: que la frase no cambie mientras la está diciendo.
  const opening = useRef<string | null>(null);
  opening.current ??= openingLine({ now: desk.now(), operator: desk.operator.name, company: desk.company, customer, goal: brief.goal, resumed: live.resumed });
  const account = desk.account.value;
  const paying = p && !desk.unsure.value;
  const other = account && account.code !== brief.customerCode;
  const line = paying ? paymentLine(p, customer, desk.reactivated.value) : other ? accountLine(account) : opening.current;
  const m = desk.media.value;
  const problem = m.problem && !desk.mediaBusy.value ? mediaHelp(m.problem, desk.hasCam.value, desk.hasMic.value) : null;

  return (
    <aside class="apuntador">
      <div class="apuntador-frase" aria-live="polite">
        <h2>{paying || other ? 'Puede decirle' : 'Para empezar'}</h2>
        <p key={line}>{line}</p>
      </div>
      <History brief={brief} />
      <IncomingStrip desk={desk} />
      <div class="apuntador-usted">
        <SelfView stream={call.camOn.value ? m.stream : null} guide>
          {!call.camOn.value ? <div class="espejo-vacio"><VideoOff size={30} /><p>Cámara apagada</p></div>
            : !desk.hasCam.value ? <div class="espejo-vacio">{desk.mediaBusy.value ? <Spinner /> : <p>Sin cámara</p>}</div> : null}
        </SelfView>
        <div class="apuntador-senal">
          <CallClock desk={desk} live={live} />
          <Signal live={live} />
          {!call.micOn.value && <p class="mudo" role="status"><MicOff size={22} /> <b>El cliente no lo escucha</b></p>}
          {problem && <p class="mudo" role="alert"><Alert size={22} /> <span><b>{problem.title}.</b> <button type="button" class="boton boton-texto" onClick={() => void desk.openCamera()}>Volver a intentar</button></span></p>}
        </div>
      </div>
    </aside>
  );
}

function CallClock({ desk, live }: { desk: Desk; live: LiveCall }) {
  const now = useNow(desk);
  return <p class="reloj"><b class="cifra">{clock(now - live.since)}</b><span>{live.brief.kiosk.app ? 'Desde la app' : `${live.brief.kiosk.place}, ${live.brief.kiosk.name}`}</span></p>;
}

function Signal({ live }: { live: LiveCall }) {
  const q = qualityWords(live.call.state.value, live.call.stats.value, live.call.remoteMedia.value.video);
  return <p class={`senal senal-${q.tone}`} role="status"><i aria-hidden="true" /><span><b>{q.text}{q.hint && '.'}</b>{q.hint && <> {q.hint}</>}</span></p>;
}
