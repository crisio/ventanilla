import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { KioskStatus, SessionBrief } from '@ventanilla/core';
import { IS_LOCAL, page } from '../lib/config.ts';
import { Alert, Check, Phone, Video } from '../ui/icons.tsx';
import { Arrow, SelfView, Spinner, useNow } from './bits.tsx';
import type { Desk, WrapUp } from './desk.ts';
import { mediaHelp } from './mirror.tsx';
import { Dot, Fibers, Kiosk, kioskState } from './scene.tsx';
import { callerLine, clock, customerQuotes, goalWords, hourNow, money, plural, shortName, spokenTime, summaryText, ofPlace, thePlace, troubleWords } from './words.ts';

export function Floor({ desk, addKiosk }: { desk: Desk; addKiosk?: (() => void) | undefined }) {
  const now = useNow(desk);
  const queue = desk.queue.value;
  const first = queue[0];
  const hour = hourNow(now);
  const sky = hour >= 6 && hour < 17 ? 'dia' : hour >= 17 && hour < 18.5 ? 'tarde' : 'noche';
  const wrap = desk.wrap.value;

  return (
    <main class="sala" data-cielo={sky} data-llaman={first ? '' : undefined}>
      <Fibers tone={first ? 'blanco' : sky === 'noche' ? 'luz' : 'suave'} />
      <section class="cielo" aria-live="polite">
        {first ? <Waiting desk={desk} first={first} rest={queue.slice(1)} now={now} />
          : wrap ? <Wrap desk={desk} wrap={wrap} />
          : desk.wantAvailable.value ? <Calm desk={desk} />
          : <Paused desk={desk} />}
        {first ? <Caller desk={desk} first={first} /> : desk.wantAvailable.value ? <Ready desk={desk} /> : <Dot waves="apagadas" class="punto-pausa"><PauseMark /></Dot>}
      </section>
      <Kiosks desk={desk} now={now} add={addKiosk} />
    </main>
  );
}

/* ───────── arriba: qué está pasando ───────── */

function Waiting({ desk, first, rest, now }: { desk: Desk; first: SessionBrief; rest: SessionBrief[]; now: number }) {
  const quotes = customerQuotes(first, 2);
  const busy = desk.answering.value;
  const cannot = !!busy || desk.status.value !== 'conectado';
  const wrap = desk.wrap.value;
  return (
    <div class="llaman">
      {wrap && <WrapLine desk={desk} wrap={wrap} />}
      <h1>{callerLine(first.kiosk)}</h1>
      <p class="llaman-motivo">{goalWords(first.goal)}{first.kiosk.app ? `. Código ${first.kiosk.app.code}, comprobado con su teléfono` : first.customerCode ? `. Ya dio su código: ${first.customerCode}` : ''}</p>
      {quotes.length > 0 && (
        <ul class="llaman-dijo" aria-label="Lo que ya le dijo a Lucía">
          {quotes.map((q, i) => <li key={i}>{q}</li>)}
        </ul>
      )}
      <div class="llaman-accion">
        <button type="button" class="boton boton-atender" disabled={cannot} onClick={() => desk.answer(first.sessionId)}>
          {busy === first.sessionId ? <><Spinner /> Conectando</> : <><Video size={34} /> Atender</>}
        </button>
        <p class="llaman-reloj"><b class="cifra">{clock(now - (first.waitingSince ?? now))}</b> esperando</p>
      </div>
      {rest.length > 0 && (
        <ul class="llaman-resto" aria-label="También esperan">
          {rest.map((b) => (
            <li key={b.sessionId}>
              <span><b>{b.kiosk.app ? `${b.kiosk.app.name}, en la app` : b.kiosk.place}</b>, {goalWords(b.goal).toLowerCase()}</span>
              <span class="cifra">{clock(now - (b.waitingSince ?? now))}</span>
              <button type="button" class="boton" disabled={cannot} onClick={() => desk.answer(b.sessionId)}>Atender aquí primero</button>
            </li>
          ))}
        </ul>
      )}
      <Ready desk={desk} />
    </div>
  );
}

/** Quien espera: de pie frente a su tótem, o en la pantalla de su teléfono, con las ondas del logo saliendo de la pantalla. */
function Caller({ desk, first }: { desk: Desk; first: SessionBrief }) {
  const index = Math.max(0, desk.kiosks.value?.findIndex((k) => k.id === first.kiosk.id) ?? 0);
  return <div class="llaman-dibujo"><Kiosk state="espera" index={index} grande app={!!first.kiosk.app} /></div>;
}

const PauseMark = () => <svg viewBox="0 0 100 100" aria-hidden="true"><path d="M39 33v34M61 33v34" stroke="currentColor" stroke-width="10" stroke-linecap="round" /></svg>;

