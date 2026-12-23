import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ApiError } from '../lib/config.ts';
import { Alert, Check, Exit, Person, Video } from '../ui/icons.tsx';
import { Wordmark } from '../ui/logo.tsx';
import { audio } from './audio.ts';
import { Arrow, Spinner } from './bits.tsx';
import type { Desk } from './desk.ts';
import './enlace.css';
import { Problem, Remove } from './preguntas.tsx';
import { Dot, Fibers, Operator } from './scene.tsx';
import { acceptInvite, type AgentRow, closeAnyway, farewell, inside, type Invite, invite, inviteUrl, lastDoor, type Session, signOut, stay, words } from './session.ts';
import { initials, plural, unbroken, ZONE } from './words.ts';

/** Entrar con enlace: la pantalla de quien lo recibe y lo que ve el supervisor que lo manda. */

/** Para terminar una frase: la hora ya trae el punto de «p. m.». */
const until = (at: number): string => unbroken(new Intl.DateTimeFormat('es-HN', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at)).replace(/\.?$/, '.');

/* ───────── quien recibe el enlace ───────── */

export function Arrival() {
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const spent = useSignal(false);
  const names = inside.value;
  const who = names[0];
  const last = lastDoor.value;
  const token = spent.value ? null : invite.value;
  /** No trajo enlace: salió sin red, y era la última puerta. */
  const stuck = invite.value === null;
  const run = async (fn: () => Promise<void>) => {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      await fn();
    } catch (e) {
      error.value = words(e);
      spent.value = e instanceof ApiError && e.status === 401;
    } finally {
      busy.value = false;
    }
  };
  const go = () => {
    audio();
    void run(acceptInvite);
  };
  return (
    <>
      <h1>{stuck ? <>Su sesión sigue <span class="tono">abierta aquí</span></> : <>Entre a <span class="tono">la consola</span></>}</h1>
      <Problem text={error.value ?? farewell.value} />
      {token && !who && <p class="bajada">Este equipo queda recordado: no tendrá que volver a entrar.</p>}
      {who && <p class="bajada">Aquí ya {names.length > 1 ? 'están' : 'está'} dentro <b>{names.join(' y ')}</b>.{token && !last && (names.length > 1 ? ' Si entra con el enlace, esas sesiones se cierran.' : ' Si entra con el enlace, esa sesión se cierra.')}</p>}
      {last && (token || stuck) && <p class="problema"><Alert /> <span><b>Si se cierra esa sesión, nadie podrá volver a entrar a administrar.</b> {token ? 'Para usar el enlace, cópielo y ábralo en otro navegador o en una ventana privada.' : MAKE_ANOTHER}</span></p>}
      <div class="enlace-botones enlace-escoja">
        {who && <button type="button" class="boton boton-principal boton-grande" onClick={stay}>Seguir como {who} <Arrow /></button>}
        {token && (
          <button type="button" class={`boton boton-grande ${who ? '' : 'boton-principal'}`} aria-disabled={busy.value} onClick={go}>
            {busy.value ? <><Spinner /> Entrando</> : !who ? <>Entrar en este equipo <Arrow /></> : last ? 'Entrar con el enlace de todos modos' : 'Entrar con el enlace'}
          </button>
        )}
        {stuck && <button type="button" class="boton boton-grande" aria-disabled={busy.value} onClick={() => void run(closeAnyway)}>Salir de todos modos</button>}
      </div>
      {token && (
        <div class="enlace-aparte">
          <p>Abrir esta página no gasta el enlace.{!last && ' Use el navegador donde va a trabajar. Si es otro, copie el enlace y ábralo ahí.'}</p>
          <CopyLink key={token} url={inviteUrl(token)} />
        </div>
      )}
    </>
  );
}

/** Sin permiso para copiar, el enlace queda marcado para hacerlo a mano. `card`: el recién hecho, que se ve desde el principio. */
function CopyLink({ url, card = false }: { url: string; card?: boolean }) {
  const text = useRef<HTMLParagraphElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const copied = useSignal<'si' | 'no' | null>(null);
  useEffect(() => {
    if (card) button.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (copied.value === 'no') getSelection()?.selectAllChildren(text.current!);
  }, [copied.value]);
  const copy = async () => {
    copied.value = null;
    copied.value = await navigator.clipboard.writeText(url).then(() => 'si' as const, () => 'no' as const);
  };
  return (
    <>
      {(card || copied.value === 'no') && <p class={card ? 'codigo-secreto enlace-texto' : 'enlace-a-mano'} ref={text}>{url}</p>}
      <div class="enlace-botones">
        <button type="button" class={`boton ${card ? 'boton-principal' : ''}`} ref={button} onClick={() => void copy()}>Copiar enlace</button>
        <p role="status">{copied.value === 'si' ? <><Check size={20} /> Copiado</> : copied.value === 'no' ? 'Ya está marcado: cópielo usted.' : ''}</p>
      </div>
    </>
  );
}

const MAKE_ANOTHER = 'Antes haga un enlace para otro equipo suyo, o agregue a otra persona que administre. Las dos cosas están en Administrar, Asesores.';

