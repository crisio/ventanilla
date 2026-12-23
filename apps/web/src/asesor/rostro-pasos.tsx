import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useId } from 'preact/hooks';
import type { RefObject, TargetedSubmitEvent } from 'preact';
import { filmingCents, readPersona, type HumanProject, type Persona, type ShotId } from '@ventanilla/core';
import { Alert, Check } from '../ui/icons.tsx';
import { Field } from './access.tsx';
import { Spinner } from './bits.tsx';
import { type Ctx, Problem, Sure } from './preguntas.tsx';
import { Drawing } from './rostro-dibujo.tsx';
import { readPortrait, type Taller } from './rostro-taller.ts';
import { Copy, Pick, Spend, TakeWindow } from './rostro-toma.tsx';
import { Photo, useBlob } from './rostro-totem.tsx';
import { ESSENTIAL, EXTRA, filmingCost, fullRecipe, locked, missing, portraitCents, portraitRecipe, progressWords, SUGGESTIONS, usd, wrongWords } from './rostro-words.ts';

type TitleRef = RefObject<HTMLHeadingElement | null>;

/* ───────── 1. describir ───────── */

const WALLS: [string, string][] = [['azul añil', '#3157c9'], ['ocre suave', '#f0bd57'], ['rosado viejo', '#e2ab9d'], ['verde claro', '#9ccdb8'], ['color teja', '#c4674c'], ['blanco', '#f7f5ee']];
const wallText = (color: string): string => `pared de cal pintada de ${color}, lisa y sin nada colgado`;
const same = (a: Persona, b: Persona): boolean => (Object.keys(a) as (keyof Persona)[]).every((k) => a[k] === b[k]);

export function Describe({ titleRef, draft, busy, onDone }: { titleRef: TitleRef; draft: Signal<Persona>; busy: boolean; onDone(p: Persona): void }) {
  const wrong = useSignal<string[]>([]);
  /** Lo que había escrito antes de tocar una sugerencia. */
  const mine = useSignal<Persona | null>(null);
  const v = draft.value;
  const set = (p: Partial<Persona>) => { draft.value = { ...draft.value, ...p }; };
  const suggest = (p: Persona) => {
    if (!SUGGESTIONS.some((x) => same(x, v))) mine.value = v;
    draft.value = p;
    wrong.value = [];
  };
  const submit = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const r = readPersona(v);
    wrong.value = r.wrong.map(wrongWords);
    if (!r.wrong.length) onDone(r.persona);
  };
  return (
    <form class="describe" onSubmit={submit}>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>¿Quién va a atender?</h2>
        <p>Describa con palabras a una persona inventada. No puede ser nadie real, y por eso aquí no se sube una foto para copiar a alguien.</p>
      </div>
      <fieldset class="sugeridos">
        <legend>Para empezar</legend>
        {SUGGESTIONS.map((p) => (
          <button key={p.name} type="button" aria-pressed={same(p, v)} onClick={() => suggest(p)}><Drawing persona={p} busto /><b>{p.name}</b><span>{p.age} años</span></button>
        ))}
      </fieldset>
      {mine.value && !same(mine.value, v) && <button type="button" class="boton boton-texto" onClick={() => { draft.value = mine.value!; mine.value = null; }}>Volver a lo que yo había escrito</button>}
      <div class="describe-corto">
        <Field label="Nombre" value={v.name} onInput={(name) => set({ name })} maxLength={40} autocomplete="off" hint="Para reconocerlo en la lista." />
        <fieldset class="campo genero"><legend>Es</legend><div class="turno">
          {(['mujer', 'hombre'] as const).map((g) => <button key={g} type="button" role="radio" aria-checked={v.gender === g} onClick={() => set({ gender: g })}>{g === 'mujer' ? 'Mujer' : 'Hombre'}</button>)}
        </div></fieldset>
        <Age value={v.age} onInput={(age) => set({ age })} />
      </div>
      {v.gender === 'hombre' && <p class="paso-nota">Por ahora los tótems hablan con voz de mujer y dicen «la asistente virtual». Con un hombre, la cara y la voz no van a coincidir.</p>}
      <Long label="Cómo se ve" value={v.look} max={240} onInput={(look) => set({ look })} hint="Piel, cabello, ojos, expresión. Mejor sin lentes: esconden la mirada." />
      <Field label="Cómo viste" value={v.clothes} onInput={(clothes) => set({ clothes })} maxLength={140} autocomplete="off" />
      <div>
        <Field label="La pared de atrás" value={v.wall} onInput={(wall) => set({ wall })} maxLength={140} autocomplete="off" />
        <div class="colores" role="group" aria-label="Colores para la pared">
          {WALLS.map(([name, color]) => <button key={name} type="button" title={name} aria-label={`Pared ${name}`} aria-pressed={v.wall === wallText(name)} style={{ background: color }} onClick={() => set({ wall: wallText(name) })} />)}
        </div>
      </div>
      {wrong.value.length > 0 && <Problem text={wrong.value.join(' ')} />}
      <div class="paso-fin">
        <button class="boton boton-principal boton-grande" aria-disabled={busy}>{busy ? <><Spinner /> Guardando</> : 'Seguir al retrato'}</button>
        <p>Todavía no cuesta nada. Después de este paso la descripción ya no cambia.</p>
      </div>
    </form>
  );
}

