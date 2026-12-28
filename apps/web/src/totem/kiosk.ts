import { batch, computed, effect, signal } from '@preact/signals';
import {
  localTime,
  type Availability, type FaceBox, type FromKiosk, type KioskInfo, type KioskPayment, type KioskTrouble, type OperatorInfo, type PaymentOutcome, type Say, type ToKiosk,
} from '@ventanilla/core';
import { audioSession, resumeAudio, unlockAudio } from '../avatar/audio.ts';
import type { AvatarStage } from '../avatar/types.ts';
import { API_URL, APP, IS_LOCAL, ON_PHONE } from '../lib/config.ts';
import type { KioskLink } from '../lib/link.ts';
import { openMedia, stopMedia, type MediaProblem } from '../lib/media.ts';
import { Call, type CallView } from '../lib/rtc.ts';
import { type BridgePinpad, createPinpad, deliverOutcomes, PinpadError, type SimulatedPinpad } from '../pinpad/driver.ts';
import type { SimulatedAdviser } from './asesor-simulado.ts';
import { Eyes } from './eyes.ts';
import { PhoneEar, type Hearing } from './oido-fono.ts';
import { browserEar, Mouth, serverEar, type Ear, type Heard } from './voice.ts';

export type Phase = 'reposo' | 'avatar' | 'llamada';

export interface KioskOptions {
  link: KioskLink;
  token: string | null;
  muted: boolean;
}

type Refusal = Extract<FromKiosk, { t: 'pago_cancelar' }>;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Espera a que se cumpla. Lee señales adentro para enterarse de los cambios. */
const when = (ok: () => unknown) =>
  new Promise<void>((done) => {
    const stop = effect(() => {
      if (!ok()) return;
      done();
      queueMicrotask(() => stop());
    });
  });

/** Une todo lo que pasa en el tótem. La pantalla solo lee señales y llama métodos. */
export class Kiosk {
  readonly info = signal<KioskInfo | null>(null);
  readonly company = signal({ name: '', assistantName: 'Lucía', timeZone: 'America/Tegucigalpa' });
  readonly availability = signal<Availability | null>(null);
  readonly phase = signal<Phase>('reposo');
  readonly say = signal<Say | null>(null);
  readonly heard = signal('');
  readonly speaking = signal(false);
  readonly listening = signal(false);
  readonly level = signal(0);
  /** null = no está en la fila. */
  readonly position = signal<number | null>(null);
  readonly call = signal<CallView | null>(null);
  readonly operator = signal<OperatorInfo | null>(null);
  readonly payment = signal<KioskPayment | null>(null);
  readonly paymentFor = signal('');
  readonly shut = signal(false);
  readonly plaque = signal('');
  readonly hour = signal(12);
  readonly media = signal<MediaStream | null>(null);
  readonly mediaProblem = signal<MediaProblem | null>(null);
  /** Si es una demostración. Con servidor lo dice él, al conectarse. */
  readonly simulated = signal(IS_LOCAL);
  readonly muted = signal(false);
  /** En un teléfono no hay consola al lado: contesta un asesor simulado. */
  readonly adviser = signal<SimulatedAdviser | null>(null);
  /** Si se le puede hablar en este momento. Si no, no se le pide. */
  readonly hearing = signal<Hearing>('sin');
  /** Hay una cara enfrente. */
  readonly sees = signal(false);
  /** El navegador está preguntando si deja usar la cámara y el micrófono. */
  readonly asking = signal(false);
  /** Ya se encendió y Lucía está por saludar. */
  readonly greeting = signal(false);
  readonly stage = signal<AvatarStage | null>(null);
  readonly mouth: Mouth;
  /** Lo escoge el hub al dar la bienvenida: simulado o el puente de la terminal del banco. */
  readonly pinpad = signal<SimulatedPinpad | BridgePinpad | null>(null);
  readonly paying = computed(() => {
    const s = this.payment.value?.state;
    return s === 'esperando_tarjeta' || s === 'procesando';
  });

