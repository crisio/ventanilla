import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren, RefObject } from 'preact';
import { BY_HAND, FRAME, isStillId, photoOf, type HumanProject, type StillId, stillCents, stillPrompt, STILLS } from '@ventanilla/core';
import { Alert, Check } from '../ui/icons.tsx';
import { Spinner } from './bits.tsx';
import { type Ctx, Problem, Remove } from './preguntas.tsx';
import { download } from './rostro-imagen.ts';
import type { Taller } from './rostro-taller.ts';
import { Shutters, useBlob } from './rostro-totem.tsx';
import { allRecipes, costOf, costWords, credits, locked, type Look, LOOKS, lookOf, missing, MOUTHS, progressWords, shareOut, stateOf, titleOf, usd, useOf } from './rostro-words.ts';
import { Dot } from './scene.tsx';

/* ───────── piezas ───────── */

/** Copia y lo dice. Si el navegador no deja, muestra el texto para copiarlo a mano. */
export function Copy({ label, text, class: cls = '' }: { label: string; text: () => string; class?: string }) {
  const state = useSignal<'no' | 'si' | 'a mano'>('no');
  useEffect(() => {
    if (state.value !== 'si') return;
    const t = setTimeout(() => { state.value = 'no'; }, 2500);
    return () => clearTimeout(t);
  }, [state.value]);
  const copy = () => navigator.clipboard.writeText(text()).then(() => { state.value = 'si'; }, () => { state.value = 'a mano'; });
  return (
    <>
      <button type="button" class={`boton ${cls}`} onClick={() => void copy()}>{state.value === 'si' ? <><Check size={18} /> Copiada</> : label}</button>
      <span class="oculto" role="status">{state.value === 'si' && 'Receta copiada'}</span>
      {state.value === 'a mano' && <textarea class="receta" aria-label="Receta para copiar" readOnly rows={8} onFocus={(e) => e.currentTarget.select()}>{text()}</textarea>}
    </>
  );
}

/** Elegir un archivo se ve y se comporta como cualquier otro botón. */
export function Pick({ label, onFiles, multiple = false, class: cls = '' }: { label: string; onFiles(f: File[]): void; multiple?: boolean; class?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" class={`boton ${cls}`} onClick={() => ref.current?.click()}>{label}</button>
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" multiple={multiple} hidden aria-hidden="true" onChange={(e) => {
        const files = [...(e.currentTarget.files ?? [])];
        // Vaciarlo permite escoger el mismo archivo otra vez.
        e.currentTarget.value = '';
        if (files.length) onFiles(files);
      }} />
    </>
  );
}

/** Nada se gasta sin decir antes cuánto y a qué cuenta va. Si el pedido falla hay que volver a empezar: el «sí» de antes no paga dos veces. */
export function Spend({ label, cents, what, ctx, class: cls = 'boton-principal', onYes }: { label: string; cents: number; what: string; ctx: Ctx; class?: string; onYes(): Promise<void> }) {
  const sure = useSignal(false);
  const no = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!sure.value) return;
    no.current?.focus({ preventScroll: true });
    no.current?.closest('.gasto')?.scrollIntoView({ block: 'nearest' });
  }, [sure.value]);
  if (!sure.value) {
    return <button type="button" class={`boton boton-costo ${cls}`} aria-disabled={ctx.busy} onClick={() => { if (!ctx.busy) sure.value = true; }}><span>{label}</span><b class="cifra">{usd(cents)}</b></button>;
  }
  return (
    <div class="gasto" role="group" aria-labelledby={id}>
      <b class="gasto-monto cifra" aria-hidden="true">{usd(cents)}</b>
      <p id={id}><b>{what}</b></p>
      <p>Es un estimado. Higgsfield lo cobra a la cuenta de la API, que es aparte de la suscripción de higgsfield.ai.</p>
      <div class="grupo-botones">
        <button type="button" class="boton boton-principal" aria-disabled={ctx.busy} onClick={() => void ctx.act(() => onYes().finally(() => { sure.value = false; }))}>{ctx.busy ? <><Spinner /> Pidiendo</> : 'Sí, pedirlo'}</button>
        <button type="button" class="boton" ref={no} disabled={ctx.busy} onClick={() => { sure.value = false; }}>Todavía no</button>
      </div>
    </div>
  );
}

export const NoKey = ({ ctx, text }: { ctx: Ctx; text: string }) => (
  <div class="sin-llave"><p>{text}</p><button type="button" class="boton" onClick={ctx.onKeys}>Ir a Llaves</button></div>
);

