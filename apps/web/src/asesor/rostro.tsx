import { signal, useSignal } from '@preact/signals';
import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { AvatarStage } from '../avatar/types.ts';
import { DEFAULT_PERSONA, type HumanPack, type HumanSummary, type Persona, type StillId } from '@ventanilla/core';
import { ApiError } from '../lib/config.ts';
import { Check, Refresh, X } from '../ui/icons.tsx';
import { Arrow, Spinner } from './bits.tsx';
import { type Ctx, Problem, Remove, Use } from './preguntas.tsx';
import { Drawing } from './rostro-dibujo.tsx';
import { Photos, StillDetail } from './rostro-fotos.tsx';
import { Describe, Described, Portrait, type Own } from './rostro-pasos.tsx';
import { Taller } from './rostro-taller.ts';
import { LiveView, Monitor, Photo, Shutters, StillView, useBlob } from './rostro-totem.tsx';
import { Talk, Voice } from './rostro-vivo.tsx';
import { canGo, FACE_CENTS, nextStep, type Step, stepNote, usd } from './rostro-words.ts';
import { Dot, Fibers } from './scene.tsx';
import { admin, humans, type Session, words } from './session.ts';
import { ofPlace } from './words.ts';
import './rostro.css';

/** Qué rostro está abierto. Vive aquí para que cerrar el cajón o atender una llamada no lo pierda. */
export const atelier = signal<string | null>(null);
const NEW = 'nuevo';
/** Lo que se va escribiendo. También sobrevive a una llamada. */
const draft = signal<Persona>(DEFAULT_PERSONA);

const day = (at: number): string => new Intl.DateTimeFormat('es-HN', { day: 'numeric', month: 'long', year: 'numeric' }).format(at);
const LUCIA = `${import.meta.env.BASE_URL}avatar/lucia-poster.webp`;

/* ───────── la lista ───────── */

/** Cada rostro va en el punto de la «i». Solo de quien atiende hoy salen las ondas. */
function Face({ s, h, on }: { s: Session; h: HumanSummary | null; on: boolean }) {
  // Su cara queda guardada desde que hay base, aunque falten las otras fotos. Antes de eso, el punto está cerrado.
  const url = useBlob(h && (() => humans(s.token).file(h.id, 'retrato.webp').then((r) => r.blob())), h ? `${h.id}${h.ready}` : 'lucia');
  return (
    <div class="rostro-punto" aria-hidden="true">
      <Dot waves={on ? 'vivas' : 'no'}>{h ? (url ? <img src={url} alt="" /> : url === null && <Shutters shut />) : <img class="rostro-lucia" src={LUCIA} alt="" />}</Dot>
    </div>
  );
}

