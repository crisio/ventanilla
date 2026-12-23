import { batch, computed, effect, signal } from '@preact/signals';
import {
  sameBill,
  type Availability, type CustomerAccount, type CustomerHit, type FromOperator, type KioskStatus, type OperatorInfo, type Payment, type SessionBrief, type ToOperator,
} from '@ventanilla/core';
import type { OperatorLink } from '../lib/link.ts';
import { openMedia, stopMedia, type LocalMedia } from '../lib/media.ts';
import { Call } from '../lib/rtc.ts';
import { keep, recall } from '../lib/store.ts';
import { closeNotice, notify, setBadge } from './alerts.ts';
import { startRing, stopRing } from './audio.ts';
import { clock, doubtNotice, goalWords, settleFromAccount, type Outcome, thePlace } from './words.ts';

/** El escritorio del asesor: lo que se sabe del hub, la llamada y la cámara. Las pantallas solo lo leen. */

export interface LiveCall {
  call: Call;
  brief: SessionBrief;
  /** Cuándo empezó a hablar con esta persona; sobrevive a los reintentos. */
  since: number;
  resumed: boolean;
}

export interface WrapUp extends Outcome {
  sessionId: string;
  reason: 'colgo_asesor' | 'colgo_cliente' | 'se_corto';
}

export interface Notice { id: number; text: string; tone: 'aviso' | 'error' }

const live = (p: Payment | null): boolean => p?.state === 'esperando_tarjeta' || p?.state === 'procesando';
const KEY_DEVICES = 'ventanilla.asesor.equipo';

interface Devices { cameraId?: string; micId?: string }
function savedDevices(): Devices {
  try {
    return (JSON.parse(recall('localStorage', KEY_DEVICES) ?? '{}') ?? {}) as Devices;
  } catch {
    return {};
  }
}

export class Desk {
  /* hub */
  readonly availability = signal<Availability | null>(null);
  readonly kiosks = signal<KioskStatus[] | null>(null);
  readonly queue = signal<SessionBrief[]>([]);
  readonly simulated = signal(false);
  /** Lo que el asesor quiere; el hub lo olvida si se cae la conexión y hay que repetírselo. */
  readonly wantAvailable = signal(false);
  /** Ya pasó por el espejo. */
  readonly ready = signal(false);

  /* llamada */
  readonly live = signal<LiveCall | null>(null);
  readonly answering = signal<string | null>(null);
  readonly wrap = signal<WrapUp | null>(null);

  /* cuenta y cobro */
  readonly account = signal<CustomerAccount | null>(null);
  readonly opening = signal<string | null>(null);
  readonly notFound = signal<string | null>(null);
  readonly hits = signal<{ query: string; hits: CustomerHit[] } | null>(null);
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly charging = signal(false);
  readonly payment = signal<Payment | null>(null);
  /** Se cortó la conexión a medio cobro y todavía no sabemos cómo terminó. */
  readonly unsure = signal(false);
  readonly paying = computed(() => live(this.payment.value));
  readonly reactivated = computed(() => {
    const p = this.payment.value;
    const a = this.account.value;
    return p?.state === 'aprobado' && a?.code === p.customerCode && a.status === 'activo' && this.wasCut.value === p.id;
  });

  /* cámara */
  readonly media = signal<LocalMedia>({ stream: null, problem: null });
  readonly mediaBusy = signal(false);
  readonly cameras = signal<MediaDeviceInfo[]>([]);
  readonly mics = signal<MediaDeviceInfo[]>([]);
  readonly hasMic = computed(() => !!this.media.value.stream?.getAudioTracks().length);
  readonly hasCam = computed(() => !!this.media.value.stream?.getVideoTracks().length);

  readonly notice = signal<Notice | null>(null);
  readonly status;