/**
 * Soltar imágenes en cualquier parte de la página: sin esto, una que cae fuera de lugar se abre encima de la
 * consola. Devuelve sobre qué casilla van, `''` si no es ninguna y `null` si no se está arrastrando nada.
 */
export function useDrop(onDrop: (files: File[], slot: string) => void): string | null {
  const over = useSignal<string | null>(null);
  const latest = useRef(onDrop);
  latest.current = onDrop;
  useEffect(() => {
    const stop = new AbortController();
    const slot = (e: DragEvent): string => (e.target instanceof Element && e.target.closest<HTMLElement>('[data-foto]')?.dataset.foto) || '';
    const on = (name: 'dragover' | 'drop', fn: (e: DragEvent) => void) => addEventListener(name, (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      fn(e);
    }, stop);
    on('dragover', (e) => { over.value = slot(e); });
    on('drop', (e) => {
      over.value = null;
      latest.current([...e.dataTransfer!.files], slot(e));
    });
    addEventListener('dragleave', (e) => { if (!e.relatedTarget) over.value = null; }, stop);
    return () => stop.abort();
  }, []);
  return over.value;
}

/* ───────── 3. las fotos ───────── */

interface Loose { file: File; url: string; id: StillId | null }

export function Photos({ titleRef, t, p, still, ctx }: { titleRef: RefObject<HTMLHeadingElement | null>; t: Taller; p: HumanProject; still: Signal<StillId | null>; ctx: Ctx }) {
  const { chosen } = p.portraits;
  const wish = useSignal<boolean | null>(null);
  const hand = wish.value ?? ctx.hasKey === false;
  const loose = useSignal<Loose[]>([]);
  const odd = useSignal<string | null>(null);
  const base = t.kept.value.base;
  const photo = useBlob(base ? () => t.file('base') : chosen === null ? null : () => t.portrait(chosen), base?.sha ?? chosen);
  useEffect(() => {
    t.warm();
    return () => loose.peek().forEach((l) => URL.revokeObjectURL(l.url));
  }, []);

  // La que acaba de quedar lista se muestra sola, salvo que la persona ya esté viendo otra.
  const before = useSignal<ReadonlySet<string>>(new Set(Object.keys(t.kept.value)));
  const touched = useSignal(false);
  useEffect(() => {
    const now = Object.keys(t.kept.value) as StillId[];
    const fresh = now.findLast((id) => !before.value.has(id));
    before.value = new Set(now);
    if (!touched.value && fresh) still.value = fresh;
  }, [t.kept.value]);

  const todo = missing(p).filter((id) => !t.local.value.has(id) && t.work.value?.id !== id);
  const receive = (all: File[], slot = '') => {
    const files = all.filter((f) => f.type.startsWith('image/')).sort((a, b) => a.lastModified - b.lastModified);
    odd.value = files.length < all.length ? 'Solo se usan imágenes PNG, JPG o WebP. Lo demás quedó por fuera.' : null;
    if (files.length === 1 && isStillId(slot)) return t.bring(slot, files[0]!);
    const where = shareOut(files.map((f) => f.name), todo.filter((id) => !loose.value.some((l) => l.id === id)));
    const doubtful = files.flatMap((file, i) => (where[i]!.sure ? [] : [{ file, id: where[i]!.id, url: URL.createObjectURL(file) }]));
    files.forEach((f, i) => { if (where[i]!.sure) t.bring(where[i]!.id!, f); });
    if (doubtful.length) loose.value = [...loose.value, ...doubtful];
  };
  const over = useDrop(receive);

  const slot = (id: StillId) => (
    <Slot key={id} t={t} id={id} photo={photo || null} on={(still.value ?? 'base') === id} over={over === id} hand={hand} ctx={ctx} onPick={() => { touched.value = true; still.value = id; }} />
  );
  return (
    <>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>Sus <span class="tono">{STILLS.length} fotos</span></h2>
        <p>Una base y {STILLS.length - 1} que cambian una sola cosa: la boca, los ojos o la expresión. El tótem las mezcla en vivo para que hable y parpadee.</p>
        <div class="avance">
          <ol aria-hidden="true">{STILLS.map((id) => <li key={id} data-tono={lookNow(t, id).tone} />)}</ol>
          <p role="status">{progressWords(p)}</p>
        </div>
      </div>
      {ctx.hasKey === false && <NoKey ctx={ctx} text="Falta la llave de Higgsfield para pedirlas desde aquí. Mientras tanto, puede hacerlas a mano." />}
      <section class="base">
        {slot('base')}
        <Next t={t} p={p} todo={todo} hand={hand} ctx={ctx} onHand={ctx.hasKey ? () => { wish.value = !hand; } : null} />
      </section>
      {hand && <ByHand t={t} p={p} ctx={ctx} onFiles={receive} />}
      <Problem text={odd.value} />
      {loose.value.length > 0 && <Tray t={t} loose={loose} noBase={locked(p)} />}
      {over !== null && <p class="suelte" aria-hidden="true">{isStillId(over) ? `Suéltela en «${titleOf(over)}»` : 'Suéltelas aquí, o cada una sobre su casilla'}</p>}
      <section class="tramo">
        <h3>Las bocas <Ready p={p} of={MOUTHS} /></h3>
        <div class="fotos">{MOUTHS.map(slot)}</div>
      </section>
      <section class="tramo">
        <h3>Los ojos y las expresiones <Ready p={p} of={LOOKS} /></h3>
        <div class="fotos">{LOOKS.map(slot)}</div>
        <p class="cajon-nota">Las bocas y los ojos cerrados no pueden faltar. Sin alguna expresión, se queda con la de la base.</p>
      </section>
    </>
  );
}

