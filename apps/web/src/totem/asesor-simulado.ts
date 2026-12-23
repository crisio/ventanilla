/**
 * El asesor de la demostración en un teléfono, donde no hay una consola al lado para que
 * alguien conteste. Hace lo que haría una persona: contesta la fila, abre la cuenta, enciende
 * el lector y se despide. Habla con el hub igual que la consola; lo único distinto es que
 * nadie está del otro lado, y en la pantalla siempre se dice que es simulado.
 */
import { signal } from '@preact/signals';
import { DEMO_CUSTOMERS, packFiles, type CustomerAccount, type OperatorInfo, type Payment, type ToOperator } from '@ventanilla/core';
import { getAudioContext } from '../avatar/audio.ts';
import type { AvatarMood, AvatarStage } from '../avatar/types.ts';
import { siteGuest } from '../humano/find.ts';
import { linkOperatorLocal } from '../lib/link.ts';
import type { CallView } from '../lib/rtc.ts';
import { clip, download } from './grabada.ts';
import type { Kiosk } from './kiosk.ts';
import { playPlain } from './voice.ts';

const WHO: OperatorInfo = { id: 'asesor-simulado', name: 'Daniel Reyes', title: 'Asesor simulado' };
const FACE = 'daniel';

/** Lo grabado en `public/voz/daniel`. Si cambia una frase, hay que grabarla otra vez. */
const LINES = {
  'con-cuenta': ['Buenas tardes, le saluda Daniel. Ya tengo su cuenta aquí conmigo.', 'warm'],
  buscando: ['Buenas tardes, le saluda Daniel. Deme un momentito y busco su cuenta.', 'warm'],
  cobro: ['Ya la vi: tiene un pago pendiente. Le enciendo el lector; acerque su tarjeta cuando guste.', 'thinking'],
  aprobado: ['¡Listo! Su pago ya entró y su internet ya está funcionando. Gracias por la paciencia. ¡Que tenga muy buen día!', 'joy'],
  rechazado: ['El banco no aprobó la tarjeta, pero no se le cobró nada. Le enciendo el lector otra vez.', 'neutral'],
  despedida: ['No se preocupe, puede pagarlo cuando guste. ¡Que tenga muy buen día!', 'warm'],
  'al-dia': ['Su cuenta está al día, así que esto es de nuestro lado. Hoy mismo le mando a un técnico. ¡Que tenga muy buen día!', 'warm'],
} as const satisfies Record<string, readonly [string, AvatarMood]>;
type Line = keyof typeof LINES;