export function Faces({ s }: { s: Session }) {
  const list = useSignal<HumanSummary[] | null>(null);
  const error = useSignal<string | null>(null);
  const busy = useSignal<string | null>(null);
  const changed = useSignal(false);
  const api = humans(s.token);
  const attempt = async (what: string, fn: () => Promise<HumanSummary[]>) => {
    if (busy.value) return;
    error.value = null;
    changed.value = false;
    busy.value = what;
    try {
      list.value = await fn();
    } catch (e) {
      error.value = words(e);
      // Otra persona pudo borrarlo o ponerlo en los tótems hace un momento.
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) list.value = await api.list().catch(() => list.value);
    } finally {
      busy.value = null;
    }
  };
  useEffect(() => void attempt('cargar', api.list), []);
  const use = (h: HumanSummary | null) => void attempt(h?.id ?? 'lucia', async () => {
    const next = h ? await api.use(h.id) : await api.use3d();
    changed.value = true;
    return next;
  });
  const now = list.value?.find((h) => h.active) ?? null;

  if (!list.value) return error.value ? <><Problem text={error.value} /><button type="button" class="boton" onClick={() => void attempt('cargar', api.list)}><Refresh /> Intentar otra vez</button></> : <p class="hallazgos-nada"><Spinner /> Cargando los rostros</p>;
  return (
    <>
      <section class="hoy">
        <Fibers />
        <Face key={now?.id ?? 'lucia'} s={s} h={now} on />
        <div class="hoy-texto">
          <p>Hoy atiende en los tótems</p>
          <h2>{now ? now.name : 'Lucía 3D'}</h2>
          <p>{now ? 'Una persona inventada, hecha solo con fotos.' : 'El personaje animado de siempre.'}</p>
        </div>
      </section>
      <div role="status">{changed.value && <p class="boveda-bien"><Check /> Listo. Cada tótem cambia cuando esté libre, en unos 10 minutos. No interrumpe a nadie.</p>}</div>
      <Problem text={error.value} />
      <section class="grupo rostros">
        <h2>Rostros</h2>
        <ul>
          {list.value.map((h) => (
            <li key={h.id} class="renglon" data-estado={h.active ? 'hoy' : h.ready ? 'listo' : 'medias'}>
              <Face s={s} h={h} on={h.active} />
              <div class="rostros-quien"><b>{h.name}</b><p class="rostros-estado">{h.active ? 'Atiende hoy' : h.ready ? 'Listo para atender' : 'A medias'}</p><p class="grupo-meta">Creado el {day(h.createdAt)}</p></div>
              <div class="grupo-botones">
                <button type="button" class="boton" onClick={() => { atelier.value = h.id; }}>{h.ready ? 'Abrir' : 'Seguir'}</button>
                {h.ready && !h.active && <Use label="Usar en los tótems" name={h.name} onYes={() => use(h)} />}
                {!h.active && <Remove label="Borrar" ask={`¿Borrar a ${h.name}? Se pierden su retrato y sus fotos, y hacerlas otra vez cuesta de nuevo.`} yes="Sí, borrarlo" onYes={() => void attempt(h.id, async () => { await api.remove(h.id); return api.list(); })} />}
              </div>
            </li>
          ))}
          <li class="renglon" data-estado={now ? 'listo' : 'hoy'}>
            <Face s={s} h={null} on={!now} />
            <div class="rostros-quien"><b>Lucía 3D</b><p class="rostros-estado">{now ? 'Siempre disponible' : 'Atiende hoy'}</p></div>
            {now && <div class="grupo-botones"><Use label="Volver a la Lucía 3D" name="la Lucía 3D" onYes={() => use(null)} /></div>}
          </li>
        </ul>
      </section>
      <section class="invita">
        <div class="invita-texto">
          <h2>Un rostro que <span class="tono">se vea humano</span></h2>
          <p>Describa a una persona inventada, escoja su retrato y pida sus fotos. Después dice cualquier cosa, con los labios al paso de la voz.</p>
        </div>
        <div class="rostro-punto" aria-hidden="true"><Dot waves="no"><Shutters shut busy /></Dot></div>
        <p class="invita-precio"><b class="cifra">{usd(FACE_CENTS)}</b> <span>más o menos, y una sola vez</span></p>
        <button type="button" class="boton boton-principal" onClick={() => { atelier.value = NEW; }}>Crear un rostro <Arrow /></button>
      </section>
    </>
  );
}

/* ───────── el taller: toda la pantalla para un rostro ───────── */

/** «Usar» no es otra pantalla: está al final de conversar, para no publicar a nadie sin haberlo oído. */
const STEPS: [Step | 'usar', string][] = [['describir', 'Describir'], ['retrato', 'Retrato'], ['fotos', 'Fotos'], ['conversar', 'Conversar'], ['usar', 'Usar']];