  private devices = savedDevices();
  private mediaJob = 0;
  private noticeSeq = 0;
  /** Tras reconectar, si no llega 'llamada' antes de la lista de tótems, la llamada ya no existe. */
  private awaitingResume = false;
  /** Colgó sin conexión: se lo decimos al hub cuando vuelva. */
  private hungUp: string | null = null;
  /** Id del último cobro cuyo aviso cerró el asesor. */
  private closed: string | null = null;
  /** Id del cobro que empezó con el servicio suspendido. */
  private readonly wasCut = signal<string | null>(null);
  private done: { payments: Payment[]; doubts: Payment[]; reactivated: boolean } = { payments: [], doubts: [], reactivated: false };
  private timers = new Set<number>();
  private readonly stops: (() => void)[] = [];

  constructor(readonly operator: OperatorInfo, readonly company: string, private readonly link: OperatorLink) {
    this.status = link.status;
    this.stops.push(link.on((m) => batch(() => this.receive(m))));

    // Quien mira la pantalla no siempre la está viendo: timbre, título y aviso del sistema.
    this.stops.push(effect(() => {
      const n = this.queue.value.length;
      const calling = n > 0 && this.wantAvailable.value && !this.live.value && !this.answering.value && this.status.value === 'conectado';
      if (calling) startRing();
      else stopRing();
    }));
    let known = new Set<string>();
    this.stops.push(effect(() => {
      const q = this.queue.value;
      const fresh = q.find((b) => !known.has(b.sessionId));
      known = new Set(q.map((b) => b.sessionId));
      if (fresh && this.wantAvailable.value && !this.live.value) notify(`Alguien espera en ${thePlace(fresh.kiosk.place)}`, goalWords(fresh.goal));
      if (q.length === 0 || this.live.value) closeNotice();
    }));
    const title = () => {
      const q = this.queue.value;
      const c = this.live.value;
      const first = q[0];
      setBadge(c ? 0 : q.length, c ? `En llamada · ${c.brief.kiosk.place}` : first ? `(${q.length}) ${first.kiosk.place} espera ${clock(this.now() - (first.waitingSince ?? this.now()))}` : null);
    };
    this.stops.push(effect(title));
    const t = window.setInterval(title, 1000);
    this.stops.push(() => clearInterval(t));

    const onDevices = () => void this.listDevices();
    navigator.mediaDevices?.addEventListener('devicechange', onDevices);
    this.stops.push(() => navigator.mediaDevices?.removeEventListener('devicechange', onDevices));
    // En la demo local otra pestaña puede quitarnos el puesto; esta conexión no debe volver a pedirlo.
    this.stops.push(effect(() => {
      const s = link.status.value;
      if (s === 'reemplazado' || s === 'no_autorizado' || s === 'en_llamada') {
        this.live.peek()?.call.close();
        this.live.value = null;
        this.closeCamera();
        if (s !== 'en_llamada') return this.unlink();
        // Si después entra, vuelve a pasar por el espejo.
        this.ready.value = false;
        this.wantAvailable.value = false;
      }
    }));
  }

  now(): number {
    return this.link.now();
  }

  /** La cuenta está en llamada en otro equipo: `take` la sigue aquí; si no, solo mira si ya terminó. `false`: sigue en llamada. */
  comeIn(take: boolean): Promise<boolean> {
    return this.link.again(take);
  }

  dispose(): void {
    this.live.peek()?.call.close();
    for (const s of this.stops) s();
    for (const t of this.timers) clearTimeout(t);
    this.mediaJob++;
    stopMedia(this.media.peek().stream);
    stopRing();
    closeNotice();
    setBadge(0, null);
    this.unlink();
  }

  private linked = true;
  private unlink(): void {
    if (this.linked) this.link.close();
    this.linked = false;
  }
  private send(m: FromOperator): void {
    if (this.linked) this.link.send(m);
  }

  /* ───────── lo que dice el hub ───────── */

