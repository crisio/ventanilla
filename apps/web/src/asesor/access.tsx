import { useSignal } from '@preact/signals';
import type { ComponentChildren, InputHTMLAttributes, TargetedInputEvent, TargetedSubmitEvent } from 'preact';
import { useId } from 'preact/hooks';
import { ApiError, IS_LOCAL } from '../lib/config.ts';
import { Wordmark } from '../ui/logo.tsx';
import { Refresh } from '../ui/icons.tsx';
import { audio } from './audio.ts';
import { Arrow, Spinner } from './bits.tsx';
import { Arrival, Tick } from './enlace.tsx';
import { deriveKey, passwordProblem } from './key.ts';
import { Problem } from './preguntas.tsx';
import { Dot, Fibers, Operator } from './scene.tsx';
import { enterLocal, farewell, inside, install, invite, savedName, server, serverHost, session, signIn } from './session.ts';

export function Access({ boot, retry }: { boot: 'cargando' | 'listo' | string; retry(): void }) {
  const plate = useSignal(IS_LOCAL ? savedName() : { name: '', title: '' });
  const view = IS_LOCAL ? 'demo' : boot === 'cargando' ? 'carga' : boot !== 'listo' && !session.value ? 'roto'
    : server.value?.installed === false ? 'instalar' : invite.value || inside.value.length ? 'llegada' : 'clave';
  /** Con alguien dentro, la placa dice de quién es la sesión antes de leer nada. */
  const sign = view === 'llegada' && inside.value[0] ? { name: inside.value[0], title: 'En este equipo' } : plate.value;
  return (
    <div class="acceso">
      <div class="acceso-pared" aria-hidden="true">
        <Fibers />
        <div class="acceso-quien">
          <Dot waves={view === 'roto' ? 'apagadas' : 'vivas'}><Operator /></Dot>
          {sign.name.trim() && <p class="acceso-placa"><b>{sign.name}</b><span>{sign.title}</span></p>}
        </div>
      </div>
      <main class="acceso-lado">
        <Wordmark alto={38} />
        <div class="acceso-caja">
          {view === 'demo' ? <LocalForm plate={plate} />
            : view === 'carga' ? <p class="acceso-carga" role="status"><Spinner /> Conectando con el servidor</p>
            : view === 'roto' ? <Broken text={boot} retry={retry} />
            : view === 'instalar' ? <InstallForm onPlate={(name, title) => { plate.value = { name, title }; }} />
            : view === 'llegada' ? <Arrival />
            : <LoginForm />}
        </div>
      </main>
    </div>
  );
}

function Broken({ text, retry }: { text: string; retry(): void }) {
  return (
    <>
      <h1>No hay conexión <span class="tono">con el servidor</span></h1>
      <p class="bajada">{text}</p>
      <button class="boton boton-principal boton-grande" type="button" onClick={retry}><Refresh /> Intentar otra vez</button>
      <p class="nota">Servidor: {serverHost()}</p>
    </>
  );
}

interface FieldProps extends Pick<InputHTMLAttributes<HTMLInputElement>, 'autocomplete' | 'inputMode' | 'maxLength' | 'autofocus' | 'spellcheck' | 'placeholder'> {
  label: string;
  value: string;
  onInput(v: string): void;
  hint?: ComponentChildren;
  secret?: boolean;
  /** Tapado como una contraseña, pero sin serlo: así el navegador no ofrece guardarlo. */
  masked?: boolean;
}
export function Field({ label, value, onInput, hint, secret = false, masked = false, ...rest }: FieldProps) {
  const id = useId();
  const input = { id, value, required: true, onInput: (e: TargetedInputEvent<HTMLInputElement>) => onInput(e.currentTarget.value), 'aria-describedby': hint ? `${id}-h` : undefined, ...rest };
  return (
    <div class="campo">
      <label for={id}>{label}</label>
      {secret ? <input type="password" {...input} /> : <input type="text" class={masked ? 'tapado' : undefined} {...input} />}
      {hint && <p class="campo-nota" id={`${id}-h`}>{hint}</p>}
    </div>
  );
}

function LocalForm({ plate }: { plate: { value: { name: string; title: string } } }) {
  const v = plate.value;
  const submit = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!v.name.trim()) return;
    audio();
    enterLocal(v.name.trim(), v.title.trim() || 'Asesor');
  };
  return (
    <form onSubmit={submit}>
      <h1>¿Cómo <span class="tono">se llama?</span></h1>
      <p class="bajada">El cliente verá su nombre debajo de su cara.</p>
      <Field label="Nombre y apellido" value={v.name} onInput={(name) => { plate.value = { ...plate.value, name }; }} maxLength={40} autocomplete="name" autofocus={window.top === window} />
      <Field label="Puesto" value={v.title} onInput={(title) => { plate.value = { ...plate.value, title }; }} maxLength={30} autocomplete="organization-title" />
      <button class="boton boton-principal boton-grande">Entrar a la consola <Arrow /></button>
      <p class="nota nota-demo">Esta es una demostración: los clientes son inventados, los cobros son simulados y todo se queda en este navegador.</p>
    </form>
  );
}

