import { useSignal } from '@preact/signals';
import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { filmingCents, shotOf, type ShotId } from '@ventanilla/core';
import { Alert, Check } from '../ui/icons.tsx';
import { Spinner } from './bits.tsx';
import { type Ctx, Remove } from './preguntas.tsx';
import type { Taller } from './rostro-taller.ts';
import { Shutters } from './rostro-totem.tsx';
import { filmingCost, shotRecipe, takeWords, usd } from './rostro-words.ts';

/* ───────── piezas ───────── */

/** Copia y lo dice. Si el navegador no deja, muestra el texto para copiarlo a mano. */
export function Copy({ label, text }: { label: string; text: () => string }) {
  const state = useSignal<'no' | 'si' | 'a mano'>('no');
  useEffect(() => {
    if (state.value !== 'si') return;
    const t = setTimeout(() => { state.value = 'no'; }, 2500);
    return () => clearTimeout(t);
  }, [state.value]);
  const copy = () => navigator.clipboard.writeText(text()).then(() => { state.value = 'si'; }, () => { state.value = 'a mano'; });
  return (
    <>
      <button type="button" class="boton" onClick={() => void copy()}>{state.value === 'si' ? <><Check size={20} /> Copiada</> : label}</button>
      <span class="oculto" role="status">{state.value === 'si' && 'Receta copiada'}</span>
      {state.value === 'a mano' && <textarea class="receta" aria-label="Receta para copiar" readOnly rows={8} onFocus={(e) => e.currentTarget.select()}>{text()}</textarea>}
    </>
  );
}

/** Elegir un archivo se ve y se comporta como cualquier otro botón. */
export function Pick({ label, accept, onFile, disabled = false }: { label: string; accept: string; onFile(f: File): void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" class="boton" disabled={disabled} onClick={() => ref.current?.click()}>{label}</button>
      <input ref={ref} type="file" accept={accept} hidden aria-hidden="true" onChange={(e) => {
        const f = e.currentTarget.files?.[0];
        // Vaciarlo permite escoger el mismo archivo otra vez.
        e.currentTarget.value = '';
        if (f) onFile(f);
      }} />
    </>
  );
}

/** Nada se gasta sin decir antes cuánto y a qué cuenta va. */
export function Spend({ label, cents, what, ctx, principal = true, onYes }: { label: string; cents: number; what: string; ctx: Ctx; principal?: boolean; onYes(): Promise<void> }) {
  const sure = useSignal(false);
  const no = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!sure.value) return;
    no.current?.focus({ preventScroll: true });
    no.current?.closest('.gasto')?.scrollIntoView({ block: 'nearest' });
  }, [sure.value]);
  if (!sure.value) {
    return <button type="button" class={`boton boton-costo ${principal ? 'boton-principal' : ''}`} aria-disabled={ctx.busy} onClick={() => { if (!ctx.busy) sure.value = true; }}><span>{label}</span><b class="cifra">{usd(cents)}</b></button>;
  }
  return (
    <div class="gasto" role="group" aria-labelledby={id}>
      <p id={id}><b>{what}</b></p>
      <p>Es un estimado. Higgsfield lo cobra a la cuenta de la API, que es aparte de la suscripción de higgsfield.ai.</p>
      <div class="grupo-botones">
        <button type="button" class="boton boton-principal" aria-disabled={ctx.busy} onClick={() => void ctx.act(async () => { await onYes(); sure.value = false; })}>{ctx.busy ? <><Spinner /> Pidiendo</> : 'Sí, pedirlo'}</button>
        <button type="button" class="boton" ref={no} disabled={ctx.busy} onClick={() => { sure.value = false; }}>Todavía no</button>
      </div>
    </div>
  );
}

/* ───────── una ventana por toma ───────── */