/* ───────── la cuenta atiende en otro equipo ───────── */

/** La persona está en un solo equipo: allá transmite, aquí el punto está vacío. Los une el mismo hilo que a los tótems. */
export function Places({ call = false, children }: { call?: boolean; children: ComponentChildren }) {
  return (
    <main class="reemplazo">
      <div class="lugares" aria-hidden="true">
        <Fibers tone="suave" />
        <Wordmark alto={38} />
        <div class="lugar lugar-otro">
          <div class="lugar-pantalla"><Fibers /><Dot><Operator /></Dot>{call && <i><Video size={18} /><span>En llamada</span></i>}</div>
          <b>El otro equipo</b>
        </div>
        <div class="lugar">
          <div class="lugar-pantalla"><Dot waves="apagadas"><Person size="58%" /></Dot></div>
          <b>Este equipo</b>
        </div>
      </div>
      <div class="reemplazo-texto">{children}</div>
    </main>
  );
}

/** Antes de contestar aquí no se enciende la cámara ni se le quita la llamada a nadie. */
export function Elsewhere({ desk }: { desk: Desk }) {
  const busy = useSignal(false);
  const still = useSignal(false);
  const go = (take: boolean) => {
    if (busy.value) return;
    busy.value = true;
    still.value = false;
    if (take) audio();
    void desk.comeIn(take).then((entered) => {
      busy.value = entered;
      still.value = !entered;
    });
  };
  return (
    <Places call>
      <h1>Esta cuenta está en una llamada <span class="tono">en otro equipo</span></h1>
      <p>Si la sigue aquí, el otro equipo sale de la llamada y se encienden la cámara y el micrófono de este.</p>
      <div class="enlace-botones">
        <button type="button" class="boton boton-principal boton-grande" aria-disabled={busy.value} onClick={() => go(true)}>Seguir la llamada aquí <Arrow /></button>
        <button type="button" class="boton boton-grande" aria-disabled={busy.value} onClick={() => go(false)}>Ver si ya terminó</button>
      </div>
      <p role="status">{busy.value ? <><Spinner /> Un momento</> : still.value ? 'Todavía está en la llamada.' : ''}</p>
    </Places>
  );
}

/* ───────── salir de un equipo recordado ───────── */