type Phase = 'quieto' | 'derivando' | 'enviando';

/** Deriva la clave aquí mismo y luego la envía. El primer paso tarda a propósito. */
function useKeyed() {
  const phase = useSignal<Phase>('quieto');
  const error = useSignal<string | null>(null);
  const run = async (user: string, password: string, send: (key: string) => Promise<void>) => {
    if (phase.value !== 'quieto') return;
    error.value = null;
    audio();
    if (!window.isSecureContext || !crypto.subtle) {
      error.value = 'Esta página necesita abrirse con https para proteger su contraseña.';
      return;
    }
    try {
      phase.value = 'derivando';
      const key = await deriveKey(user, password);
      phase.value = 'enviando';
      await send(key);
    } catch (e) {
      error.value = e instanceof ApiError ? e.message : 'No hay conexión con el servidor. Revise su internet e intente otra vez.';
    } finally {
      phase.value = 'quieto';
    }
  };
  return { phase, error, run };
}

function KeyedButton({ phase, label }: { phase: Phase; label: string }) {
  return (
    <button class="boton boton-principal boton-grande" aria-disabled={phase !== 'quieto'}>
      {phase === 'quieto' ? <>{label} <Arrow /></> : <><Spinner /> {phase === 'derivando' ? 'Protegiendo su contraseña' : 'Entrando'}</>}
    </button>
  );
}

function LoginForm() {
  const user = useSignal('');
  const password = useSignal('');
  const remember = useSignal(true);
  const k = useKeyed();
  return (
    <form onSubmit={(e) => { e.preventDefault(); void k.run(user.value, password.value, (key) => signIn(user.value, key, remember.value)); }}>
      <h1>Entre a <span class="tono">la consola</span></h1>
      <p class="bajada">{server.value ? `Atención remota de ${server.value.company.name}.` : ''}</p>
      <Problem text={k.error.value ?? farewell.value} />
      <Field label="Usuario o correo" value={user.value} onInput={(v) => { user.value = v; }} autocomplete="username" spellcheck={false} maxLength={60} autofocus />
      <Field label="Contraseña" secret value={password.value} onInput={(v) => { password.value = v; }} autocomplete="current-password" maxLength={128} />
      <Tick checked={remember.value} onChange={(v) => { remember.value = v; }} label="Recordar este equipo" note="Quítela si la computadora es compartida." />
      <KeyedButton phase={k.phase.value} label="Entrar" />
      <p class="nota">Su contraseña no sale de este equipo. Si la olvidó o no tiene, pídale a su supervisor un enlace para entrar.</p>
    </form>
  );
}

function InstallForm({ onPlate }: { onPlate(name: string, title: string): void }) {
  const f = useSignal({ setupToken: '', name: '', title: 'Supervisora', user: '', password: '', again: '' });
  const k = useKeyed();
  const set = (p: Partial<typeof f.value>) => {
    f.value = { ...f.value, ...p };
    onPlate(f.value.name, f.value.title);
  };
  const v = f.value;
  const weak = v.password ? passwordProblem(v.password, v.user) : null;
  const differ = v.again !== '' && v.again !== v.password;
  const submit = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (weak || v.again !== v.password) {
      k.error.value = weak ?? 'Las dos contraseñas no son iguales.';
      return;
    }
    void k.run(v.user, v.password, (key) => install({ setupToken: v.setupToken.trim(), user: v.user, name: v.name.trim(), title: v.title.trim(), key }));
  };
  return (
    <form onSubmit={submit}>
      <h1>Primera vez <span class="tono">aquí</span></h1>
      <p class="bajada">Cree la cuenta de quien va a supervisar. Con ella se conectan los tótems y se agregan los asesores.</p>
      <Problem text={k.error.value} />
      <Field label="Clave de instalación" value={v.setupToken} onInput={(setupToken) => set({ setupToken })} autocomplete="off" spellcheck={false} maxLength={200} hint="La definió quien montó el servidor. Solo sirve una vez." autofocus />
      <div class="campos-2">
        <Field label="Nombre y apellido" value={v.name} onInput={(name) => set({ name })} autocomplete="name" maxLength={40} />
        <Field label="Puesto" value={v.title} onInput={(title) => set({ title })} autocomplete="organization-title" maxLength={30} />
      </div>
      <Field label="Usuario o correo" value={v.user} onInput={(user) => set({ user })} autocomplete="username" spellcheck={false} maxLength={60} />
      <div class="campos-2">
        <Field label="Contraseña" secret value={v.password} onInput={(password) => set({ password })} autocomplete="new-password" maxLength={128} />
        <Field label="Repítala" secret value={v.again} onInput={(again) => set({ again })} autocomplete="new-password" maxLength={128} />
      </div>
      <p class="campo-nota" aria-live="polite">{(weak !== k.error.value && weak) || (differ ? 'Todavía no son iguales.' : 'Al menos 10 caracteres; una frase corta funciona bien.')}</p>
      <KeyedButton phase={k.phase.value} label="Crear la cuenta y entrar" />
      <p class="nota">Este equipo queda recordado: no tendrá que volver a entrar.</p>
    </form>
  );
}