function Age({ value, onInput }: { value: number; onInput(n: number): void }) {
  const id = useId();
  return <div class="campo"><label for={id}>Edad</label><input id={id} type="number" inputMode="numeric" min={22} max={70} step={1} required value={Number.isNaN(value) ? '' : value} aria-describedby={`${id}-h`} onInput={(e) => onInput(e.currentTarget.valueAsNumber)} /><p class="campo-nota" id={`${id}-h`}>De 22 a 70.</p></div>;
}

function Long({ label, value, onInput, hint, max }: { label: string; value: string; onInput(v: string): void; hint: string; max: number }) {
  const id = useId();
  return <div class="campo"><label for={id}>{label}</label><textarea id={id} rows={3} required maxLength={max} value={value} aria-describedby={`${id}-h`} onInput={(e) => onInput(e.currentTarget.value)} /><p class="campo-nota" id={`${id}-h`}>{hint}</p></div>;
}

/** Ya creado, la descripción no cambia: el retrato y las tomas salieron de ella. */
export function Described({ titleRef, p, onAgain, onNext }: { titleRef: TitleRef; p: HumanProject; onAgain(): void; onNext(): void }) {
  const f = p.persona;
  return (
    <>
      <div class="paso-titulo"><h2 ref={titleRef} tabIndex={-1}>Así lo describió</h2><p>De aquí salieron el retrato y las tomas, así que ya no cambia. Puede copiarla a un rostro nuevo y ajustarla.</p></div>
      <dl class="descrito">
        <dt>Es</dt><dd>{f.gender === 'mujer' ? 'Mujer' : 'Hombre'} de {f.age} años</dd>
        <dt>Cómo se ve</dt><dd>{f.look}</dd>
        <dt>Cómo viste</dt><dd>{f.clothes}</dd>
        <dt>La pared de atrás</dt><dd>{f.wall}</dd>
        {p.spentCents > 0 && <><dt>Pedido a Higgsfield</dt><dd>Unos {usd(p.spentCents)} hasta hoy</dd></>}
      </dl>
      <div class="grupo-botones"><button type="button" class="boton boton-principal" onClick={onNext}>Seguir</button><button type="button" class="boton" onClick={onAgain}>Crear otro a partir de este</button></div>
    </>
  );
}

/* ───────── 2. retrato ───────── */

export interface Own { blob: Blob; url: string }