function Calm({ desk }: { desk: Desk }) {
  const a = desk.availability.value;
  const others = Math.max(0, (a?.free ?? 1) - 1);
  return (
    <div class="calma">
      <h1>Nadie está <span class="tono">esperando</span></h1>
      <p>Lucía recibe a quien llegue. Apenas alguien pida una persona, sonará el timbre aquí.</p>
      <p>{others === 0 ? 'Por ahora solo usted está disponible.' : `Con usted hay ${plural(others + 1, 'asesor disponible', 'asesores disponibles')}.`}</p>
      {a && !a.open && <p>La oficina está cerrada; los clientes todavía pueden pedir hablar con usted.</p>}
    </div>
  );
}

function Paused({ desk }: { desk: Desk }) {
  return (
    <div class="calma">
      <h1>Está <span class="tono">en pausa</span></h1>
      <p>Su cámara está apagada y Lucía no le pasará a nadie.</p>
      <button type="button" class="boton boton-principal boton-grande" onClick={() => desk.setAvailable(true)}>Volver a estar disponible <Arrow /></button>
    </div>
  );
}

/** Cierre de la atención: pequeño, y desaparece solo si llega alguien más. */
function Wrap({ desk, wrap }: { desk: Desk; wrap: WrapUp }) {
  const paid = wrap.payments.reduce((n, p) => n + p.amountCents, 0);
  const auth = wrap.payments.map((p) => p.authCode).filter(Boolean).join(', ');
  const lost = wrap.reason === 'se_corto';
  return (
    <div class="cierre">
      <h1>{lost ? <>Se cortó <span class="tono">la llamada</span></> : <>Terminó con <span class="tono">{wrap.who ? shortName(wrap.who) : `el cliente ${ofPlace(wrap.place)}`}</span></>}</h1>
      <p>
        {lost ? wrap.app ? 'Su teléfono perdió la conexión. Si vuelve a llamar, aparecerá aquí.' : `El tótem ${ofPlace(wrap.place)} perdió la conexión. Si la persona sigue ahí, volverá a aparecer aquí.` : `Hablaron ${spokenTime(wrap.ms)}.${wrap.reason === 'colgo_cliente' ? ' El cliente colgó.' : ''}`}
      </p>
      {paid > 0 && (
        <p class="cierre-pago"><i><Check size={26} /></i> <span>Pagó <b class="cifra">{money(paid)}</b>{wrap.payments.some((p) => p.simulated) ? ' (simulado)' : ''}{auth ? <>, autorización <b class="cifra">{auth}</b></> : ''}{wrap.reactivated ? '. Su internet quedó reactivado.' : '.'}</span></p>
      )}
      {wrap.inFlight && <InFlight wrap={wrap} />}
      <div class="cierre-botones">
        <button type="button" class="boton boton-principal boton-grande" ref={(b) => b?.focus({ preventScroll: true })} onClick={() => { desk.wrap.value = null; }}>
          {desk.wantAvailable.value ? 'Seguir atendiendo' : 'Cerrar'}
        </button>
        <CopySummary desk={desk} wrap={wrap} />
        {desk.wantAvailable.value && <button type="button" class="boton" onClick={() => { desk.wrap.value = null; desk.setAvailable(false); }}>Tomar una pausa</button>}
      </div>
    </div>
  );
}

const InFlight = ({ wrap }: { wrap: WrapUp }) => (
  <p class="problema" role="alert"><Alert /> <span>La llamada terminó sin saber si el banco cobró. Revise la cuenta {wrap.inFlight?.customerCode} antes de volver a cobrar {money(wrap.inFlight?.amountCents ?? 0)}.</span></p>
);

function WrapLine({ desk, wrap }: { desk: Desk; wrap: WrapUp }) {
  const paid = wrap.payments.reduce((n, p) => n + p.amountCents, 0);
  return (
    <>
      <p class="cierre-linea">
        <span>Terminó con {wrap.who ? shortName(wrap.who) : `el cliente ${ofPlace(wrap.place)}`}{paid ? `: pagó ${money(paid)}` : ''}.</span>
        <CopySummary desk={desk} wrap={wrap} />
      </p>
      {wrap.inFlight && <InFlight wrap={wrap} />}
    </>
  );
}

function CopySummary({ desk, wrap }: { desk: Desk; wrap: WrapUp }) {
  const done = useSignal(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(wrap, desk.operator.name, desk.now()));
      done.value = true;
    } catch {
      desk.say('El navegador no dejó copiar el resumen. Permita el portapapeles e intente otra vez.', 'error');
    }
  };
  return <button type="button" class="boton" onClick={() => void copy()}>{done.value ? <><Check /> Resumen copiado</> : 'Copiar resumen'}</button>;
}

