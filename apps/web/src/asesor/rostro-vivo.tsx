import { signal, useSignal, type Signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { RefObject, TargetedSubmitEvent } from 'preact';
import { type HumanPack, type HumanProject, PHOTO_LIST } from '@ventanilla/core';
// De `index.ts` y no de `audio.ts`: directo, el empaquetador lo mete en la entrada de la consola y el tótem terminaría abriéndola.
import { getAudioContext, resumeAudio } from '../avatar/index.ts';
import type { AvatarGesture, AvatarMood, AvatarStage } from '../avatar/types.ts';
import { Mouth } from '../totem/voice.ts';
import { Alert } from '../ui/icons.tsx';
import { ONDAS } from '../ui/logo.tsx';
import { Spinner } from './bits.tsx';
import { type Ctx, Use } from './preguntas.tsx';
import type { Taller } from './rostro-taller.ts';
import { useBlob } from './rostro-totem.tsx';
import { samePack, stateOf, titleOf } from './rostro-words.ts';
import { Dot } from './scene.tsx';
import { server, type Humans } from './session.ts';

/** Prueba a la persona como la va a oír un cliente, con la voz de este navegador. */

const MOODS: [AvatarMood, string][] = [['neutral', 'En calma'], ['warm', 'Sonríe'], ['attentive', 'Pone atención'], ['thinking', 'Busca un dato'], ['concerned', 'Le importa'], ['joy', 'Se alegra']];
const GESTURES: [AvatarGesture, string][] = [['wave', 'Saludar'], ['nod', 'Asentir'], ['present', 'Señalar abajo'], ['thanks', 'Agradecer']];

interface Line { text: string; mood: AvatarMood; gesture?: AvatarGesture }

export class Voice {
  readonly said = signal('');
  readonly mood = signal<AvatarMood>('warm');
  readonly talking = signal(false);
  private readonly mouth: Mouth;

  constructor(private readonly stage: Signal<AvatarStage | null>) {
    this.mouth = new Mouth(() => stage.peek(), getAudioContext, null);
  }

  async say(l: Line): Promise<void> {
    const s = this.stage.peek();
    if (!s) return;
    void resumeAudio();
    this.setMood(l.mood);
    if (l.gesture) s.gesture(l.gesture);
    this.said.value = l.text;
    this.talking.value = true;
    // Interrumpida por otra frase, la que manda es la nueva.
    if (await this.mouth.say(l.text)) this.talking.value = false;
  }
  setMood(m: AvatarMood): void {
    this.mood.value = m;
    this.stage.peek()?.setMood(m);
  }
  stop(): void {
    this.mouth.stop();
    this.talking.value = false;
    this.said.value = '';
  }

  /** Los subtítulos, como en el tótem. */
  readonly Caption = () => {
    const words = this.said.value.split(' ');
    const upTo = this.mouth.progress.value * words.length;
    return <p class="dicho" data-habla={this.talking.value}>{this.said.value ? words.map((w, i) => <span key={i} data-ya={i <= upTo}>{w} </span>) : 'Toque una frase para oírla.'}</p>;
  };
}

const hasVoice = (): boolean => 'speechSynthesis' in window && speechSynthesis.getVoices().some((v) => /^es\b/i.test(v.lang.replace('_', '-')));

export function Talk({ titleRef, t, p, pack, stage, voice, assistant, ctx, api }: {
  titleRef: RefObject<HTMLHeadingElement | null>; t: Taller; p: HumanProject; pack: Signal<HumanPack | null>; stage: Signal<AvatarStage | null>; voice: Voice; assistant: string; ctx: Ctx; api: Humans;
}) {
  const name = server.value?.company.assistantName ?? 'Lucía';
  const lines: Line[] = [
    { text: `Buenas tardes. Soy ${name}, la asistente virtual de ${assistant}. ¿En qué le puedo ayudar?`, mood: 'warm', gesture: 'wave' },
    { text: 'Don Ramón, tiene una factura pendiente por novecientos noventa y nueve lempiras con noventa y nueve centavos. ¿La pagamos de una vez?', mood: 'neutral', gesture: 'present' },
    { text: 'Disculpe la espera. Entiendo que se quedó sin internet; ya lo estoy revisando.', mood: 'concerned' },
    { text: 'Listo, ya quedó pagado y su internet ya está activo. ¡Que le vaya muy bien!', mood: 'joy', gesture: 'thanks' },
  ];
  const own = useSignal('');
  const listening = useSignal(false);
  const silent = useSignal(false);
  /** Lo que ven hoy los tótems, si es este rostro. `undefined` mientras se averigua. */
  const live = useSignal<HumanPack | null | undefined>(p.active ? undefined : null);
  const done = useSignal(false);
  const ready = stage.value !== null;
  const { base } = t.kept.value;
  const face = useBlob(base ? () => t.file('base') : null, base?.sha);
  useEffect(() => {
    const check = () => { silent.value = !hasVoice(); };
    check();
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.addEventListener('voiceschanged', check);
    return () => speechSynthesis.removeEventListener('voiceschanged', check);
  }, []);
  useEffect(() => {
    if (!p.active) {
      live.value = null;
      return;
    }
    t.live().then((x) => { live.value = x; }, () => { live.value = null; });
  }, [p.active]);

  const speak = (l: Line) => {
    listening.value = false;
    stage.value?.setListening(false);
    void voice.say(l);
  };
  const say = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (own.value.trim()) speak({ text: own.value.trim(), mood: voice.mood.value });
  };
  const upToDate = p.active && !!live.value && samePack(live.value, pack.value) && t.current(live.value);
  /** Pagadas y sin terminar: el rostro saldría sin ellas. */
  const coming = PHOTO_LIST.filter(({ id }) => ['pedida', 'hecha'].includes(stateOf(p, id)));
  const use = () => void ctx.act(async () => {
    const now = pack.value;
    if (!now) return;
    await t.publish(now);
    await api.use(t.id);
    live.value = now;
    done.value = true;
    await t.refresh();
  });
  return (
    <>
      <div class="paso-titulo">
        <h2 ref={titleRef} tabIndex={-1}>Converse con <span class="tono">{p.name}</span></h2>
        <p>Así se va a ver frente a los clientes, con las fotos que hay hasta ahora. {silent.value ? 'Este navegador no tiene una voz en español: verá los labios, pero sin sonido.' : 'La voz de los tótems suena mejor que la de este navegador.'}</p>
      </div>
      <section class="frases" aria-label="Frases para probar">
        {lines.map((l) => <button key={l.text} type="button" disabled={!ready} aria-pressed={voice.said.value === l.text && voice.talking.value} onClick={() => speak(l)}><svg viewBox="430 -8 172 228" aria-hidden="true"><circle cx="465.2" cy="103.7" r="25.5" />{ONDAS.map((d) => <path key={d} d={d} />)}</svg><span>{l.text}</span></button>)}
        <form onSubmit={say}>
          <div class="campo"><label for="frase-propia">Otra frase</label><input id="frase-propia" type="text" maxLength={200} autocomplete="off" value={own.value} placeholder="Su recibo sale por aquí abajo." onInput={(e) => { own.value = e.currentTarget.value; }} /></div>
          <button class="boton" disabled={!ready || !own.value.trim()}>Que lo diga</button>
        </form>
      </section>
      <section class="mandos">
        <div role="group" aria-labelledby="mandos-cara"><h3 id="mandos-cara">Expresión</h3><div>{MOODS.map(([m, label]) => <button key={m} type="button" class="boton" disabled={!ready} aria-pressed={voice.mood.value === m} onClick={() => voice.setMood(m)}>{label}</button>)}</div></div>
        <div role="group" aria-labelledby="mandos-gesto"><h3 id="mandos-gesto">Gestos</h3><div>{GESTURES.map(([g, label]) => <button key={g} type="button" class="boton" disabled={!ready} onClick={() => stage.value?.gesture(g)}>{label}</button>)}
          <button type="button" class="boton" disabled={!ready} aria-pressed={listening.value} onClick={() => { voice.stop(); listening.value = !listening.value; stage.value?.setListening(listening.value); }}>Escuchar al cliente</button></div></div>
      </section>
      <section class="estreno" data-hoy={upToDate} tabIndex={-1} aria-label="Usar en los tótems">
        <div class="rostro-punto" aria-hidden="true"><Dot waves={upToDate ? 'vivas' : 'apagadas'}>{face && <img src={face} alt="" />}</Dot></div>
        <div class="estreno-texto">{upToDate ? <><h3>{p.name} atiende hoy en los tótems</h3><p>{done.value ? 'Cada tótem cambia cuando esté libre, en unos 10 minutos. No interrumpe a nadie.' : 'Lo que ve aquí es lo mismo que ven los clientes.'}</p></>
          : <><h3>{p.active ? 'Hay cambios que los tótems todavía no tienen' : '¿Ya está para atender?'}</h3><p>Se cambia en todos los tótems. Puede volver a la Lucía 3D cuando quiera, desde la lista de rostros.</p>
            {coming.length > 0 && <p class="paso-nota"><Alert size={20} /> <span>{coming.length === 1 ? `Falta que termine «${titleOf(coming[0]!.id)}»` : `Faltan ${coming.length} fotos por terminar`}. Si lo usa ahora, sale sin {coming.length === 1 ? 'ella' : 'ellas'}.</span></p>}
            {ctx.busy ? <p class="paso-nota" role="status"><Spinner /> <span>Publicando</span></p> : live.value !== undefined && pack.value && <Use principal label={p.active ? 'Actualizar los tótems' : 'Usar en los tótems'} name={p.name} onYes={use} />}</>}</div>
      </section>
    </>
  );
}