export function Portrait({ titleRef, t, p, look, own, ctx }: { titleRef: TitleRef; t: Taller; p: HumanProject; look: Signal<number | null>; own: Signal<Own | null>; ctx: Ctx }) {
  const error = useSignal<string | null>(null);
  const { count, chosen, state, problem } = p.portraits;
  const fixed = !t.canChangePortrait;
  const doing = state === 'pedida';
  const seen = look.value ?? chosen;
  const drop = () => {
    if (own.value) URL.revokeObjectURL(own.value.url);
    own.value = null;
  };
  useEffect(() => drop, []);
  // Al llegar los nuevos se muestra el primero: es lo que la persona está esperando ver.
  const last = useSignal(count);
  useEffect(() => {
    if (count > last.value) look.value = last.value + 1;
    last.value = count;
  }, [count]);
  const bring = async (f: File) => {
    error.value = null;
    try {
      const blob = await readPortrait(f);
      drop();
      own.value = { blob, url: URL.createObjectURL(blob) };
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'No se pudo abrir esa imagen.';
    }
  };
  const order = Array.from({ length: count }, (_, i) => count - i);
  return (
    <>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>{count ? 'Escoja su retrato' : 'Ahora, su retrato'}</h2>
        <p>{fixed ? 'Ya hay tomas hechas con este retrato, así que no se cambia. Para usar otro, cree un rostro nuevo.' : 'Todas las tomas empiezan y terminan en él. Escoja uno que mire de frente, con los labios juntos y el cabello lejos de la boca.'}</p>
      </div>
      {doing && <p class="paso-nota" role="status"><Spinner /> <span>{problem ?? 'Higgsfield está haciendo los cuatro retratos. Puede cerrar esto y volver: no se pierden.'}</span></p>}
      {state === 'fallo' && <Problem text={problem ?? 'No se pudieron hacer los retratos.'} />}
      <Problem text={error.value ?? (chosen !== null ? t.portraitProblem.value : null)} />
      {own.value ? (
        <Sure calmo ask="¿Es una persona inventada, hecha con esta receta?" yes={ctx.busy ? 'Subiéndolo' : 'Sí, usar este retrato'} no="No, quitarlo" onNo={drop}
          onYes={() => void ctx.act(async () => {
            await t.change((api, id) => api.ownPortrait(id, own.value!.blob));
            drop();
            look.value = null;
            ctx.go('filmar');
          })}>
          <p class="seguro-nota">No use la foto de una persona real, aunque le haya dado permiso: en los tótems diría cosas que ella nunca dijo.</p>
        </Sure>
      ) : (
        <>
          {count > 0 && (
            <div class="retratos" role="group" aria-label="Retratos">
              {order.map((n, i) => (
                <button key={n} type="button" aria-pressed={seen === n} aria-label={`Opción ${i + 1}${chosen === n ? ', escogido' : ''}`} onClick={() => { look.value = n; }}>
                  <Photo get={() => t.portrait(n)} id={n} alt="" />
                  {chosen === n && <span class="retratos-este"><Check size={18} /> Escogido</span>}
                </button>
              ))}
            </div>
          )}
          {seen !== null && seen === chosen && !fixed && !t.portraitProblem.value && <button type="button" class="boton boton-principal boton-grande" onClick={() => ctx.go('filmar')}>Seguir a filmar</button>}
          {seen !== null && seen !== chosen && !fixed && <button type="button" class="boton boton-principal boton-grande" aria-disabled={ctx.busy} onClick={() => void ctx.act(async () => { await t.change((api, id) => api.choose(id, seen)); look.value = null; ctx.go('filmar'); })}>{ctx.busy ? <><Spinner /> Guardando</> : 'Quedarme con este'}</button>}
          {!fixed && !doing && (
            <section class="caminos">
              {ctx.hasKey ? (
                <div><h3>{count ? 'Ninguno convence' : 'Hacerlo aquí'}</h3><p>{count ? 'Pida otros cuatro con la misma descripción. Los de ahora se quedan.' : 'Higgsfield hace cuatro a partir de su descripción y usted escoge.'}</p>
                  <Spend label={count ? 'Hacer otros 4' : 'Hacer 4 retratos'} principal={!count} cents={portraitCents} what={`Cuatro retratos: unos ${usd(portraitCents)}.`} ctx={ctx} onYes={() => t.change((api, id) => api.orderPortraits(id, portraitCents))} /></div>
              ) : ctx.hasKey === false && <NoKey ctx={ctx} text="Para hacer los retratos desde aquí falta la llave de Higgsfield." />}
              <div><h3>Traer uno hecho por fuera</h3><p>Copie la receta, hágalo con su propia cuenta de Higgsfield y súbalo. Tiene que ser vertical, de 9:16.</p>
                <div class="grupo-botones"><Copy label="Copiar la receta" text={() => portraitRecipe(p.persona)} /><Pick label="Subir el retrato" accept="image/png,image/jpeg,image/webp" onFile={(f) => void bring(f)} /></div></div>
            </section>
          )}
        </>
      )}
    </>
  );
}