/** Cuántas de ese grupo ya están. */
function Ready({ p, of }: { p: HumanProject; of: readonly StillId[] }) {
  const n = of.filter((id) => stateOf(p, id) === 'lista').length;
  return <span class="tramo-van" data-todas={n === of.length}>{n === of.length ? <><Check size={16} /> Están las {n}</> : `${n} de ${of.length}`}</span>;
}

/** En qué va el conjunto: título y qué hacer. */
function nextWords(t: Taller, p: HumanProject, todo: StillId[]): [string, string] {
  const kept = Object.values(t.kept.value);
  const others = STILLS.length - 1;
  const base = stateOf(p, 'base');
  const n = todo.length;
  if (!t.kept.value.base) {
    if (onItsWay(t, p, 'base') || busyWith(t, 'base')) return ['Haciendo la base', t.rest.value.length ? `Al quedar lista se piden solas las otras ${t.rest.value.length}. Deje esta página abierta.` : 'Al quedar lista siguen las demás, que salen de ella.'];
    if (base === 'hecha') return ['Falta revisar la base', 'Este navegador no pudo, y ya está pagada. Tóquela para ver qué hacer.'];
    if (base === 'fallo' || t.trouble.value.base) return ['La base no sirvió', `Junto a ella dice por qué. De una que sirva salen las otras ${others}.`];
    return base === 'lista' ? ['Trayendo sus fotos', 'Un momento.'] : ['Primero, la base', `Es el retrato con la pared lisa, sin logotipos y con los labios juntos. De ella salen las otras ${others}.`];
  }
  if (kept.length === STILLS.length) return ['Ya están todas', `${STILLS.some((id) => notesOf(t, id).length) ? 'Mire las que tienen un aviso y converse' : 'Converse'} con ${p.name} antes de llevar su rostro a los tótems.`];
  if (STILLS.some((id) => onItsWay(t, p, id))) return ['Haciendo sus fotos', 'Se revisan en este equipo mientras esta página esté abierta. Si la cierra, sigue cuando vuelva.'];
  if (n && failed(p, todo)) return [n === 1 ? 'Una no sirvió' : `${n} no sirvieron`, `En su casilla dice por qué. Puede ${n === 1 ? 'repetirla' : 'repetirlas'} o subir otra imagen.`];
  if (n) return [n === 1 ? 'Falta una' : `Faltan ${n === others ? `las otras ${n}` : n}`, 'Todas salen de esta base. Se revisan una por una en este equipo.'];
  if (t.local.value.size) return ['Revisando sus fotos', 'Deje esta página abierta hasta que terminen: todavía no están guardadas.'];
  return t.skipped.value.size ? ['Falta revisar algunas', 'Este navegador no pudo, y ya están pagadas. Toque cada una para ver qué hacer.'] : ['Trayendo sus fotos', 'Un momento.'];
}
/** Pedida o por revisar. Una que este navegador no pudo revisar ya no avanza sola. */
const onItsWay = (t: Taller, p: HumanProject, id: StillId): boolean => stateOf(p, id) === 'pedida' || (stateOf(p, id) === 'hecha' && !t.skipped.value.has(id));
const busyWith = (t: Taller, id: StillId): boolean => t.local.value.has(id) || t.work.value?.id === id;
const failed = (p: HumanProject, list: readonly StillId[]): boolean => list.every((id) => stateOf(p, id) === 'fallo');