/** Cómo está usted: su cámara, abierta para contestar al instante. */
function Ready({ desk }: { desk: Desk }) {
  const m = desk.media.value;
  if (!desk.wantAvailable.value) return null;
  const help = m.problem && !desk.mediaBusy.value ? mediaHelp(m.problem, desk.hasCam.value, desk.hasMic.value) : null;
  return (
    <aside class="listo" aria-label="Su cámara">
      <Dot waves={help ? 'apagadas' : 'vivas'}>
        <SelfView stream={m.stream}>
          {!desk.hasCam.value && <div class="espejo-vacio">{desk.mediaBusy.value ? <Spinner /> : <p>Sin cámara</p>}</div>}
        </SelfView>
      </Dot>
      <div class="listo-texto">
        {help ? <p class="listo-mal"><b>{help.title}.</b> {help.text}</p> : <p>Su cámara está lista. Nadie lo ve hasta que atienda.</p>}
        <button type="button" class="boton boton-texto" onClick={() => { desk.setAvailable(false); desk.ready.value = false; }}>Revisar cámara y micrófono</button>
      </div>
    </aside>
  );
}

/* ───────── abajo: los tótems, conectados por el mismo hilo ───────── */

function Kiosks({ desk, now, add }: { desk: Desk; now: number; add?: (() => void) | undefined }) {
  const list = desk.kiosks.value;
  const since = new Map(desk.queue.value.map((b) => [b.kiosk.id, b.waitingSince]));
  const n = list?.length ?? 0;
  return (
    <section class="totems" aria-label="Tótems" style={{ '--n': n }} data-franja={n > 0 && (n > 5 || desk.queue.value.length > 0 || !!desk.wrap.value?.inFlight) ? '' : undefined}>
      {list && list.length === 0 && <Kiosk state="vacio" />}
      {list && list.length === 0 && (
        <div class="totems-vacio">
          {add ? <><p>Todavía no hay ningún tótem conectado.</p><button type="button" class="boton boton-principal" onClick={add}>Agregar un tótem</button></>
            : <p>{IS_LOCAL ? <>Todavía no hay ningún tótem encendido. <a href={page('totem/')} target="_blank" rel="noopener">Abrir el tótem en otra ventana</a></> : 'Todavía no hay ningún tótem conectado. Un supervisor los agrega desde Administrar.'}</p>}
        </div>
      )}
      <ul>
        {list?.map((k, i) => {
          const state = kioskState(k);
          const at = since.get(k.id);
          return (
            <li key={k.id} data-estado={state}>
              <Kiosk state={state} index={i} />
              <p><b>{k.place}</b><span>{k.name}</span><em>{stateWords(k)}{state === 'espera' && at ? <span class="cifra"> {clock(now - at)}</span> : ''}</em>{k.trouble && state !== 'apagado' && <strong>{troubleWords(k.trouble)}</strong>}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function stateWords(k: KioskStatus): string {
  switch (kioskState(k)) {
    case 'apagado': return 'Sin conexión';
    case 'solo': return 'Nadie enfrente';
    case 'gente': return 'Alguien enfrente';
    case 'lucia': return 'Habla con Lucía';
    case 'espera': return 'Espera';
    case 'llamada': return `En llamada con ${k.operatorName ? shortName(k.operatorName) : 'un asesor'}`;
  }
}

/** Enter contesta a quien lleva más tiempo esperando. */
export function useAnswerKey(desk: Desk): void {
  useEffect(() => {
    // Un botón conserva el foco después de un clic. Solo se respeta su Enter si se llegó a él con
    // el teclado. No sirve :focus-visible: Chrome lo enciende con cualquier tecla, antes del evento.
    let byKeyboard = false;
    const onPointer = () => { byKeyboard = false; };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') byKeyboard = true;
      if (e.key !== 'Enter' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = (e.target as HTMLElement | null)?.closest?.('button, a, input, select, textarea, dialog');
      if (el && (!el.matches('button, a') || el.closest('dialog') || byKeyboard)) return;
      const first = desk.queue.peek()[0];
      if (!first || desk.live.peek()) return;
      e.preventDefault();
      desk.answer(first.sessionId);
    };
    addEventListener('pointerdown', onPointer, true);
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('pointerdown', onPointer, true);
      removeEventListener('keydown', onKey);
    };
  }, [desk]);
}

export const IncomingStrip = ({ desk }: { desk: Desk }) => {
  const now = useNow(desk);
  const q = desk.queue.value;
  if (!q.length) return null;
  return <p class="otros" role="status"><Phone size={20} /> <span>{q.length === 1 ? `Otra persona espera en ${thePlace(q[0]!.kiosk.place)}` : `${q.length} personas más esperan`}, <span class="cifra">{clock(now - (q[0]!.waitingSince ?? now))}</span></span></p>;
};