const NoKey = ({ ctx, text }: { ctx: Ctx; text: string }) => (
  <div class="sin-llave"><p>{text}</p><button type="button" class="boton" onClick={ctx.onKeys}>Ir a Llaves</button></div>
);

/* ───────── 3. filmar ───────── */

export function Film({ titleRef, t, p, take, ctx }: { titleRef: TitleRef; t: Taller; p: HumanProject; take: Signal<ShotId | null>; ctx: Ctx }) {
  const { chosen } = p.portraits;
  const photo = useBlob(chosen === null ? null : () => t.portrait(chosen), chosen);
  const bad = t.portraitProblem.value;
  const inHand = (id: ShotId): boolean => t.local.value.has(id) || t.work.value?.shot === id;
  // La que acaba de quedar lista se muestra sola, salvo que la persona ya esté viendo otra.
  const before = useSignal<ReadonlySet<string>>(new Set(Object.keys(t.kept.value)));
  const touched = useSignal(false);
  useEffect(() => {
    const now = Object.keys(t.kept.value) as ShotId[];
    const fresh = now.find((id) => !before.value.has(id));
    before.value = new Set(now);
    if (!touched.value && (fresh || !take.value)) take.value = fresh ?? now[0] ?? 'reposo';
  }, [t.kept.value]);

  const group = (ids: readonly ShotId[], cls: string) => (
    <div class={`tomas ${cls}`}>
      {ids.map((id) => <TakeWindow key={id} t={t} id={id} photo={photo || null} on={take.value === id} onPick={() => { touched.value = true; take.value = id; }} />)}
    </div>
  );
  const film = (ids: readonly ShotId[], all: string, principal: boolean) => {
    const left = missing(p, ids).filter((id) => !inHand(id));
    if (!left.length || !t.portraitOk.value) return null;
    const label = left.length === ids.length ? all : left.length === 1 ? 'Filmar la que falta' : `Filmar las ${left.length} que faltan`;
    return <Spend label={label} principal={principal} cents={filmingCents(left)} what={filmingCost(left)} ctx={ctx} onYes={() => t.change((api, id) => api.film(id, left, filmingCents(left)))} />;
  };
  const working = !!t.work.value || (!t.stuck.value && (Object.keys(p.shots) as ShotId[]).some((id) => p.shots[id]!.state === 'filmada' && !t.skipped.value.has(id)));
  return (
    <>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>Se filma una sola vez</h2>
        <p>Cada ventana es una toma corta y sin sonido. Se abre cuando está lista.</p>
        <p role="status">{progressWords(p)}</p>
      </div>
      {t.checking.value && <p class="paso-nota" role="status"><Spinner /> <span>Revisando que el retrato sirva</span></p>}
      {bad && <div class="problema"><Alert /><span>{bad}</span>{!locked(p) && <button type="button" class="boton" onClick={() => ctx.go('retrato')}>Escoger otro retrato</button>}</div>}
      {working && <p class="paso-nota" role="status"><Spinner /> <span>Revisando las tomas en este equipo. Deje esta página abierta; si se va, sigue cuando vuelva.</span></p>}
      {ctx.hasKey === false && <NoKey ctx={ctx} text="Sin la llave de Higgsfield no se filma desde aquí. Puede copiar la receta, filmar con su propia cuenta y subir cada video en su ventana." />}
      <section class="tramo">
        <h3>Con estas cuatro ya puede atender</h3>
        {group(ESSENTIAL, 'tomas-4')}
        <div class="tramo-fin">
          {t.essentials.value && <button type="button" class="boton boton-principal" onClick={() => ctx.go('conversar')}>Conversar con {p.name}</button>}
          {ctx.hasKey && film(ESSENTIAL, 'Filmar estas cuatro', true)}
        </div>
      </section>
      <section class="tramo">
        <h3>Para que se vea más vivo</h3>
        <p class="cajon-nota">Lo que falte usa la toma más parecida.</p>
        {group(EXTRA, 'tomas-13')}
        <div class="tramo-fin">
          {ctx.hasKey && film(EXTRA, `Filmar estas ${EXTRA.length}`, t.essentials.value)}
          <Copy label="Copiar todas las recetas" text={() => fullRecipe(p.persona)} />
        </div>
      </section>
    </>
  );
}