export function Atelier({ s, onClose, onKeys }: { s: Session; onClose(): void; onKeys(): void }) {
  const id = atelier.value;
  const shop = useSignal<Taller | null>(null);
  const step = useSignal<Step>('describir');
  const error = useSignal<string | null>(null);
  const busy = useSignal(false);
  const hasKey = useSignal<boolean | null>(null);
  const round = useSignal(0);
  /** Lo que se está viendo en el tótem. */
  const look = useSignal<number | null>(null);
  const own = useSignal<Own | null>(null);
  const still = useSignal<StillId | null>(null);
  const stage = useSignal<AvatarStage | null>(null);
  const pack = useSignal<HumanPack | null>(null);
  const voice = useRef<Voice | null>(null);
  voice.current ??= new Voice(stage);
  const title = useRef<HTMLHeadingElement>(null);
  const notes = useId();

  useEffect(() => {
    if (!id || id === NEW) return;
    let gone = false;
    let made: Taller | null = null;
    error.value = null;
    humans(s.token).one(id).then(
      (p) => {
        if (gone) return;
        made = shop.value = new Taller(s.token, p);
        go(nextStep(p));
      },
      (e: unknown) => { if (!gone) error.value = words(e); },
    );
    return () => {
      gone = true;
      made?.dispose();
      shop.value = null;
    };
  }, [id, round.value]);
  useEffect(() => {
    // Sin saberlo se ofrece igual: el servidor lo dirá si falta.
    admin(s.token).vault().then((v) => { hasKey.value = !!v.higgsfield && v.higgsfield.source !== 'ninguna'; }, () => { hasKey.value = true; });
    return () => voice.current?.stop();
  }, []);
  const go = (to: Step, last = false) => {
    voice.current?.stop();
    error.value = null;
    step.value = to;
    // El foco va al título: quien usa teclado o lector de pantalla sabe que cambió.
    requestAnimationFrame(() => {
      const end = last && title.current?.closest('dialog')?.querySelector<HTMLElement>('.estreno');
      if (end) {
        end.scrollIntoView({ block: 'center' });
        return end.focus({ preventScroll: true });
      }
      title.current?.closest('dialog')?.scrollTo({ top: 0 });
      title.current?.focus();
    });
  };
  const act = async (fn: () => Promise<void>): Promise<void> => {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      await fn();
    } catch (e) {
      error.value = words(e);
      // Pudo cambiar en otra consola, o quedar hecho aunque la respuesta no llegara.
      await shop.value?.refresh();
    } finally {
      busy.value = false;
    }
  };

  const t = shop.value;
  const p = t?.project.value ?? null;
  const at = step.value;
  const chosen = p?.portraits.chosen ?? null;
  const ctx: Ctx = { act, busy: busy.value, hasKey: hasKey.value, onKeys, go };
  const waiting = s.desk.wantAvailable.value ? s.desk.queue.value[0] : undefined;

  const face = (n: number) => <Photo key={n} get={() => t!.portrait(n)} id={n} alt={`Retrato de ${p!.name}`} />;
  const seen: StillId | null = at !== 'fotos' || !t?.kept.value.base ? null : still.value && t.kept.value[still.value] ? still.value : 'base';
  const screen: ComponentChildren = at === 'conversar' && t ? <LiveView t={t} pack={pack} stage={stage} />
    : seen ? <StillView t={t!} id={seen} />
    : at === 'retrato' && own.value ? <img class="pantalla-todo" src={own.value.url} alt="El retrato que trajo" />
    : at === 'retrato' && look.value !== null && t ? face(look.value)
    : chosen !== null && t ? face(chosen)
    : <Drawing persona={p?.persona ?? draft.value} />;
  const shut = at === 'retrato' && p?.portraits.state === 'pedida' && !own.value ? 'Haciendo los retratos' : null;

  return (
    <div class="taller" data-paso={at}>
      <div class="taller-cabeza">
        {waiting && (
          <p class="taller-llaman" role="alert"><b>Alguien espera en la ventanilla {ofPlace(waiting.kiosk.place)}.</b><button type="button" class="boton boton-claro" onClick={onClose}>Ir a atender</button></p>
        )}
        <header>
          <button type="button" class="boton boton-texto" onClick={() => { atelier.value = null; }}><Back /><span>Rostros</span></button>
          <h1>{p?.name ?? (id === NEW ? <>Un rostro <span class="tono">nuevo</span></> : '')}</h1>
          <button type="button" class="boton boton-texto" aria-label="Cerrar" onClick={onClose}><X /><span>Cerrar</span></button>
        </header>
        <nav aria-label="Pasos">
          <ol class="etapas">
            {STEPS.map(([to, label], i) => {
              const real = to === 'usar' ? 'conversar' : to;
              const done = p && (to === 'describir' || (to === 'retrato' && chosen !== null) || (to === 'fotos' && canGo(p, 'conversar')) || p.active);
              return (
                <li key={to} data-hecho={!!done}>
                  <button type="button" aria-label={label} aria-describedby={`${notes}-${to}`} aria-current={at === to ? 'step' : undefined} disabled={!canGo(p, real)} onClick={() => go(real, to === 'usar')}>
                    <i aria-hidden="true">{done ? <Check size={20} /> : i + 1}</i>
                    <span>{label}<small id={`${notes}-${to}`}>{stepNote(p, to, hasKey.value !== false)}</small></span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
      <section class="taller-pared" aria-label={at === 'describir' ? 'Un dibujo de quien describe' : 'Así se ve en el tótem'}>
        <Fibers />
        <Monitor shut={shut} waves={at === 'conversar' && stage.value !== null}>{screen}</Monitor>
        <div class="taller-pie">
          {at === 'describir' && <p>{p ? 'Así lo describió.' : 'Un dibujo para darse una idea. El retrato se ve como una foto.'}</p>}
          {at === 'retrato' && <p>{own.value ? 'Este es el que trajo.' : look.value !== null && look.value !== chosen ? `Opción ${p!.portraits.count - look.value + 1}` : chosen !== null ? `Este es ${p!.name}.` : 'Aquí aparecerá su retrato.'}</p>}
          {at === 'fotos' && t && <StillDetail key={still.value} t={t} id={still.value ?? 'base'} ctx={ctx} />}
          {at === 'conversar' && <voice.current.Caption />}
        </div>
      </section>
      <div class="taller-lado">
        <Problem text={error.value} />
        {t && <Health t={t} said={error.value} />}
        <div class="taller-paso">
          {id !== NEW && !t ? (error.value ? <button type="button" class="boton" onClick={() => { round.value++; }}><Refresh /> Intentar otra vez</button> : <p class="hallazgos-nada"><Spinner /> Abriendo el rostro</p>)
            : !t || !p ? <Describe titleRef={title} draft={draft} busy={busy.value} onDone={(persona) => void act(async () => {
              const made = await humans(s.token).create(persona);
              draft.value = DEFAULT_PERSONA;
              atelier.value = made.id;
            })} />
            : at === 'describir' ? <Described titleRef={title} p={p} onAgain={() => { draft.value = p.persona; atelier.value = NEW; step.value = 'describir'; }} onNext={() => go(nextStep(p))} />
            : at === 'retrato' ? <Portrait titleRef={title} t={t} p={p} look={look} own={own} ctx={ctx} />
            : at === 'fotos' ? <Photos titleRef={title} t={t} p={p} still={still} ctx={ctx} />
            : <Talk titleRef={title} t={t} p={p} pack={pack} stage={stage} voice={voice.current} assistant={s.desk.company} ctx={ctx} api={humans(s.token)} />}
        </div>
      </div>
    </div>
  );
}

const Back = () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;

/** Lo que detiene el trabajo y no es culpa de una foto. */
function Health({ t, said }: { t: Taller; said: string | null }) {
  const stuck = t.stuck.value;
  return (
    <div role="status">
      {stuck && stuck !== said ? <div class="problema"><span><b>El trabajo se detuvo.</b> {stuck}</span><button type="button" class="boton" onClick={() => t.retry()}>Seguir</button></div>
        : t.offline.value && <p class="mensaje-red taller-red"><Spinner /> <span>Sin conexión con el servidor. Lo que pidió no se pierde; seguimos intentando.</span></p>}
    </div>
  );
}