/** Volver no es gratis: hace falta otro enlace o la contraseña. Por eso se pregunta. */
export function Leave({ s }: { s: Session }) {
  const ref = useRef<HTMLDialogElement>(null);
  const busy = useSignal(false);
  /** El servidor no la cerró: después nadie podría entrar a administrar. */
  const last = useSignal(false);
  const ask = () => {
    last.value = false;
    if (s.remembered) ref.current?.showModal();
    else void out();
  };
  const out = async () => {
    if (busy.value) return;
    busy.value = true;
    const done = await signOut(last.value);
    busy.value = false;
    if (done) return;
    last.value = true;
    // Se abre de nuevo para que el foco vuelva a «Quedarme».
    ref.current?.close();
    ref.current?.showModal();
  };
  return (
    <>
      <button type="button" class="boton boton-texto" aria-label="Salir" title="Salir" aria-disabled={busy.value} onClick={ask}><Exit /><span>Salir</span></button>
      <dialog ref={ref} class="despedida" aria-labelledby="despedida-titulo" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
        <div class="despedida-pared" aria-hidden="true"><Fibers /><Dot waves={busy.value ? 'apagadas' : 'vivas'}><Operator /></Dot></div>
        <div class="despedida-texto">
          <h2 id="despedida-titulo">{last.value ? <>Nadie más puede <span class="tono">entrar a administrar</span></> : <>¿Quitar su cuenta <span class="tono">de este equipo?</span></>}</h2>
          <p>{last.value ? `Si sale, nadie podrá volver a entrar a administrar. ${MAKE_ANOTHER}` : 'Para volver a entrar va a necesitar un enlace que todavía sirva, o su contraseña si tiene. Si solo terminó por hoy, cierre la ventana: mañana entra directo.'}</p>
          <div class="enlace-botones">
            <button type="button" class="boton boton-principal" autofocus onClick={() => ref.current?.close()}>Quedarme</button>
            <button type="button" class="boton boton-peligro" aria-disabled={busy.value} onClick={() => void out()}>{busy.value ? <><Spinner /> Saliendo</> : last.value ? 'Salir de todos modos' : 'Sí, salir'}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}

/* ───────── quien manda el enlace ───────── */

/** Un enlace recién hecho. Es la única vez que se ve. */
export function InviteCard({ name, mine, invite, onClose }: { name: string; mine: boolean; invite: Invite; onClose(): void }) {
  const card = useRef<HTMLElement>(null);
  // Sale arriba de la lista, y el botón que lo pidió puede estar muy abajo.
  useEffect(() => card.current?.scrollIntoView({ block: 'nearest' }), []);
  return (
    <section class="codigo" aria-label="Enlace para entrar" ref={card}>
      <Fibers />
      <div class="codigo-quien"><Face name={name} /><h2>{mine ? 'Enlace para su otro equipo' : `Enlace de ${name}`}</h2></div>
      <CopyLink url={inviteUrl(invite.token)} card />
      <p>{invite.expiresAt === null ? 'Sirve siempre, en cualquier equipo, hasta que lo cambie. En una computadora ajena, ábralo en una ventana privada: el navegador guarda en su historial lo que se abre.' : `Sirve una sola vez y vence el ${until(invite.expiresAt)}`} {mine ? 'Ábralo en el otro equipo.' : 'Mándeselo por donde prefiera.'}</p>
      <p><b>Quien tenga este enlace entra como {mine ? 'usted' : name}.</b> Al cerrar este aviso ya no se puede volver a ver, pero puede hacer otro.</p>
      <button type="button" class="boton boton-claro" onClick={onClose}>Listo</button>
    </section>
  );
}

/** Una persona del equipo en su punto. Transmite si ya puede entrar desde algún equipo. */
export const Face = ({ name, on = true }: { name: string; on?: boolean }) => <Dot waves={on ? 'vivas' : 'apagadas'} class="persona"><span aria-hidden="true">{initials(name)}</span></Dot>;

/** Con qué puede entrar esa persona hoy. */
export function accessWords(a: Pick<AgentRow, 'devices' | 'link' | 'linkExpiresAt'>): string {
  const devices = a.devices ? plural(a.devices, 'equipo recordado', 'equipos recordados') : 'Ningún equipo recordado';
  if (a.link === 'siempre') return `${devices}. Tiene un enlace que sirve siempre.`;
  return `${devices}.${a.link && a.linkExpiresAt ? ` Tiene un enlace sin usar, vence el ${until(a.linkExpiresAt)}` : ''}`;
}

export const closedWords = (a: Pick<AgentRow, 'name' | 'link'>, n: number, mine: boolean): string =>
  `${n > 0 ? `Se ${n === 1 ? 'cerró' : 'cerraron'} ${plural(n, 'sesión', 'sesiones')} de ${a.name}.` : mine ? 'Usted no tenía otras sesiones abiertas.' : `${a.name} no tenía sesiones abiertas.`}${a.link ? ` ${mine ? 'El enlace que tenía' : 'Su enlace'} ya no sirve.` : ''}`;

/** Las acciones de una fila. En la propia no se puede quitar, y cerrar deja abierto el equipo que está usando. */
export function AgentActions({ a, mine, onInvite, onClose, onRemove }: { a: AgentRow; mine: boolean; onInvite(always: boolean): void; onClose(): void; onRemove(): void }) {
  const asking = useSignal(false);
  if (asking.value) return <NewInvite a={a} mine={mine} onYes={(always) => { asking.value = false; onInvite(always); }} onNo={() => { asking.value = false; }} />;
  return (
    <div class="grupo-botones">
      <button type="button" class="boton" onClick={() => { asking.value = true; }}>{mine ? 'Enlace para otro equipo' : 'Enlace nuevo'}</button>
      {mine
        ? <Remove label="Cerrar en los demás" ask="¿Cerrar su sesión en todos los demás equipos? Aquí sigue dentro. Si tenía un enlace sin usar, se anula." yes="Sí, cerrar en los demás" onYes={onClose} />
        : <Remove label="Cerrar en todos sus equipos" ask={`¿Cerrar la sesión de ${a.name} en todos sus equipos? Su enlace también deja de servir. Para volver va a necesitar uno nuevo, o su contraseña si tiene.`} yes="Sí, cerrar en todos" onYes={onClose} />}
      {!mine && <Remove label="Quitar" ask={`¿Quitar a ${a.name}? Se cierra su sesión enseguida y su enlace deja de servir.`} yes="Sí, quitar" onYes={onRemove} />}
    </div>
  );
}

function NewInvite({ a, mine, onYes, onNo }: { a: AgentRow; mine: boolean; onYes(always: boolean): void; onNo(): void }) {
  const always = useSignal(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <div class="seguro seguro-calmo" role="group" aria-label={mine ? 'Enlace para otro equipo' : `Enlace nuevo para ${a.name}`}>
      <p>{always.value ? 'Va a servir siempre, en cualquier equipo.' : 'Va a servir una sola vez, durante 7 días.'}{a.link && ' El enlace anterior deja de servir.'}{a.devices > 0 && ' Los equipos recordados siguen entrando.'}</p>
      {a.role === 'asesor' && (
        <Tick checked={always.value} onChange={(v) => { always.value = v; }} label="Que sirva siempre" note="Para una cuenta de demostración. Cualquiera que lo reciba podrá entrar, las veces que quiera." />
      )}
      <button type="button" class="boton boton-principal" ref={button} onClick={() => onYes(always.value)}>Crear el enlace</button>
      <button type="button" class="boton" onClick={onNo}>Cancelar</button>
    </div>
  );
}

export function Tick({ checked, onChange, label, note }: { checked: boolean; onChange(v: boolean): void; label: string; note: string }) {
  return (
    <label class="casilla">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span><b>{label}</b><span class="campo-nota">{note}</span></span>
    </label>
  );
}