  private ear: Ear | null = null;
  private eyes: Eyes | null = null;
  private lastActivity = 0;
  private lastFace = 0;
  private quietTimer = 0;
  private nudges = 0;
  private charging: string | null = null;
  /** Cuándo empezó esta página, con el reloj del hub. */
  private born = 0;
  /** Ya hubo tarjeta en este cobro; se repite si el hub no se enteró. */
  private carded: string | null = null;
  /** Respuesta que el hub todavía no confirma. */
  private answered: { id: string; outcome: PaymentOutcome } | null = null;
  /** El cliente dijo que no, o el lector no encendió, y el hub quizá no se enteró: se le repite al volver la conexión. */
  private refused: Refusal | null = null;
  private clearPay = 0;
  private again = 0;
  private lightsOut = 0;
  private turn = 0;
  /** Ya se tocó «Encender»: antes no hay cámara que reclamar. */
  private readonly awake = signal(false);
  /** Cuenta las veces que se abrió la cámara: la última manda. */
  private sensing = 0;
  private reopening = 0;
  private noSignal = 0;
  /** La llamada a la que se le está contando el silencio. */
  private watched: CallView | null = null;
  /** Ya se le dijo al hub que aquí no hay nadie. */
  private gone = false;

  constructor(private readonly o: KioskOptions) {
    this.muted.value = o.muted;
    this.mouth = new Mouth(() => this.stage.value, o.token);
    this.mouth.muted = o.muted;
    o.link.on((m) => void this.receive(m));
    this.tickClock();
    setInterval(() => this.tickClock(), 20_000);
    setInterval(() => this.checkGone(), 4000);
    // Tocar la pantalla es estar ahí, aunque la cámara no alcance a ver a la persona
    // (en silla de ruedas, agachada) y aunque escriba su número despacio.
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => this.busy(), { passive: true });
    // Una llamada o cambiar de aplicación le quitan el sonido a la página: con el siguiente toque vuelve.
    const sound = () => {
      if (this.awake.peek() && document.visibilityState === 'visible') void resumeAudio();
    };
    addEventListener('click', sound, { passive: true });
    document.addEventListener('visibilitychange', sound);
    effect(() => {
      this.stage.value?.setHour(this.hour.value);
    });
    effect(() => {
      // El avatar no gasta GPU mientras hay una persona en pantalla.
      this.stage.value?.setActive(this.phase.value !== 'llamada' || this.shut.value);
    });
    effect(() => this.watchCall());
    effect(() => this.reportTrouble());
  }

  get status() {
    return this.o.link.status;
  }
  /** `null` en la demostración: no hay servidor. */
  get token(): string | null {
    return this.o.token;
  }
  now(): number {
    return this.o.link.now();
  }

  private usePinpad(simulated: boolean): void {
    // Un teléfono no tiene lector del banco: con cobros de verdad, el hub no le manda ninguno.
    if (APP && !simulated) return;
    const now = this.pinpad.value;
    if (now?.kind === (simulated ? 'simulado' : 'puente')) return;
    now?.dispose();
    const next = createPinpad(simulated);
    this.pinpad.value = next;
    if (next.kind === 'puente') deliverOutcomes(next, this.o.link);
  }

  private tickClock(): void {
    this.hour.value = localTime(this.now(), this.company.value.timeZone).hour;
  }

  /** Debe llamarse desde un toque: el navegador exige un gesto para sonar y pedir cámara. */
  async powerOn(): Promise<void> {
    audioSession(ON_PHONE ? 'playback' : 'play-and-record');
    unlockAudio();
    void this.keepAwake();
    if (ON_PHONE) {
      this.greeting.value = true;
      await this.phoneSenses();
      this.awake.value = true;
      this.watch(this.media.value);
      return this.greet();
    }
    navigator.mediaDevices?.addEventListener('devicechange', () => {
      if (this.mediaProblem.peek()) this.reopen(1000, true); // Alguien volvió a conectar el cable.
    });
    await this.openSenses();
    this.awake.value = true;
  }

  /** En un teléfono: los dos permisos de una vez, y el micrófono se vuelve a soltar hasta que haga falta. */
  private async phoneSenses(): Promise<void> {
    this.asking.value = true;
    audioSession('play-and-record');
    const { stream } = await openMedia({ small: true });
    this.asking.value = false;
    const mics = stream?.getAudioTracks() ?? [];
    for (const t of mics) {
      t.stop();
      stream!.removeTrack(t);
    }
    audioSession('playback');
    // Mientras se contestaba el permiso, el teléfono pudo haber dormido el sonido.
    await resumeAudio();
    this.media.value = stream?.getVideoTracks().length ? stream : null;
    if (mics.length) {
      const heard = { ...this.senses, onHearing: (s: Hearing) => (this.hearing.value = s) };
      this.ear = API_URL ? new PhoneEar(heard, this.o.token) : browserEar(heard);
      this.hearing.value = !this.ear.supported ? 'sin' : API_URL ? 'abre' : 'oye';
    }
    addEventListener('pagehide', () => this.leave());
  }

  /** Se cierra la app: que al asesor no le quede una imagen congelada ni a la fila alguien que ya se fue. */
  leave(): void {
    if (APP) this.o.link.send({ t: 'salir' });
    this.ear?.dispose();
    stopMedia(this.media.value);
  }

  /**
   * Con una persona del otro lado, el teléfono manda su cámara y su micrófono. Al terminar vuelve a lo
   * de siempre: verle en chiquito, y el micrófono cerrado para que Lucía se oiga con todo el volumen.
   */
  private async phoneCall(on: boolean): Promise<void> {
    const mine = ++this.sensing;
    this.eyes?.stop();
    this.eyes = null;
    this.sees.value = false;
    // Un iPhone no presta la cámara dos veces: primero se suelta.
    stopMedia(this.media.value);
    this.media.value = null;
    audioSession(on ? 'play-and-record' : 'playback');
    const { stream, problem } = await openMedia(on ? {} : { small: true, deaf: true });
    if (mine !== this.sensing) return stopMedia(stream);
    this.media.value = stream;
    this.mediaProblem.value = problem;
    if (!on) return this.watch(stream);
    await this.call.value?.setLocal(stream);
    // Entró una llamada normal o se cambió de aplicación y el teléfono se quedó con la cámara: al volver, otra.
    for (const t of stream?.getTracks() ?? []) {
      t.addEventListener('ended', () => {
        const back = () => {
          if (mine !== this.sensing || !this.callId) return;
          if (document.hidden) document.addEventListener('visibilitychange', back, { once: true });
          else void this.phoneCall(true);
        };
        setTimeout(back, 600);
      });
    }
  }

  /** Lo que se hace con lo que se oye, venga del oído que venga. */
  private readonly senses: Heard = {
    onText: (text) => this.hear(text),
    onStart: () => {
      // Un ruido fuerte no es alguien enfrente: eso lo dice la cámara, o lo que se entienda.
      this.heard.value = '';
      // Pero a quien está hablando no se le pregunta si sigue ahí.
      if (this.listening.value) this.waitQuiet();
    },
    onLevel: (l) => {
      this.level.value = l;
      this.stage.value?.setListeningLevel(l);
    },
  };

  /** Empieza a notar si hay alguien enfrente. */
  private watch(stream: MediaStream | null, lost: () => void = () => undefined): void {
    if (!stream?.getVideoTracks().length) return;
    const eyes = new Eyes({
      presence: (p) => {
        this.touch(p);
        // Un teléfono se baja y se deja en la mesa a media visita: que no se le vea no es que se fue.
        // Y el primer saludo es de `greet`, que espera a que Lucía ya tenga cara y voz.
        if (!ON_PHONE || (p && !this.greeting.value)) this.tellPresence(p);
      },
      face: (f) => this.follow(f),
    });
    this.eyes = eyes;
    eyes.start(stream).catch((e: unknown) => {
      console.warn('[presencia] sin detector; se atiende al tocar', e);
      lost();
    });
  }

  /** En un teléfono el toque de «Empezar» ya es la visita. Si le alcanza a ver, saluda viéndole; si no, saluda igual. */
  private async greet(): Promise<void> {
    this.greeting.value = true;
    const ready = () => this.info.value && this.stage.value && (!this.adviser.value || this.availability.value?.free) && (!this.media.value || this.sees.value);
    await Promise.race([when(ready), when(() => !!this.info.value).then(() => sleep(3500))]);
    if (this.phase.value === 'reposo') {
      // Tocó «Hable con una persona»: no tiene que pedirlo otra vez.
      if (new URLSearchParams(location.search).has('persona')) this.choose('persona');
      else this.start();
    }
    this.greeting.value = false;
  }

  /** Abre cámara y micrófono. Se repite sola si alguien desconecta y vuelve a conectar un cable. */
  private async openSenses(): Promise<void> {
    const mine = ++this.sensing;
    clearTimeout(this.reopening);
    this.eyes?.stop();
    this.eyes = null;
    this.ear?.dispose();
    this.ear = null;
    stopMedia(this.media.value);
    const { stream, problem } = await openMedia();
    if (mine !== this.sensing) return stopMedia(stream);
    this.media.value = stream;
    this.mediaProblem.value = problem;
    for (const t of stream?.getTracks() ?? []) t.addEventListener('ended', () => mine === this.sensing && this.reopen(600));
    if (this.call.value) void this.call.value.setLocal(stream);
    // Un permiso negado no se vuelve a pedir solo: le saldría el aviso a un cliente.
    if (problem === 'sin_equipo' || problem === 'ocupado') this.reopen(stream ? 60_000 : 15_000);

    if (IS_LOCAL) this.ear = browserEar(this.senses);
    else if (stream?.getAudioTracks().length && this.o.token) {
      const ear = await serverEar(stream, this.o.token, this.senses).catch(() => null);
      if (mine !== this.sensing) return ear?.dispose();
      this.ear = ear;
      if (!ear) this.reopen(60_000); // Sin red no se pudo cargar: se prueba otra vez.
    }
    this.hearing.value = stream?.getAudioTracks().length && this.ear?.supported ? 'oye' : 'sin';
    if (!stream?.getAudioTracks().length) audioSession('playback');
    this.watch(stream, () => mine === this.sensing && this.reopen(60_000));
    if (this.listening.value) this.ear?.open();
  }

  private reopen(ms: number, now = false): void {
    clearTimeout(this.reopening);
    this.reopening = window.setTimeout(() => {
      // Si algo todavía sirve, no se interrumpe a quien está hablando.
      const alive = this.media.value?.getTracks().every((t) => t.readyState === 'live');
      if (!now && alive && this.phase.value !== 'reposo') this.reopen(15_000);
      else void this.openSenses();
    }, ms);
  }

  /** Lo que no funciona se le avisa al call center: en la tienda no hay quien lo note. */
  private reportTrouble(): (() => void) | void {
    const reader = this.pinpad.value;
    const kinds = new Set(this.media.value?.getTracks().map((t) => t.kind));
    if (ON_PHONE || !this.awake.value || this.status.value !== 'conectado' || !reader) return;
    const trouble: KioskTrouble[] = [];
    if (!kinds.has('video')) trouble.push('camara');
    if (!kinds.has('audio')) trouble.push('microfono');
    if (reader.status.value === 'desconectado') trouble.push('lector');
    // El lector tarda un instante en conectar al encender.
    const t = setTimeout(() => this.o.link.send({ t: 'equipo', trouble }), 3000);
    return () => clearTimeout(t);
  }

  /** Aquí hay red y aun así no llega nada del asesor: que el cliente no se quede hablando solo. */
  private watchCall(): void {
    const quiet = this.call.value && this.call.value.state.value !== 'conectada' && this.status.value === 'conectado';
    // Cada llamada tiene su propio plazo: la nueva no paga el silencio de la anterior.
    if (!quiet || this.watched !== this.call.value) {
      clearTimeout(this.noSignal);
      this.noSignal = 0;
    }
    this.watched = this.call.value;
    if (quiet) this.noSignal ||= window.setTimeout(() => {
      this.noSignal = 0;
      if (this.callId) this.o.link.send({ t: 'sin_senal', callId: this.callId });
    }, 20_000);
  }

  private async keepAwake(): Promise<void> {
    const ask = () => navigator.wakeLock?.request('screen').catch(() => undefined);
    await ask();
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void ask());
  }

  private follow(f: FaceBox | null): void {
    const now = performance.now();
    this.sees.value = !!f;
    if (f) {
      this.lastFace = now;
      // La cámara mira hacia afuera: su izquierda es la derecha de quien está enfrente.
      this.stage.value?.lookAt({ x: 1 - 2 * f.cx, y: 1 - 2 * f.cy, distance: Math.min(3, 0.16 / Math.max(0.03, f.w)) });
    } else if (now - this.lastFace > 1500) this.stage.value?.lookAt(null);
  }

  private touch(active = true): void {
    if (active) this.lastActivity = performance.now();
  }

  private tellPresence(present: boolean): void {
    this.gone = !present;
    this.o.link.send({ t: 'presencia', present });
  }

  private busy(): void {
    this.touch();
    if (this.gone && this.phase.value === 'avatar') this.tellPresence(true);
    if (this.listening.value) this.waitQuiet();
  }

  /** Si no hay cara ni actividad, avisa que ya se fue (también sin cámara). */
  private checkGone(): void {
    const cut = this.phase.value === 'llamada' && this.status.value !== 'conectado' && this.call.value?.state.value !== 'conectada';
    // En la fila, el teléfono se deja en la mesa mientras contestan.
    if (ON_PHONE && this.position.value !== null) return;
    if ((this.phase.value !== 'avatar' && !cut) || this.eyes?.present || this.speaking.value || this.paying.value) return;
    const limit = ON_PHONE ? 180_000 : this.eyes?.ok ? 20_000 : 60_000;
    if (performance.now() - this.lastActivity <= limit) return;
    // Sin conexión nadie va a mandar a limpiar la pantalla, y ahí puede haber una cuenta.
    if (this.status.value === 'conectado') this.tellPresence(false);
    else this.reset();
  }

  /* ───────── lo que hace el cliente ───────── */

  start(): void {
    this.touch();
    this.o.link.send({ t: 'hola' });
  }
  choose(id: string, value?: string): void {
    this.touch();
    this.nudges = 0;
    this.hush();
    this.heard.value = '';
    this.o.link.send(value === undefined ? { t: 'toca', id } : { t: 'toca', id, value });
  }
  private hear(text: string): void {
    this.touch();
    this.nudges = 0;
    this.heard.value = text;
    this.closeEar();
    this.o.link.send({ t: 'dice', text: text.slice(0, 500) });
    // Si el hub decide no contestar (no era para él), se vuelve a escuchar.
    const mine = this.turn;
    setTimeout(() => {
      if (mine === this.turn && !this.speaking.value && this.phase.value === 'avatar') this.openEar();
    }, 1600);
  }
  /** El micrófono se cerró porque nadie hablaba, o no quiso abrir: se intenta otra vez con un toque. */
  talk(): void {
    this.touch();
    if (this.listening.value) this.ear?.open();
  }
  stopWaiting(): void {
    this.touch();
    this.o.link.send({ t: 'cancelar_espera' });
  }
  hangUp(): void {
    if (this.status.value === 'conectado') this.o.link.send({ t: 'colgar' });
    else if (!this.paying.value) this.reset(); // Nadie va a contestar: se cierra aquí.
  }
  cancelPayment(): void {
    const p = this.payment.value;
    if (p?.state !== 'esperando_tarjeta') return;
    const reader = this.pinpad.value;
    const unsent = reader?.kind === 'puente' && reader.unsent(p.id);
    const no: Refusal = { t: 'pago_cancelar', paymentId: p.id };
    // Si la orden ni salió, lo avisa `readerFailed` con el motivo: sin él, el hub lo dejaría en duda.
    if (!unsent) this.o.link.send(no);
    if (!unsent && this.status.value === 'conectado') return;
    this.refused = no;
    reader?.cancel();
  }
  rate(stars: number): void {
    this.o.link.send({ t: 'calificar', stars });
  }
  setMuted(on: boolean): void {
    this.muted.value = on;
    this.mouth.muted = on;
    if (on) this.mouth.stop();
  }

  /* ───────── lo que manda el hub ───────── */

  private async receive(m: ToKiosk): Promise<void> {
    switch (m.t) {
      case 'bienvenida':
        batch(() => {
          this.info.value = m.kiosk;
          this.company.value = m.company;
          this.availability.value = m.availability;
          this.simulated.value = m.simulated;
        });
        this.born ||= m.now;
        this.usePinpad(m.simulated);
        this.tickClock();
        if (this.eyes?.present) this.o.link.send({ t: 'presencia', present: true });
        // La tarjeta entró, o el cobro no se hizo, mientras no había conexión: el hub quizá ya lo dio por vencido.
        if (this.carded) this.o.link.send({ t: 'pago_avance', paymentId: this.carded });
        if (this.refused) this.o.link.send(this.refused);
        return;
      case 'disponibilidad':
        this.availability.value = m.availability;
        return;
      case 'espera':
        this.position.value = m.position;
        return;
      case 'avatar':
        return this.onSay(m.say, m.waiting);
      case 'llamada':
        return this.onCall(m);
      case 'llamada_fin':
        return this.onCallEnd(m.reason === 'se_corto' ? 'Se cortó la llamada' : 'Llamada terminada');
      case 'rtc':
        if (this.call.value && this.callId === m.callId) this.call.value.signal(m.signal);
        return;
      case 'cobro':
        return this.onPayment(m.payment, m.description);
      case 'aclarar': {
        const reader = this.pinpad.value;
        if (reader?.kind === 'puente') reader.clarify(m.payments);
        return;
      }
      case 'sesion_fin':
        return this.reset();
      case 'error':
        console.warn('[hub]', m.code, m.message);
        // El hub falló justo al recibir algo: si era la respuesta del banco, se le vuelve a dar.
        if (m.code === 'fallo_interno') {
          clearTimeout(this.again);
          this.again = window.setTimeout(() => this.answer(), 2500);
        }
        return;
    }
  }

  private callId = '';
  private ending: Promise<void> = Promise.resolve();

  private async onSay(say: Say, waiting: boolean): Promise<void> {
    const mine = ++this.turn;
    this.closeEar();
    batch(() => {
      if (!waiting) this.position.value = null;
      if (this.phase.value === 'reposo') this.touch();
      if (this.phase.value !== 'llamada') this.phase.value = 'avatar';
      this.say.value = say;
      this.speaking.value = true;
    });
    // Después de una llamada, primero se abren los postigos y luego habla.
    await this.ending;
    if (mine !== this.turn || this.phase.value === 'llamada') return;
    const st = this.stage.value;
    st?.setListening(false);
    st?.setMood(say.mood);
    if (say.gesture) st?.gesture(say.gesture);
    const finished = await this.mouth.say(say.speech, say.personal);
    if (mine !== this.turn) return;
    this.speaking.value = false;
    // El plazo para contestar empieza cuando Lucía termina de hablar.
    if (!waiting) this.touch();
    if (finished && this.phase.value === 'avatar') {
      this.heard.value = '';
      this.openEar();
    }
  }

  private hush(): void {
    this.turn++;
    this.mouth.stop();
    this.speaking.value = false;
    this.closeEar();
  }

  private openEar(): void {
    if (this.payment.value?.state === 'procesando') return;
    this.listening.value = true;
    this.ear?.open();
    this.stage.value?.setListening(true);
    this.waitQuiet();
  }
  private waitQuiet(): void {
    clearTimeout(this.quietTimer);
    this.quietTimer = window.setTimeout(() => {
      if (this.listening.value && !this.paying.value && this.nudges < 1 && this.say.value?.choices.length) {
        this.nudges++;
        this.o.link.send({ t: 'silencio' });
      }
    }, 16_000);
  }
  private closeEar(): void {
    clearTimeout(this.quietTimer);
    this.listening.value = false;
    this.level.value = 0;
    this.ear?.close();
    this.stage.value?.setListening(false);
  }

  private async onCall(m: Extract<ToKiosk, { t: 'llamada' }>): Promise<void> {
    this.hush();
    const resumed = this.phase.value === 'llamada';
    // Si había apagado su micrófono, sigue apagado: no se entera de que la llamada es otra.
    const mute = resumed && this.call.value?.micOn.peek() === false;
    this.call.value?.close();
    const call: CallView = this.adviser.value?.answer() ?? new Call({ callId: m.callId, role: 'totem', ice: m.ice, send: (callId, signal) => this.o.link.send({ t: 'rtc', callId, signal }) });
    this.callId = m.callId;
    this.plaque.value = resumed ? 'Recuperando la llamada…' : `Lo comunico con ${m.operator.name}`;
    batch(() => {
      this.shut.value = true;
      this.position.value = null;
      this.operator.value = m.operator;
      this.call.value = call;
    });
    if (this.paying.value && !APP) call.setCam(false);
    if (mute) call.setMic(false);
    const real = APP && !this.adviser.value;
    await Promise.all([real ? this.phoneCall(true) : call.setLocal(this.media.value), sleep(1500)]);
    if (this.callId !== m.callId) return;
    this.phase.value = 'llamada';
    // Los postigos se abren cuando ya hay alguien del otro lado, no antes.
    await Promise.race([
      new Promise<void>((done) => {
        const stop = call.state.subscribe((s) => {
          if (s === 'conectada') {
            done();
            queueMicrotask(() => stop());
          }
        });
      }).then(() => sleep(500)),
      sleep(12_000),
    ]);
    if (this.callId === m.callId) this.shut.value = false;
  }

  private onCallEnd(text: string): void {
    if (this.phase.value !== 'llamada' && !this.call.value) return;
    this.callId = '';
    this.plaque.value = text;
    this.shut.value = true;
    const ended = this.call.value;
    this.ending = (async () => {
      await sleep(900);
      ended?.close();
      if (this.call.value !== ended) return; // Ya contestó otro asesor.
      if (APP && !this.adviser.value) void this.phoneCall(false);
      batch(() => {
        this.call.value = null;
        this.operator.value = null;
        if (this.phase.value === 'llamada') this.phase.value = 'avatar';
      });
      this.touch();
      await sleep(350);
      if (!this.callId) this.shut.value = false;
      await sleep(500);
    })();
  }

  private onPayment(p: KioskPayment, what: string): void {
    this.touch();
    clearTimeout(this.clearPay);
    clearTimeout(this.lightsOut);
    this.payment.value = p;
    this.paymentFor.value = what;
    if (p.state === 'procesando') this.closeEar();
    // Mientras usa la tarjeta, el asesor no ve la cámara: ni el número ni el PIN. En su teléfono no hay ninguna que ver.
    if (!APP) this.call.value?.setCam(!this.paying.value);

    if (this.paying.value) {
      this.charge(p);
      // Si se cae la conexión, el lector se apaga solo a la hora que dijo el hub.
      if (p.state === 'esperando_tarjeta') this.lightsOut = window.setTimeout(() => this.pinpad.value?.cancel(), p.expiresAt - this.now());
    } else {
      if (p.state === 'cancelado' || p.state === 'vencido') this.pinpad.value?.cancel();
      if (this.answered?.id === p.id) this.answered = null;
      // El recibo se queda hasta que la persona lo cierre o se vaya.
      if (p.state === 'aprobado') return;
      this.clearPay = window.setTimeout(
        () => {
          if (this.payment.value?.id === p.id) this.payment.value = null;
        },
        p.uncertain ? 25_000 : 6000,
      );
    }
  }

  /**
   * El hub repite el cobro vivo cada vez que esta pantalla se conecta o se recarga.
   * Aquí se retoma donde iba: nunca se cobra dos veces ni se pierde una respuesta.
   */
  private charge(p: KioskPayment): void {
    if (this.answered?.id === p.id) return this.answer();
    // Mientras no había conexión se dijo en pantalla que no se cobró: el lector no se vuelve a encender.
    if (this.refused?.paymentId === p.id && p.state === 'esperando_tarjeta') return this.o.link.send(this.refused);
    if (this.charging === p.id) {
      if (this.carded === p.id && p.state === 'esperando_tarjeta') this.o.link.send({ t: 'pago_avance', paymentId: p.id });
      return;
    }
    this.charging = p.id;
    // Sin conexión nadie va a contestar: la pantalla no puede seguir pidiendo la tarjeta.
    const alone = (change: Partial<KioskPayment>) => {
      const now = this.payment.value;
      if (this.status.value !== 'conectado' && now?.id === p.id) this.payment.value = { ...now, ...change };
    };
    const onCard = () => {
      this.carded = p.id;
      alone({ state: 'procesando' });
      this.o.link.send({ t: 'pago_avance', paymentId: p.id });
    };
    void this.pinpad.value
      ?.charge(p, { onCard }, p.createdAt < this.born)
      .then((outcome) => {
        this.answered = { id: p.id, outcome };
        if (this.carded === p.id) this.carded = null;
        this.answer();
        alone(outcome.approved ? { state: 'vencido', uncertain: true } : { state: 'cancelado' });
      })
      .catch((e: unknown) => {
        this.readerFailed(p, e);
        alone(e instanceof PinpadError && e.safe ? { state: 'cancelado' } : { state: 'vencido', uncertain: true });
      });
  }
  private answer(): void {
    const a = this.answered;
    if (a) this.o.link.send({ t: 'pago_resultado', paymentId: a.id, outcome: a.outcome });
  }
  private readerFailed(p: KioskPayment, e: unknown): void {
    console.warn('[pinpad]', e);
    if (this.charging === p.id) this.charging = null;
    // Si no es seguro que no se cobró, no se cancela: el hub lo deja por revisar.
    if (!(e instanceof PinpadError) || !e.safe || e.code === 'cerrado') return;
    const no: Refusal = e.code === 'cancelado' ? { t: 'pago_cancelar', paymentId: p.id } : { t: 'pago_cancelar', paymentId: p.id, reason: 'lector' };
    this.refused = no; // Si este aviso se pierde, al volver se repite con su motivo.
    this.o.link.send(no);
  }

  dismissReceipt(): void {
    clearTimeout(this.clearPay);
    this.payment.value = null;
  }

  private reset(): void {
    this.hush();
    this.pinpad.value?.cancel();
    clearTimeout(this.clearPay);
    this.call.value?.close();
    this.callId = '';
    this.nudges = 0;
    batch(() => {
      this.phase.value = 'reposo';
      this.say.value = null;
      this.heard.value = '';
      this.position.value = null;
      this.call.value = null;
      this.operator.value = null;
      this.payment.value = null;
      this.shut.value = false;
    });
    this.stage.value?.setMood('warm');
  }
}
