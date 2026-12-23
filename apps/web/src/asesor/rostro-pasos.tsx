import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useId } from 'preact/hooks';
import type { RefObject, TargetedSubmitEvent } from 'preact';
import { BY_HAND, FRAME, MODELS, PORTRAIT_CENTS, portraitPrompt, readPersona, type HumanProject, type Persona } from '@ventanilla/core';
import { Check } from '../ui/icons.tsx';
import { Field } from './access.tsx';
import { Spinner } from './bits.tsx';
import { type Ctx, Problem, Sure } from './preguntas.tsx';
import { Drawing } from './rostro-dibujo.tsx';
import { Copy, NoKey, Pick, Spend, useDrop } from './rostro-fotos.tsx';
import { readPortrait } from './rostro-imagen.ts';
import type { Taller } from './rostro-taller.ts';
import { Photo, Shutters } from './rostro-totem.tsx';
import { credits, stateOf, SUGGESTIONS, usd, WALLS, wrongWords } from './rostro-words.ts';
import { Dot } from './scene.tsx';

type TitleRef = RefObject<HTMLHeadingElement | null>;

/* ───────── 1. describir ───────── */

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
        <h2 ref={titleRef} tabIndex={-1}>¿Quién va a <span class="tono">atender?</span></h2>
        <p>Describa con palabras a una persona inventada. No puede ser nadie real, y por eso aquí no se sube una foto para copiar a alguien.</p>
      </div>
      <fieldset class="sugeridos">
        <legend>Para empezar</legend>
        {SUGGESTIONS.map((p) => (
          <button key={p.name} type="button" aria-pressed={same(p, v)} onClick={() => suggest(p)}><i class="sugerido"><Drawing persona={p} busto /></i><b>{p.name}</b><span>{p.age} años</span></button>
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
      <Long label="Cómo viste" value={v.clothes} max={140} rows={1} onInput={(clothes) => set({ clothes })} />
      <div>
        <Long label="La pared de atrás" value={v.wall} max={140} rows={1} onInput={(wall) => set({ wall })} />
        <div class="colores" role="group" aria-label="Colores para la pared">
          {WALLS.map(({ name, color, text }) => <button key={name} type="button" aria-label={`Pared ${name}`} aria-pressed={v.wall === text} onClick={() => set({ wall: text })}><i style={{ background: color }} />{name}</button>)}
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

/** Crece con lo que se escribe. Es una descripción corrida: un renglón nuevo cuenta como espacio. */
function Long({ label, value, onInput, hint, max, rows = 3 }: { label: string; value: string; onInput(v: string): void; hint?: string; max: number; rows?: number }) {
  const id = useId();
  return <div class="campo"><label for={id}>{label}</label><textarea id={id} rows={rows} required maxLength={max} value={value} aria-describedby={hint && `${id}-h`} onInput={(e) => onInput(e.currentTarget.value.replace(/\n/g, ' '))} />{hint && <p class="campo-nota" id={`${id}-h`}>{hint}</p>}</div>;
}

/** Ya creado, la descripción no cambia: el retrato y las fotos salieron de ella. */
export function Described({ titleRef, p, onAgain, onNext }: { titleRef: TitleRef; p: HumanProject; onAgain(): void; onNext(): void }) {
  const f = p.persona;
  return (
    <>
      <div class="paso-titulo"><h2 ref={titleRef} tabIndex={-1}>Así lo <span class="tono">describió</span></h2><p>De aquí salen el retrato y las fotos, así que ya no cambia. Puede copiarla a un rostro nuevo y ajustarla.</p></div>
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

/** El lugar de los retratos que todavía no están: cerrados, y con sus ondas si ya los están haciendo. */
const Coming = ({ n, busy = false }: { n: number; busy?: boolean }) => <div class="retratos retratos-faltan" aria-hidden="true">{Array.from({ length: n }, (_, i) => <span key={i}><Dot waves="no"><Shutters shut busy={busy} /></Dot></span>)}</div>;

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
  useEffect(() => {
    // Con un navegador que no puede revisar las fotos, mejor saberlo antes de pagar los retratos.
    t.warm();
    return drop;
  }, []);
  // Al llegar los nuevos se muestra el primero: es lo que la persona está esperando ver.
  const last = useSignal(count);
  useEffect(() => {
    if (count > last.value) look.value = last.value + 1;
    last.value = count;
  }, [count]);
  const bring = async ([f]: File[]) => {
    if (!f || fixed || doing) return;
    error.value = null;
    try {
      const blob = await readPortrait(f);
      drop();
      own.value = { blob, url: URL.createObjectURL(blob) };
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'No se pudo abrir esa imagen.';
    }
  };
  useDrop((files) => void bring(files));
  const order = Array.from({ length: count }, (_, i) => count - i);
  const n = MODELS.portrait.batch;
  return (
    <>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>{count ? 'Escoja' : 'Ahora,'} <span class="tono">su retrato</span></h2>
        <p>{fixed ? 'Ya hay fotos hechas con este retrato, así que no se cambia. Para usar otro, cree un rostro nuevo.' : 'Todas las fotos salen de él. Escoja uno que mire de frente, con los hombros a la vista y el cabello lejos de la boca.'}</p>
      </div>
      {doing && <p class="paso-nota" role="status"><Spinner /> <span>{problem ?? `Higgsfield está haciendo los ${n} retratos. Puede cerrar esto y volver: no se pierden.`}</span></p>}
      {doing && <Coming n={n} busy />}
      {state === 'fallo' && <Problem text={problem ?? 'No se pudieron hacer los retratos.'} />}
      <Problem text={error.value} />
      {own.value ? (
        <Sure calmo ask="¿Es una persona inventada, hecha con esta receta?" yes={ctx.busy ? 'Subiéndolo' : 'Sí, usar este retrato'} no="No, quitarlo" onNo={drop}
          onYes={() => void ctx.act(async () => {
            await t.change((api, id) => api.ownPortrait(id, own.value!.blob));
            drop();
            look.value = null;
            ctx.go('fotos');
          })}>
          <p class="seguro-nota">No use la foto de una persona real, aunque le haya dado permiso: en los tótems diría cosas que ella nunca dijo.</p>
        </Sure>
      ) : (
        <>
          {count > 0 && (
            <div class="retratos" role="group" aria-label="Retratos">
              {order.map((n, i) => (
                <button key={n} type="button" aria-pressed={seen === n} aria-label={`Opción ${i + 1}${chosen === n ? ', escogido' : ''}`} onClick={() => { look.value = n; }}>
                  <Dot waves="no"><Photo get={() => t.portrait(n)} id={n} alt="" /></Dot>
                  {chosen === n ? <span class="retratos-este"><Check size={18} /> Escogido</span> : <span>Opción {i + 1}</span>}
                </button>
              ))}
            </div>
          )}
          {seen !== null && seen === chosen && !fixed && <button type="button" class="boton boton-principal boton-grande" onClick={() => ctx.go('fotos')}>Seguir a las fotos</button>}
          {seen !== null && seen !== chosen && !fixed && (
            <div class="paso-fin">
              <button type="button" class="boton boton-principal boton-grande" aria-disabled={ctx.busy} onClick={() => void ctx.act(async () => { await t.change((api, id) => api.choose(id, seen)); look.value = null; ctx.go('fotos'); })}>{ctx.busy ? <><Spinner /> Guardando</> : 'Quedarme con este'}</button>
              {stateOf(p, 'base') !== 'nada' && <p>La base hecha con el otro retrato se descarta.</p>}
            </div>
          )}
          {!fixed && !doing && (
            <section class="caminos">
              {ctx.hasKey ? !t.stuck.value && (
                <div><h3>{count ? 'Ninguno convence' : 'Hacerlo aquí'}</h3><p>{count ? `Pida otros ${n} con la misma descripción. Los de ahora se quedan.` : `Higgsfield hace ${n} a partir de su descripción y usted escoge.`}</p>
                  {!count && <Coming n={n} />}
                  <Spend label={count ? `Hacer otros ${n}` : `Hacer ${n} retratos`} class={count ? '' : 'boton-principal'} cents={PORTRAIT_CENTS} what={`${n} retratos: unos ${usd(PORTRAIT_CENTS)}.`} ctx={ctx} onYes={() => t.change((api, id) => api.orderPortraits(id, PORTRAIT_CENTS, p.portraits.at))} /></div>
              ) : ctx.hasKey === false && <NoKey ctx={ctx} text="Para hacer los retratos desde aquí falta la llave de Higgsfield." />}
              <div><h3>Hacerlo a mano</h3><p>Copie la receta y péguela en higgsfield.ai con <b>{BY_HAND.portrait.name}</b>, vertical {FRAME.aspect}. Son unos {credits(BY_HAND.portrait.credits)} por retrato. Suba el que más le guste, o arrástrelo aquí.</p>
                <div class="grupo-botones"><Copy label="Copiar la receta" text={() => portraitPrompt(p.persona)} /><Pick label="Subir el retrato" onFiles={(f) => void bring(f)} /></div></div>
            </section>
          )}
        </>
      )}
    </>
  );
}