/** Lo que sigue, siempre en el mismo lugar y con un solo botón que manda. */
function Next({ t, p, todo, hand, ctx, onHand }: { t: Taller; p: HumanProject; todo: StillId[]; hand: boolean; ctx: Ctx; onHand: (() => void) | null }) {
  const { base } = t.kept.value;
  const n = todo.length;
  const doing = !base && (onItsWay(t, p, 'base') || busyWith(t, 'base'));
  const promised = t.rest.value.length;
  const pay = ctx.hasKey && !hand && !t.stuck.value && n > 0 && (base ? !promised : todo.includes('base'));
  const first = !base && !doing && (todo.includes('base') || !!t.trouble.value.base);
  const label = failed(p, todo) ? (n === 1 ? 'Repetir la que no sirvió' : `Repetir las ${n} que no sirvieron`) : n === STILLS.length ? `Hacer las ${n} fotos` : n === 1 ? 'Hacer la que falta' : `Hacer las ${n} que faltan`;
  const [title, text] = nextWords(t, p, todo);
  return (
    <div class="base-texto">
      <h3>{title}</h3>
      <p>{(doing || !!t.work.value) && <Spinner />} {text}</p>
      <div class="grupo-botones">
        {t.essentials.value && <button type="button" class={`boton ${n ? '' : 'boton-principal'}`} onClick={() => ctx.go('conversar')}>Conversar con {p.name}</button>}
        {pay && (
          <Spend label={label} cents={costOf(todo)}
            what={`${costWords(todo)}${base ? '' : ' La base va primero y, al quedar revisada, se piden solas las demás.'}`} ctx={ctx} onYes={() => t.order(todo)} />
        )}
        {first && <button type="button" class="boton" aria-disabled={ctx.busy} onClick={() => void ctx.act(() => t.asIs())}>Usar el retrato como está</button>}
      </div>
      {first && <p class="cajon-nota">Usarlo como está no cuesta nada. Sirve si ya tiene la pared lisa y los labios juntos.</p>}
      {onHand && n > 0 && !promised && <button type="button" class="boton boton-texto" onClick={onHand}>{hand ? 'Mejor pedirlas aquí' : 'Prefiero hacerlas a mano'}</button>}
    </div>
  );
}

function ByHand({ t, p, ctx, onFiles }: { t: Taller; p: HumanProject; ctx: Ctx; onFiles(f: File[]): void }) {
  const from = t.kept.value.base ? 'a' : 'base';
  return (
    <section class="a-mano">
      <h3>A mano, con su suscripción de Higgsfield</h3>
      <ol>
        <li>
          <p>{from === 'base' ? <><b>Descargue el retrato</b> y haga primero la base. Todas las demás salen de ella.</> : <><b>Descargue la base.</b> Todas salen de ella, nunca unas de otras.</>}</p>
          <button type="button" class="boton" aria-disabled={ctx.busy} onClick={() => void ctx.act(async () => download(await t.startOf(from), from === 'base' ? 'retrato' : 'base'))}>{from === 'base' ? 'Descargar el retrato' : 'Descargar la base'}</button>
        </li>
        <li>
          <p><b>Edítela en higgsfield.ai con {BY_HAND.edit.name}</b>, vertical {FRAME.aspect}, una vez por cada receta. Son unos {credits(BY_HAND.edit.credits)} por foto.</p>
          <Copy label="Copiar todas las recetas" text={() => allRecipes(p.persona)} />
        </li>
        <li>
          <p><b>Súbalas</b>, cada una en su casilla o varias a la vez. También puede arrastrarlas a esta página.</p>
          <Pick label="Subir varias" multiple onFiles={onFiles} />
        </li>
      </ol>
    </section>
  );
}