/** Lo que tarda en contestar: que Lucía alcance a decir que ya lo comunica. */
const RINGS = 4200;
/** En `cobro` y en `rechazado`, cuándo dice «le enciendo el lector». */
const READER_AT = { cobro: 2600, rechazado: 4200 } as const;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SimulatedAdviser {
  /** Lo que está diciendo, para leerlo. */
  readonly words = signal('');
  private readonly link = linkOperatorLocal(WHO);
  private stage: AvatarStage | null = null;
  private call: CallView | null = null;
  private account: CustomerAccount | null = null;
  /** Cada llamada tiene el suyo: al colgar, lo que iba a decir ya no se dice. */
  private talk = new AbortController();
  private busy = false;
  private ringing = 0;
  /** Cobros que ya contestó. */
  private readonly settled = new Set<string>();

  constructor(private readonly k: Kiosk) {
    this.link.on((m) => this.receive(m));
    // Mientras Lucía saluda: así, al llamarlo, contesta enseguida.
    setTimeout(() => void this.prepare().catch(() => undefined), 4000);
  }

  private async prepare(): Promise<void> {
    const guest = await siteGuest(FACE);
    await Promise.all([...packFiles(guest.pack).map((f) => guest.load(f, AbortSignal.timeout(20_000))), ...Object.keys(LINES).map((l) => download(`${FACE}/${l}.mp3`)), import('../humano/stage.ts')]);
  }

  private receive(m: ToOperator): void {
    switch (m.t) {
      case 'bienvenida':
        this.link.send({ t: 'disponible', on: true });
        return;
      case 'fila': {
        const next = m.queue[0];
        clearTimeout(this.ringing);
        if (next && !this.busy) this.ringing = window.setTimeout(() => this.link.send({ t: 'atender', sessionId: next.sessionId }), RINGS);
        return;
      }
      case 'llamada':
        this.busy = true;
        this.talk = new AbortController();
        this.account = m.account;
        void this.attend(this.talk.signal);
        return;
      case 'cuenta':
        this.account = m.account;
        return;
      case 'cobro':
        void this.paid(m.payment, this.talk.signal);
        return;
      case 'llamada_fin':
        this.busy = false;
        this.talk.abort();
        this.words.value = '';
        return;
    }
  }

  /** Lo pide el tótem al empezar la llamada, en lugar de abrir una de verdad. */
  answer(): CallView {
    const none = signal<MediaStream | null>(null);
    const call: CallView = {
      state: signal('conectando'), remote: none, remoteMedia: signal({ audio: true, video: true }), stats: signal(null), micOn: signal(false), camOn: signal(false),
      setLocal: async () => undefined, signal: () => undefined, setMic: () => undefined, setCam: () => undefined,
      close: () => {
        if (this.call === call) this.call = null;
      },
    };
    return (this.call = call);
  }

  /** Su cara, en el lugar del video. Sin tarjeta gráfica queda su retrato; la llamada sigue igual. */
  mount(el: HTMLElement): () => void {
    let gone = false;
    let mine: AvatarStage | null = null;
    const ro = new ResizeObserver(() => mine?.resize());
    void (async () => {
      const [{ HumanStage }, guest] = await Promise.all([import('../humano/stage.ts'), siteGuest(FACE)]);
      if (gone) return;
      const stage = (mine = new HumanStage(guest));
      stage.setHour(this.k.hour.peek());
      await stage.mount(el);
      if (gone) return stage.dispose();
      stage.setFraming('medium');
      stage.setMood('warm');
      ro.observe(el);
      this.stage = stage;
    })()
      .catch(async (e: unknown) => {
        console.warn('[asesor simulado] no se pudo dibujar; queda su retrato', e);
        const guest = await siteGuest(FACE);
        const still = new Image();
        still.alt = '';
        still.style.objectFit = 'cover';
        still.src = URL.createObjectURL(await guest.load(guest.pack.poster, AbortSignal.timeout(20_000)));
        if (!gone) el.replaceChildren(still);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!gone && this.call) this.call.state.value = 'conectada';
      });
    return () => {
      gone = true;
      ro.disconnect();
      if (this.stage === mine) this.stage = null;
      mine?.dispose();
    };
  }

  private async attend(over: AbortSignal): Promise<void> {
    await this.open(over);
    if (!this.account) {
      const said = this.say('buscando', over);
      this.link.send({ t: 'abrir_cuenta', code: DEMO_CUSTOMERS[0]!.code });
      await said;
    } else await this.say('con-cuenta', over);
    await sleep(350);
    if (over.aborted) return;
    if (this.due().length) await this.charge('cobro', over);
    else await this.bye('al-dia', over);
  }

  private due(): string[] {
    return (this.account?.invoices ?? []).filter((i) => i.status === 'pendiente').map((i) => i.id);
  }

  /** Mientras lo dice, enciende el lector. */
  private async charge(line: keyof typeof READER_AT, over: AbortSignal): Promise<void> {
    setTimeout(() => {
      if (!over.aborted && this.account) this.link.send({ t: 'cobrar', code: this.account.code, invoiceIds: this.due() });
    }, READER_AT[line]);
    await this.say(line, over);
  }

  private async paid(p: Payment, over: AbortSignal): Promise<void> {
    if (p.state === 'esperando_tarjeta' || p.state === 'procesando' || this.settled.has(p.id)) return;
    this.settled.add(p.id);
    // Lo que se decidió antes de contestar ya no es noticia.
    if (over.aborted || !this.busy || this.k.phase.peek() !== 'llamada') return;
    await sleep(700);
    if (p.state === 'aprobado') await this.bye('aprobado', over);
    else if (p.state === 'rechazado') await this.charge('rechazado', over);
    else await this.bye('despedida', over);
  }

  private async bye(line: Line, over: AbortSignal): Promise<void> {
    await this.say(line, over);
    await sleep(900);
    if (!over.aborted) this.link.send({ t: 'colgar' });
  }

  /** Espera a que se abran las hojas y se vean las caras. */
  private open(over: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const id = setInterval(() => {
        if (!over.aborted && (this.k.phase.peek() !== 'llamada' || this.k.shut.peek())) return;
        clearInterval(id);
        setTimeout(done, 700);
      }, 100);
    });
  }

  private say(line: Line, over: AbortSignal): Promise<void> {
    if (over.aborted) return Promise.resolve();
    const [text, mood] = LINES[line];
    this.words.value = text;
    const muted = this.k.muted.peek();
    return (async () => {
      const audio = muted ? null : await clip(`${FACE}/${line}.mp3`, getAudioContext()).catch(() => null);
      if (over.aborted) return;
      const input = { text, signal: over, onProgress: () => undefined };
      this.stage?.setMood(mood);
      if (this.stage) await this.stage.speak(audio ? { ...input, audio } : input);
      else if (audio) await playPlain(audio, getAudioContext(), input.onProgress, over);
      else await sleep(text.length * 62);
      if (!over.aborted) this.stage?.setMood('attentive');
    })();
  }
}