  private receive(m: ToOperator): void {
    switch (m.t) {
      case 'bienvenida':
        this.availability.value = m.availability;
        this.simulated.value = m.simulated;
        this.awaitingResume = !!this.live.peek();
        if (m.available !== this.wantAvailable.peek()) this.send({ t: 'disponible', on: this.wantAvailable.peek() });
        return;
      case 'disponibilidad':
        this.availability.value = m.availability;
        return;
      case 'totems':
        this.kiosks.value = m.kiosks;
        if (this.awaitingResume) {
          this.awaitingResume = false;
          this.finish('se_corto');
        }
        return;
      case 'fila':
        this.queue.value = m.queue;
        return;
      case 'llamada':
        this.awaitingResume = false;
        this.startCall(m);
        return;
      case 'llamada_fin':
        this.finish(m.reason);
        return;
      case 'rtc': {
        const c = this.live.peek();
        if (c && this.callId === m.callId) c.call.signal(m.signal);
        return;
      }
      case 'resultados':
        this.hits.value = { query: m.query, hits: m.hits };
        return;
      case 'cuenta':
        this.opening.value = null;
        this.notFound.value = m.account ? null : m.code;
        if (m.account) this.setAccount(m.account);
        return;
      case 'cobro':
        // De otra atención no le toca: el hub le avisa también a quien ya colgó.
        if (this.live.peek()?.brief.sessionId === m.payment.sessionId) this.setPayment(m.payment);
        else this.settleWrap(m.payment);
        return;
      case 'error':
        this.answering.value = null;
        this.charging.value = false;
        this.opening.value = null;
        this.say(m.message, 'error');
        return;
    }
  }

  private callId = '';

  private startCall(m: Extract<ToOperator, { t: 'llamada' }>): void {
    const prev = this.live.peek();
    const same = prev?.brief.sessionId === m.brief.sessionId;
    if (this.hungUp === m.brief.sessionId) {
      this.hungUp = null;
      this.send({ t: 'colgar' });
      return;
    }
    prev?.call.close();
    this.callId = m.callId;
    // Se crea ya: la oferta del tótem puede venir pegada a este mensaje.
    const call = new Call({ callId: m.callId, role: 'asesor', ice: m.ice, send: (callId, signal) => this.send({ t: 'rtc', callId, signal }) });
    if (same && prev) {
      call.setMic(prev.call.micOn.peek());
      call.setCam(prev.call.camOn.peek());
    } else {
      this.payment.value = null;
      this.unsure.value = false;
      this.account.value = null;
      this.hits.value = null;
      this.notFound.value = null;
      this.done = { payments: [], doubts: [], reactivated: false };
    }
    this.answering.value = null;
    this.wrap.value = null;
    this.live.value = { call, brief: m.brief, since: same && prev ? prev.since : this.now(), resumed: same || this.kiosks.peek() === null };
    if (m.account) this.setAccount(m.account);

    const p = this.payment.peek();
    if (same && p && live(p)) {
      // El hub solo repite un cobro si sigue encendido. Si calla, terminó mientras no había conexión.
      this.unsure.value = true;
      this.later(1500, () => this.settleUnsure(p.id));
    }

    const stream = this.media.peek().stream;
    if (stream) void call.setLocal(stream);
    else void this.openCamera();
    // Llegar aquí sin pasar por el espejo (se recargó la página en plena llamada) también cuenta como disponible.
    if (!this.wantAvailable.peek()) this.setAvailable(true);
    this.ready.value = true;
  }

  private settleUnsure(paymentId: string): void {
    const p = this.payment.peek();
    if (!this.unsure.peek() || p?.id !== paymentId) return;
    const r = settleFromAccount(p, this.account.peek());
    batch(() => {
      this.unsure.value = false;
      if (r) this.setPayment(r);
      else {
        this.payment.value = null;
        this.say(`No alcanzamos a ver cómo terminó el cobro. Abra la cuenta ${p.customerCode} y revise si la factura sigue pendiente.`, 'error');
      }
    });
  }

  private setAccount(a: CustomerAccount): void {
    const prev = this.account.peek();
    this.account.value = a;
    const pending = a.invoices.filter((i) => i.status === 'pendiente').map((i) => i.id);
    const key = (l: Iterable<string>) => [...l].sort().join();
    const before = prev?.code === a.code ? prev.invoices.filter((i) => i.status === 'pendiente').map((i) => i.id) : null;
    if (before === null || key(before) !== key(pending)) this.picked.value = new Set(pending);
    const p = this.payment.peek();
    if (p?.state === 'aprobado' && this.reactivated.peek()) this.done.reactivated = true;
  }