/** Lo que llegó sin decir qué foto es. La persona lo confirma viéndolas: una boca en la casilla de otra no la detecta nadie más. */
function Tray({ t, loose, noBase }: { t: Taller; loose: Signal<Loose[]>; noBase: boolean }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.scrollIntoView({ block: 'nearest' }), [loose.value.length]);
  const clear = () => {
    loose.value.forEach((l) => URL.revokeObjectURL(l.url));
    loose.value = [];
  };
  /** Dos no caben en la misma casilla: se cambian de lugar. */
  const put = (i: number, id: StillId | null) => {
    const was = loose.value[i]!.id;
    loose.value = loose.value.map((l, k) => (k === i ? { ...l, id } : id && l.id === id ? { ...l, id: was } : l));
  };
  return (
    <section class="reparto" ref={box} aria-labelledby="reparto-titulo">
      <h3 id="reparto-titulo">¿Cuál es cada una?</h3>
      <p>Van en el orden de las recetas. Revise que cada imagen sea la que dice.</p>
      <ul>
        {loose.value.map((l, i) => (
          <li key={l.url}>
            <img src={l.url} alt={l.file.name} />
            <select aria-label={`Qué foto es ${l.file.name}`} value={l.id ?? ''} onChange={(e) => put(i, isStillId(e.currentTarget.value) ? e.currentTarget.value : null)}>
              <option value="">No usarla</option>
              {STILLS.filter((id) => id !== 'base' || !noBase).map((id) => <option key={id} value={id}>{titleOf(id)}</option>)}
            </select>
          </li>
        ))}
      </ul>
      <div class="grupo-botones">
        <button type="button" class="boton boton-principal" onClick={() => {
          for (const l of loose.value) if (l.id) t.bring(l.id, l.file);
          clear();
        }}>Están bien, revisarlas</button>
        <button type="button" class="boton" onClick={clear}>Quitarlas</button>
      </div>
    </section>
  );
}

/* ───────── un punto por foto ───────── */

const phaseOf = (t: Taller, id: StillId) => (t.work.value?.id === id ? t.work.value.phase : undefined);
function lookNow(t: Taller, id: StillId): Look {
  const kept = t.kept.value[id];
  return lookOf(t.project.value.photos[id], { work: phaseOf(t, id), queued: t.local.value.has(id), doubts: kept?.problems.length ?? 0, off: kept?.off ?? false, trouble: kept ? undefined : t.trouble.value[id] });
}

/** Qué parte se ve en el punto: la misma cara, en el mismo lugar, en las trece. Así salta a la vista lo que cambia. */
function closeUp(t: Taller, id: StillId): Record<string, string> {
  const at = t.kept.value.base?.portrait;
  // Las otras doce ya vienen recortadas alrededor de la cara.
  if (t.kept.value[id] && id !== 'base') return { '--ancho': '100%', '--x': '0.5', '--y': '0.47', '--alto': at ? `${at.crop[3] / at.crop[2]}` : '1.2' };
  const [, top, side, height] = at?.crop ?? [0, 228, 447, 540];
  const x = at ? at.crop[0] + side / 2 : FRAME.width / 2;
  return { '--ancho': `${(FRAME.width / side) * 100}%`, '--x': `${x / FRAME.width}`, '--y': `${(top + height * 0.47) / FRAME.height}`, '--alto': `${FRAME.height / FRAME.width}` };
}

/** Lo que hay que decir de una foto, además de su letrero. */
function notesOf(t: Taller, id: StillId): string[] {
  const take = t.project.value.photos[id];
  const kept = t.kept.value[id];
  const trouble = t.trouble.value[id];
  if (t.local.value.has(id) || t.work.value?.id === id) return [];
  if (trouble) return [kept ? `${trouble} Se sigue usando la anterior.` : trouble];
  if (take?.state === 'fallo') return [take.problem ?? 'No se pudo hacer.'];
  if (take?.state === 'pedida') return take.problem ? [take.problem] : [];
  const doubts = kept?.off ? [] : kept?.problems ?? [];
  // Se repitió y la nueva no salió.
  return take?.state === 'lista' && take.problem ? [`${take.problem} Se sigue usando la anterior.`, ...doubts] : doubts;
}