export function TakeWindow({ t, id, photo, on, onPick }: { t: Taller; id: ShotId; photo: string | null; on: boolean; onPick(): void }) {
  const s = shotOf(id);
  const take = t.project.value.shots[id];
  const kept = t.kept.value[id];
  const work = t.work.value?.shot === id ? t.work.value : null;
  const ready = take?.state === 'lista' && !!kept;
  const trouble = ready ? undefined : t.trouble.value[id];
  const look = takeWords(take, { seconds: s.seconds, work, queued: t.local.value.has(id), doubts: kept?.problems.length ?? 0, off: kept?.off ?? false, trouble });
  return (
    <button type="button" class="toma" data-tono={look.tone} aria-pressed={on} aria-label={`${s.title}. ${look.text}`} onClick={onPick}>
      <span class="toma-vano">
        {(kept?.still ?? photo) && <img src={kept?.still ?? photo!} alt="" />}
        <Shutters shut={!ready} half={look.tone === 'cerca'} />
        {work && <i class="toma-avance" style={{ inlineSize: `${Math.round(work.ratio * 100)}%` }} />}
        {(look.tone === 'mal' || look.tone === 'duda') && <span class="toma-marca"><Alert size="100%" /></span>}
      </span>
      <b>{s.title}</b>
      <span class="toma-estado">{look.text}</span>
    </button>
  );
}

/* ───────── lo que se puede hacer con la escogida ───────── */

export function TakeDetail({ t, id, ctx }: { t: Taller; id: ShotId | null; ctx: Ctx }) {
  if (!id) return <p>Toque una ventana para ver esa toma.</p>;
  const s = shotOf(id);
  const p = t.project.value;
  const take = p.shots[id];
  const state = take?.state ?? 'nada';
  const kept = t.kept.value[id];
  const working = t.work.value?.shot === id || t.local.value.has(id);
  const ready = state === 'lista' && !!kept;
  const trouble = t.trouble.value[id];
  const waits = state === 'pedida' || state === 'filmada' || working;
  /** Está pagada y este navegador no la pudo revisar: decide la persona. */
  const skipped = state === 'filmada' && !working && t.skipped.value.has(id);
  const notes: ComponentChildren[] = [];
  if (state === 'pedida') notes.push(<p key="p">{take?.problem ?? 'Higgsfield la está filmando. Puede cerrar esto y volver.'}</p>);
  if (state === 'fallo' && !working && !trouble) notes.push(<p key="f" class="pie-mal"><Alert size={20} /> <span>{take?.problem ?? 'No sirvió.'}</span></p>);
  if (trouble) notes.push(<p key="t" class="pie-mal"><Alert size={20} /> <span>{trouble}{ready ? ' Se sigue usando la anterior.' : ''}</span></p>);
  if (skipped) notes.push(<p key="s">Ya está pagada, así que se guarda por si en otro equipo sí se puede.</p>);
  if (ready && !working) for (const x of kept.problems) notes.push(<p key={x} class="pie-duda"><Alert size={20} /> <span>{x}</span></p>);
  if (id === 'boca' && ready) notes.push(<p key="b">Quedaron {kept.mouth?.count} posiciones de los labios.</p>);
  return (
    <div class="pie-toma">
      <h2>{s.title}</h2>
      <p>{s.use}. {s.seconds}&nbsp;segundos.</p>
      {notes}
      <div class="grupo-botones">
        {!waits && ctx.hasKey && t.portraitOk.value && <Spend label={state === 'nada' ? 'Filmarla' : 'Filmarla otra vez'} principal={false} cents={filmingCents([id])} what={filmingCost([id])} ctx={ctx} onYes={() => t.change((api, me) => api.film(me, [id], filmingCents([id]), state === 'lista' ? take?.at : undefined))} />}
        {skipped && <button type="button" class="boton" onClick={() => t.retry()}>Revisarla otra vez</button>}
        {skipped && <Remove label="Descartarla" ask="¿Descartar esta toma? Filmarla otra vez cuesta de nuevo." yes="Sí, descartarla" onYes={() => void ctx.act(() => t.discard(id, take?.at ?? 0, trouble ?? 'No se pudo revisar.'))} />}
        {state !== 'pedida' && !working && !t.portraitProblem.value && <Pick label="Subir video" accept="video/mp4,video/webm" onFile={(f) => t.bring(id, f)} />}
        {ready && !working && !s.essential && <button type="button" class="boton" aria-disabled={ctx.busy} onClick={() => void ctx.act(() => t.setOff(id, !kept.off))}>{kept.off ? 'Volver a usarla' : 'No usarla'}</button>}
        <Copy label="Copiar la receta" text={() => shotRecipe(p.persona, id)} />
      </div>
    </div>
  );
}