  private setPayment(p: Payment): void {
    const prev = this.payment.peek();
    const known = this.done.doubts.some((x) => x.id === p.id);
    this.done.doubts = [...this.done.doubts.filter((x) => x.id !== p.id), ...(p.uncertain ? [p] : [])];
    if (prev && prev.id !== p.id && !live(p)) {
      // Lo que se sepa de un cobro anterior no tapa el que está en pantalla, salvo que se haya cobrado o esté en duda la misma factura.
      const matters = p.state === 'aprobado' || (p.uncertain && prev.state !== 'aprobado' && sameBill(prev, p.invoiceIds));
      if (live(prev) || (p.createdAt <= prev.createdAt && !matters)) {
        if (p.uncertain && !known) this.say(doubtNotice(p), 'error');
        return;
      }
    }
    // Ya cerró ese aviso: que el lector confirme que no cobró no lo vuelve a abrir.
    if (this.closed === p.id && p.needsReview === false && !p.byHand && (p.state === 'cancelado' || p.state === 'vencido')) return;
    this.charging.value = false;
    this.unsure.value = false;
    const a = this.account.peek();
    if (prev?.id !== p.id && a?.code === p.customerCode && a.status === 'suspendido') this.wasCut.value = p.id;
    this.payment.value = p;
    if (p.state === 'aprobado' && !this.done.payments.some((x) => x.id === p.id)) this.done.payments.push(p);
    if (p.state === 'aprobado' && this.reactivated.peek()) this.done.reactivated = true;
  }

  /** Ya colgaron y el banco contestó después: el resumen se pone al día. Lo que el cliente haga luego con Lucía no es de esta llamada. */
  private settleWrap(p: Payment): void {
    const w = this.wrap.peek();
    if (w?.sessionId !== p.sessionId) return;
    if (p.requestedBy !== this.operator.id && w.inFlight?.id !== p.id && !this.done.doubts.some((x) => x.id === p.id)) return;
    this.done.doubts = [...this.done.doubts.filter((x) => x.id !== p.id), ...(p.uncertain ? [p] : [])];
    this.wrap.value = {
      ...w,
      payments: p.state === 'aprobado' && !w.payments.some((x) => x.id === p.id) ? [...w.payments, p] : w.payments,
      inFlight: live(p) || p.uncertain ? p : w.inFlight?.id === p.id ? this.done.doubts.at(-1) ?? null : w.inFlight,
    };
  }

  private finish(reason: WrapUp['reason']): void {
    const c = this.live.peek();
    if (!c) return;
    c.call.close();
    const a = this.account.peek();
    const p = this.payment.peek();
    batch(() => {
      this.wrap.value = {
        sessionId: c.brief.sessionId, reason, who: a?.name ?? null, code: a?.code ?? null, place: c.brief.kiosk.place, kiosk: c.brief.kiosk.name,
        ms: this.now() - c.since, payments: this.done.payments, reactivated: this.done.reactivated,
        inFlight: p && (live(p) || p.uncertain) ? p : this.done.doubts.at(-1) ?? null,
      };
      this.live.value = null;
      this.payment.value = null;
      this.unsure.value = false;
      this.account.value = null;
      this.hits.value = null;
      this.notFound.value = null;
      this.charging.value = false;
      if (!this.wantAvailable.peek()) this.closeCamera();
    });
  }

  /* ───────── lo que hace el asesor ───────── */

  setAvailable(on: boolean): void {
    this.wantAvailable.value = on;
    this.send({ t: 'disponible', on });
    if (on) {
      this.ready.value = true;
      if (!this.media.peek().stream) void this.openCamera();
    } else if (!this.live.peek()) this.closeCamera();
  }