function Slot({ t, id, photo, on, over, hand, ctx, onPick }: { t: Taller; id: StillId; photo: string | null; on: boolean; over: boolean; hand: boolean; ctx: Ctx; onPick(): void }) {
  const p = t.project.value;
  const kept = t.kept.value[id];
  const work = phaseOf(t, id);
  const queued = t.local.value.has(id);
  const url = useBlob(kept ? () => t.file(id) : null, kept?.sha);
  const notes = kept && url === null ? ['No se pudo traer. Se vuelve a intentar sola.'] : notesOf(t, id);
  const look = lookNow(t, id);
  const src = kept ? url : photo;
  const fixed = id === 'base' && locked(p);
  const idle = !work && !queued && stateOf(p, id) !== 'pedida' && stateOf(p, id) !== 'hecha';
  return (
    <div class="foto" role="group" aria-label={titleOf(id)} data-foto={fixed ? undefined : id} data-tono={look.tone} data-encima={over}>
      <button type="button" aria-pressed={on} aria-label={`${titleOf(id)}. ${look.text}`} onClick={onPick}>
        <span class="foto-punto" style={closeUp(t, id)}>
          <Dot waves={id !== 'base' ? 'no' : kept && url ? 'vivas' : 'apagadas'}>
            {src && <img src={src} alt="" />}
            <Shutters shut={!kept || !url} half={look.tone === 'cerca'} busy={look.tone === 'espera' || look.tone === 'cerca'} />
          </Dot>
          {look.tone === 'bien' && url ? <span class="foto-marca"><Check size="100%" /></span> : (look.tone === 'mal' || look.tone === 'duda') && <span class="foto-marca"><Alert size="100%" /></span>}
        </span>
        <b>{titleOf(id)}</b>
        <span class="foto-estado">{look.text}</span>
      </button>
      {notes.map((n) => <p key={n} class="foto-aviso">{n}</p>)}
      {idle && !fixed && (hand ? (
        <div class="foto-botones"><Copy label="Copiar receta" class="boton-mini" text={() => stillPrompt(p.persona, id)} /><Pick label={kept ? 'Subir otra' : 'Subir'} class="boton-mini" onFiles={([f]) => t.bring(id, f!)} /></div>
      ) : ctx.hasKey && !t.stuck.value && kept && url !== null && stateOf(p, id) === 'lista' && (
        <Spend label="Repetir" class="boton-mini" cents={stillCents(1)} what={`${titleOf(id)}, otra vez: unos ${usd(stillCents(1))}. Si la nueva no sirve, se sigue usando esta.`} ctx={ctx} onYes={() => t.order([id])} />
      ))}
    </div>
  );
}

/* ───────── lo que se puede hacer con la escogida ───────── */

export function StillDetail({ t, id, ctx }: { t: Taller; id: StillId; ctx: Ctx }) {
  const p = t.project.value;
  const take = p.photos[id];
  const kept = t.kept.value[id];
  const working = t.work.value?.id === id || t.local.value.has(id);
  const state = stateOf(p, id);
  const fixed = id === 'base' && locked(p);
  /** Está pagada y este navegador no la pudo revisar: decide la persona. */
  const skipped = state === 'hecha' && !working && t.skipped.value.has(id);
  const says = (key: string, text: ComponentChildren, tone = '') => <p key={key} class={tone}>{tone && <Alert size={20} />} <span>{text}</span></p>;
  return (
    <div class="pie-foto">
      <h2>{titleOf(id)}</h2>
      <p>{useOf(id)}.</p>
      {state === 'pedida' && !take?.problem && says('p', id === 'base' && t.rest.value.length ? 'Higgsfield la está haciendo.' : 'Higgsfield la está haciendo. Puede cerrar esto y volver.')}
      {notesOf(t, id).map((n) => says(n, n, kept ? 'pie-duda' : 'pie-mal'))}
      {skipped && says('s', 'Ya está pagada, así que se guarda por si en otro equipo sí se puede.')}
      {fixed && says('f', 'Las demás salieron de ella, así que ya no cambia.')}
      <div class="grupo-botones">
        {skipped && <button type="button" class="boton" onClick={() => t.retry()}>Revisarla otra vez</button>}
        {skipped && <Remove label="Descartarla" ask="¿Descartar esta foto? Hacerla otra vez cuesta de nuevo." yes="Sí, descartarla" onYes={() => void ctx.act(() => t.discard(id, take?.at ?? 0, t.trouble.value[id] ?? 'No se pudo revisar.'))} />}
        {state !== 'pedida' && !working && !fixed && <Pick label={kept ? 'Subir otra imagen' : 'Subir una imagen'} onFiles={([f]) => t.bring(id, f!)} />}
        {id !== 'base' && kept && !working && !photoOf(id).essential && <button type="button" class="boton" aria-disabled={ctx.busy} onClick={() => void ctx.act(() => t.setOff(id, !kept.off))}>{kept.off ? 'Volver a usarla' : 'No usarla'}</button>}
      </div>
    </div>
  );
}
