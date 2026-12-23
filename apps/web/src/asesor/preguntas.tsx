import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Alert } from '../ui/icons.tsx';
import type { Step } from './rostro-words.ts';

export const Problem = ({ text }: { text: string | null }) => <div role="alert">{text && <p class="problema"><Alert /> <span>{text}</span></p>}</div>;

/** Pregunta una vez antes de hacerlo, en el mismo lugar del botón. */
export function Remove({ label, ask, yes, calmo = false, onYes }: { label: string; ask: string; yes: string; calmo?: boolean; onYes(): void }) {
  const sure = useSignal(false);
  if (!sure.value) return <button type="button" class="boton boton-texto" onClick={() => { sure.value = true; }}>{label}</button>;
  return <Sure ask={ask} yes={yes} calmo={calmo} onYes={() => { sure.value = false; onYes(); }} onNo={() => { sure.value = false; }} />;
}

/** `calmo`: no borra nada, así que no va en rojo. */
export function Sure({ ask, yes, no = 'No, dejarlo', calmo = false, onYes, onNo, children }: { ask: string; yes: string; no?: string; calmo?: boolean; onYes(): void; onNo(): void; children?: ComponentChildren }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div class={`seguro ${calmo ? 'seguro-calmo' : ''}`} role="group" aria-label={ask}>
      <p>{ask}</p>
      {children}
      <button type="button" class={`boton ${calmo ? 'boton-principal' : 'boton-peligro'}`} onClick={onYes}>{yes}</button>
      <button type="button" class="boton" ref={ref} onClick={onNo}>{no}</button>
    </div>
  );
}

/** Cambiar quién atiende se ve en todas las oficinas: se pregunta una vez. */
export function Use({ label, name, onYes, principal = false }: { label: string; name: string; onYes(): void; principal?: boolean }) {
  const sure = useSignal(false);
  if (!sure.value) return <button type="button" class={`boton ${principal ? 'boton-principal' : ''}`} onClick={() => { sure.value = true; }}>{label}</button>;
  return (
    <Sure calmo ask={`¿Poner a ${name} en todos los tótems?`} yes="Sí, cambiar" no="Todavía no" onYes={() => { sure.value = false; onYes(); }} onNo={() => { sure.value = false; }}>
      <p class="seguro-nota">Cada tótem cambia cuando esté libre, en unos 10 minutos. No interrumpe a nadie.</p>
    </Sure>
  );
}

/** Lo que comparten los pasos para crear un rostro. */
export interface Ctx {
  act(fn: () => Promise<void>): Promise<void>;
  busy: boolean;
  /** `null` mientras se averigua. */
  hasKey: boolean | null;
  onKeys(): void;
  go(to: Step): void;
}