  answer(sessionId: string): void {
    if (this.live.peek() || this.answering.peek() || this.status.peek() !== 'conectado') return;
    this.answering.value = sessionId;
    this.hungUp = null; // Lo contesta de nuevo: ya no es la llamada que colgó sin conexión.
    this.send({ t: 'atender', sessionId });
    this.later(6000, () => {
      if (this.answering.peek() !== sessionId) return;
      this.answering.value = null;
      this.say('No se pudo contestar. Intente otra vez.', 'error');
    });
  }

  hangUp(): void {
    const c = this.live.peek();
    if (!c) return;
    if (this.status.peek() === 'conectado') this.send({ t: 'colgar' });
    else {
      this.hungUp = c.brief.sessionId;
      this.finish('colgo_asesor');
    }
  }

  search(query: string): void {
    const q = query.trim();
    this.notFound.value = null;
    if (q.length < 2) this.hits.value = null;
    else this.send({ t: 'buscar', query: q.slice(0, 80) });
  }

  openAccount(code: string): void {
    this.opening.value = code;
    this.notFound.value = null;
    this.send({ t: 'abrir_cuenta', code });
  }

  togglePick(id: string): void {
    const s = new Set(this.picked.peek());
    if (!s.delete(id)) s.add(id);
    this.picked.value = s;
  }

  charge(invoiceIds: string[]): void {
    const a = this.account.peek();
    if (!a || invoiceIds.length === 0 || this.paying.peek() || this.charging.peek()) return;
    if (this.status.peek() !== 'conectado') return this.say('Espere a que vuelva la conexión para encender el lector.', 'error');
    this.charging.value = true;
    this.send({ t: 'cobrar', code: a.code, invoiceIds });
    this.later(8000, () => {
      if (!this.charging.peek()) return;
      this.charging.value = false;
      this.say('El tótem no contestó. Intente encender el lector otra vez.', 'error');
    });
  }

  cancelCharge(): void {
    const p = this.payment.peek();
    if (p) this.send({ t: 'cancelar_cobro', paymentId: p.id });
  }

  clearPayment(): void {
    if (this.paying.peek()) return;
    this.closed = this.payment.peek()?.id ?? null;
    this.payment.value = null;
  }

  say(text: string, tone: Notice['tone'] = 'aviso'): void {
    const id = ++this.noticeSeq;
    this.notice.value = { id, text, tone };
    this.later(tone === 'error' ? 9000 : 4500, () => {
      if (this.notice.peek()?.id === id) this.notice.value = null;
    });
  }

  /* ───────── cámara y micrófono ───────── */

  async openCamera(change: Devices = {}): Promise<void> {
    const job = ++this.mediaJob;
    this.devices = { ...this.devices, ...change };
    if (Object.keys(change).length) keep('localStorage', KEY_DEVICES, JSON.stringify(this.devices));
    this.mediaBusy.value = true;
    // Algunas cámaras no se abren dos veces: primero se suelta la anterior.
    stopMedia(this.media.peek().stream);
    const m = await openMedia(this.devices);
    if (job !== this.mediaJob) return stopMedia(m.stream);
    for (const t of m.stream?.getTracks() ?? []) {
      t.addEventListener('ended', () => {
        // La desconectaron: se busca otra sin cortar la llamada.
        if (this.media.peek().stream === m.stream) this.later(600, () => void this.openCamera());
      });
    }
    batch(() => {
      this.media.value = m;
      this.mediaBusy.value = false;
    });
    void this.live.peek()?.call.setLocal(m.stream);
    void this.listDevices();
  }

  private closeCamera(): void {
    this.mediaJob++;
    stopMedia(this.media.peek().stream);
    this.media.value = { stream: null, problem: null };
    this.mediaBusy.value = false;
  }

  private async listDevices(): Promise<void> {
    const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
    batch(() => {
      this.cameras.value = all.filter((d) => d.kind === 'videoinput' && d.deviceId);
      this.mics.value = all.filter((d) => d.kind === 'audioinput' && d.deviceId);
    });
  }

  private later(ms: number, fn: () => void): void {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }
}
