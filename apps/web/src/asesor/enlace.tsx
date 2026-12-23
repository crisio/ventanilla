import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { ApiError } from '../lib/config.ts';
import { Check, Exit } from '../ui/icons.tsx';
import { audio } from './audio.ts';
import { Spinner } from './bits.tsx';
import './enlace.css';
import { Problem, Remove } from './preguntas.tsx';
import { acceptInvite, type AgentRow, type Invite, inviteUrl, leave, present, type Session, stay, words } from './session.ts';
import { plural, ZONE } from './words.ts';

/** Entrar con enlace: la pantalla de quien lo recibe y lo que ve el supervisor que lo manda. */

/** Para terminar una frase: la hora ya trae el punto de «p. m.». */
const until = (at: number): string => new Intl.DateTimeFormat('es-HN', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at).replace(/\.?$/, '.');

/* ───────── quien recibe el enlace ───────── */

export function Arrival() {
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const spent = useSignal(false);
  const who = present();
  const go = async () => {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    audio();
    try {
      await acceptInvite();
    } catch (e) {
      error.value = words(e);
      spent.value = e instanceof ApiError && e.status === 401;
    } finally {
      busy.value = false;
    }
  };
  return (
    <>
      <h1>Entre a la consola</h1>
      <Problem text={error.value} />
      {!spent.value && <p class="bajada">Este equipo queda recordado: no tendrá que volver a entrar.</p>}
      {who && <p>Aquí ya está dentro <b>{who.name}</b>.{!spent.value && ' Si entra con el enlace, esa sesión se cierra.'}</p>}
      <div class="enlace-botones">
        {!spent.value && (
          <button type="button" class="boton boton-principal boton-grande" aria-disabled={busy.value} onClick={() => void go()}>
            {busy.value ? <><Spinner /> Entrando</> : 'Entrar en este equipo'}
          </button>
        )}
        {who && <button type="button" class="boton boton-grande" onClick={stay}>Seguir como {who.name}</button>}
      </div>
      {!spent.value && <p class="nota">Use el navegador donde va a trabajar. Abrir esta página no gasta el enlace; tocar el botón, sí.</p>}
    </>
  );
}

/* ───────── salir de un equipo recordado ───────── */

/** Volver no es gratis: hace falta otro enlace o la contraseña. Por eso se pregunta. */
export function Leave({ s }: { s: Session }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" class="boton boton-texto" aria-label="Salir" title="Salir" onClick={() => (s.remembered ? ref.current?.showModal() : leave())}><Exit /><span>Salir</span></button>
      {s.remembered && (
        <dialog ref={ref} class="despedida" aria-labelledby="despedida-titulo" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          <div>
            <h2 id="despedida-titulo">¿Quitar su cuenta de este equipo?</h2>
            <p>Para volver a entrar va a necesitar otro enlace o su contraseña. Si solo terminó por hoy, cierre la ventana: mañana entra directo.</p>
            <div class="enlace-botones">
              <button type="button" class="boton boton-principal" autofocus onClick={() => ref.current?.close()}>Quedarme</button>
              <button type="button" class="boton boton-peligro" onClick={() => leave()}>Sí, salir</button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

/* ───────── quien manda el enlace ───────── */

/** Un enlace recién hecho. Es la única vez que se ve. */
export function InviteCard({ name, mine, invite, onClose }: { name: string; mine: boolean; invite: Invite; onClose(): void }) {
  const url = inviteUrl(invite.token);
  const text = useRef<HTMLParagraphElement>(null);
  const card = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const copied = useSignal<'si' | 'no' | null>(null);
  // Sale arriba de la lista, y el botón que lo pidió puede estar muy abajo.
  useEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
    button.current?.focus({ preventScroll: true });
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      copied.value = 'si';
    } catch {
      // Sin permiso para copiar: queda marcado para hacerlo a mano.
      getSelection()?.selectAllChildren(text.current!);
      copied.value = 'no';
    }
  };
  return (
    <section class="codigo" aria-label="Enlace para entrar" ref={card}>
      <h2>{mine ? 'Enlace para su otro equipo' : `Enlace de ${name}`}</h2>
      <p class="codigo-secreto enlace-texto" ref={text}>{url}</p>
      <div class="enlace-botones">
        <button type="button" class="boton boton-claro" ref={button} onClick={() => void copy()}>Copiar enlace</button>
        <p role="status">{copied.value === 'si' ? <><Check size={20} /> Copiado</> : copied.value === 'no' ? 'Ya está marcado: cópielo usted.' : ''}</p>
      </div>
      <p>{invite.expiresAt === null ? 'Sirve siempre, en cualquier equipo, hasta que lo cambie.' : `Sirve una sola vez y vence el ${until(invite.expiresAt)}`} {mine ? 'Ábralo en el otro equipo.' : 'Mándeselo por donde prefiera.'}</p>
      <p><b>Quien tenga este enlace entra como {mine ? 'usted' : name}.</b> Al cerrar este aviso ya no se puede volver a ver, pero puede hacer otro.</p>
      <button type="button" class="boton boton-claro" onClick={onClose}>Listo</button>
    </section>
  );
}

/** Con qué puede entrar esa persona hoy. */
export function accessWords(a: Pick<AgentRow, 'devices' | 'link' | 'linkExpiresAt'>): string {
  const devices = a.devices ? plural(a.devices, 'equipo recordado', 'equipos recordados') : 'Ningún equipo recordado';
  if (a.link === 'siempre') return `${devices}. Tiene un enlace que sirve siempre.`;
  return `${devices}.${a.link && a.linkExpiresAt ? ` Tiene un enlace sin usar, vence el ${until(a.linkExpiresAt)}` : ''}`;
}

export const closedWords = (a: { name: string }, n: number): string =>
  (n === 0 ? `${a.name} no tenía otras sesiones abiertas.` : `Se ${n === 1 ? 'cerró' : 'cerraron'} ${plural(n, 'sesión', 'sesiones')} de ${a.name}.`);

/** Las acciones de una fila. En la propia no se puede quitar, y cerrar deja abierto el equipo que está usando. */
export function AgentActions({ a, mine, onInvite, onClose, onRemove }: { a: AgentRow; mine: boolean; onInvite(always: boolean): void; onClose(): void; onRemove(): void }) {
  const asking = useSignal(false);
  if (asking.value) return <NewInvite a={a} mine={mine} onYes={(always) => { asking.value = false; onInvite(always); }} onNo={() => { asking.value = false; }} />;
  return (
    <div class="grupo-botones">
      <button type="button" class="boton" onClick={() => { asking.value = true; }}>{mine ? 'Enlace para otro equipo' : 'Enlace nuevo'}</button>
      {mine
        ? <Remove label="Cerrar en los demás" ask="¿Cerrar su sesión en todos los demás equipos? Aquí sigue dentro. Si tenía un enlace sin usar, se anula." yes="Sí, cerrar en los demás" onYes={onClose} />
        : <Remove label="Cerrar en todos sus equipos" ask={`¿Cerrar la sesión de ${a.name} en todos sus equipos? Su enlace también deja de servir: para volver necesita uno nuevo.`} yes="Sí, cerrar en todos" onYes={onClose} />}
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
