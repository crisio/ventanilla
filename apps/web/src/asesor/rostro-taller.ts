import { batch, computed, signal } from '@preact/signals';
import { FRAME, type ClipId, type HumanClip, type HumanMouth, type HumanPack, type HumanProject, type ShotId } from '@ventanilla/core';
import type { Reference, Studio } from '../humano/process.ts';
import { ApiError } from '../lib/config.ts';
import { ABOUT_BROWSER, cuts, ESSENTIAL, locked, PART, waitingOutside, whoseFault, type Work } from './rostro-words.ts';
import { humans, words, type Humans } from './session.ts';

/**
 * Trabaja un rostro mientras su pantalla está abierta: pregunta cómo va lo pedido, trae cada
 * toma, la revisa aquí mismo y la guarda. Todo lo que importa queda en el servidor, así que
 * cerrar a medias no pierde nada: al volver sigue con lo que falte.
 */

/** Lo que se guarda junto a cada toma, en `<toma>.json`: sin esto no se puede volver a armar el paquete. */
export interface Kept {
  v: 1;
  /** Del video o de las bocas. Si no coincide, la subida quedó a medias. */
  sha: string;
  /** Un cuadro de la mitad, para reconocerla sin bajar el video. */
  still: string | null;
  problems: string[];
  clip: HumanClip | null;
  mouth: HumanMouth | null;
  /** La persona vio la toma y prefirió no usarla. */
  off?: boolean;
}

/** La toma no sirve: volver a intentar con el mismo video daría lo mismo. */
class Unusable extends Error {}
/** Falla este navegador, no la toma. No se marca como mala: ya está pagada y en otro equipo puede servir. */
class Incapable extends Error {}

const verdict = (e: unknown): Error => {
  const { bad, text } = whoseFault(e);
  if (!bad) console.warn('[rostro] no se pudo revisar', e);
  return bad ? new Unusable(text) : new Incapable(text);
};
const NO_MP4 = 'Este navegador no abre videos MP4. Abra esta página en Chrome o Edge, en una computadora.';
const opensMp4 = (): boolean => document.createElement('video').canPlayType('video/mp4; codecs="avc1.640028"') !== '';

const POLL_MS = 6000;
const AGAIN_MS = 20_000;
const TRIES = 4;
/** Doce partes: lo que recibe el servidor por archivo. */
const MAX_VIDEO = 12 * PART;
const POSTER = 'retrato.webp';
const EMPTY = 'Lo guardado de esta toma no está completo. Súbala o fílmela otra vez.';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const shaOf = async (b: Blob): Promise<string> => hex(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()));

export class Taller {
  readonly project = signal<HumanProject>(null!);
  readonly kept = signal<Partial<Record<ShotId, Kept>>>({});
  readonly work = signal<Work | null>(null);
  /** Videos traídos de afuera que esperan su turno. */
  readonly local = signal<ReadonlyMap<ShotId, Blob>>(new Map());
  /** Por qué no sirvió lo último que se intentó con una toma. */
  readonly trouble = signal<Partial<Record<ShotId, string>>>({});
  /** Algo ajeno a las tomas detuvo el trabajo: la red, el detector… Se puede reintentar. */
  readonly stuck = signal<string | null>(null);
  readonly offline = signal(false);
  readonly checking = signal(false);
  /** El retrato ya se revisó y sirve: antes de eso no se gasta en tomas. */
  readonly portraitOk = signal(false);
  /** El retrato escogido no tiene una cara que se pueda usar. */
  readonly portraitProblem = signal<string | null>(null);
  readonly essentials = computed(() => ESSENTIAL.every((id) => this.project.value.shots[id]?.state === 'lista' && this.kept.value[id]));

  private readonly api: Humans;
  private readonly gone = new AbortController();
  private readonly blobs = new Map<string, Promise<Blob>>();
  private studio: Promise<Studio> | null = null;
  private ref: { n: number; made: Promise<Reference> } | null = null;
  /** El último retrato revisado y guardado, o el que no sirvió. */
  private checked: number | null = null;
  private running = false;
  /** Sube con cada cambio: una consulta que salió antes ya no cuenta. */
  private version = 0;
  private timer = 0;
  private again = 0;
  private misses = 0;
  private readonly seen = new Map<ShotId, number>();
  /** Las que este navegador no pudo revisar, por su `at`. Ya están pagadas: no se descartan, y no detienen a las demás. */
  readonly skipped = signal<ReadonlyMap<ShotId, number>>(new Map());

  constructor(token: string, first: HumanProject) {
    this.api = humans(token);
    document.addEventListener('visibilitychange', this.onVisible);
    addEventListener('online', this.onVisible);
    this.take(first);
  }

  get id(): string {
    return this.project.peek().id;
  }

  dispose(): void {
    this.gone.abort();
    clearTimeout(this.timer);
    clearTimeout(this.again);
    document.removeEventListener('visibilitychange', this.onVisible);
    removeEventListener('online', this.onVisible);
    void this.studio?.then((s) => s.close(), () => undefined);
  }

  /** Cambia algo en el servidor. Lo que se haya preguntado antes ya no vale. */
  async change(fn: (api: Humans, id: string) => Promise<HumanProject>): Promise<void> {
    this.version++;
    const p = await fn(this.api, this.id);
    this.version++;
    if (!this.gone.signal.aborted) this.take(p);
  }

  async refresh(): Promise<void> {
    const mine = this.version;
    try {
      const p = await this.api.one(this.id);
      this.misses = 0;
      this.offline.value = false;
      if (mine === this.version && !this.gone.signal.aborted) return this.take(p);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500 && e.status !== 429) {
        this.stuck.value = e.message;
        return;
      }
      if (++this.misses > 1) this.offline.value = true;
    }
    this.plan();
  }

  /** Se detiene y lo dice. Si es cosa de la red, además vuelve a intentar solo. */
  private halt(e: unknown, text = words(e)): void {
    this.stuck.value = text;
    clearTimeout(this.again);
    if (e instanceof Incapable || (e instanceof ApiError && e.status < 500 && e.status !== 429)) return;
    this.again = window.setTimeout(() => this.retry(), AGAIN_MS);
  }

  retry(): void {
    clearTimeout(this.again);
    this.stuck.value = null;
    this.skipped.value = new Map();
    void this.refresh();
    void this.run();
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && waitingOutside(this.project.peek())) void this.refresh();
  };

  private plan(): void {
    clearTimeout(this.timer);
    if (this.gone.signal.aborted || !waitingOutside(this.project.peek()) || document.visibilityState !== 'visible') return;
    this.timer = window.setTimeout(() => void this.refresh(), POLL_MS);
  }

  private take(p: HumanProject): void {
    batch(() => {
      this.project.value = p;
      // Lo que ya va otra vez en camino deja de tener problema.
      const t = { ...this.trouble.peek() };
      for (const id of Object.keys(t) as ShotId[]) if (p.shots[id]?.state === 'pedida' || (p.shots[id]?.state === 'filmada' && !this.skips(id, p))) delete t[id];
      this.trouble.value = t;
    });
    this.plan();
    void this.loadKept();
    if (p.portraits.chosen !== null) void this.checkPortrait();
    void this.run();
  }

  /* ───────── archivos ───────── */

  /** Van numerados desde 1 y nunca cambian de número. */
  portrait(n: number): Promise<Blob> {
    return this.cached(`retrato:${n}`, () => this.api.portrait(this.id, n, this.gone.signal));
  }

  /** Los labios o el video ya revisado de una toma. */
  async file(id: ShotId): Promise<Blob> {
    const k = this.kept.peek()[id];
    const name = k?.clip?.file ?? k?.mouth?.file;
    if (!k || !name) throw new Error(EMPTY);
    return this.cached(`${name}:${k.sha}`, async () => {
      const blob = await (await this.api.file(this.id, name, { v: k.sha.slice(0, 12), signal: this.gone.signal })).blob();
      if ((await shaOf(blob)) !== k.sha) {
        const { [id]: _, ...rest } = this.kept.peek();
        this.kept.value = rest;
        this.fail(id, EMPTY);
        throw new Error(EMPTY);
      }
      return blob;
    });
  }

  /** Para el escenario: por el nombre que lleva en el paquete. */
  readonly load = async (file: string): Promise<Blob> => {
    if (file === POSTER) return (await this.reference()).poster;
    const id = (Object.keys(this.kept.peek()) as ShotId[]).find((k) => this.kept.peek()[k]?.clip?.file === file || this.kept.peek()[k]?.mouth?.file === file);
    if (!id) throw new Error(EMPTY);
    return this.file(id);
  };

  private cached(key: string, get: () => Promise<Blob>): Promise<Blob> {
    const hit = this.blobs.get(key);
    if (hit) return hit;
    const made = get();
    this.blobs.set(key, made);
    made.catch(() => this.blobs.delete(key));
    return made;
  }

  private async loadKept(): Promise<void> {
    const p = this.project.peek();
    await Promise.all((Object.keys(p.shots) as ShotId[]).map(async (id) => {
      const t = p.shots[id]!;
      const at = t.at ?? 0;
      if (t.state !== 'lista' || this.seen.get(id) === at) return;
      this.seen.set(id, at);
      try {
        const k = (await (await this.api.file(this.id, `${id}.json`, { signal: this.gone.signal, fresh: true })).json()) as Kept;
        if (k.v !== 1 || (!k.clip && !k.mouth)) throw new ApiError(404, 'no_encontrado', EMPTY);
        this.kept.value = { ...this.kept.peek(), [id]: k };
      } catch (e) {
        if (this.gone.signal.aborted) return;
        if (e instanceof ApiError && e.status === 404) return this.fail(id, EMPTY);
        this.seen.delete(id);
        this.halt(e);
      }
    }));
  }

  /** Parte por parte, con reintentos: una subida larga por una red mala no empieza de cero. */
  private async upload(name: string, blob: Blob, shot?: ShotId, onProgress?: (r: number) => void): Promise<void> {
    const parts = cuts(blob.size);
    for (const [i, [from, to]] of parts.entries()) {
      for (let n = 1; ; n++) {
        try {
          await this.api.putPart(this.id, name, i + 1, parts.length, blob.slice(from, to, blob.type), shot, this.gone.signal);
          break;
        } catch (e) {
          const final = e instanceof ApiError && e.status < 500 && e.status !== 429;
          if (this.gone.signal.aborted || final || n === TRIES) throw e;
          await wait(800 * 2 ** n);
        }
      }
      onProgress?.((i + 1) / parts.length);
    }
  }

  /* ───────── revisar ───────── */

  private openStudio(): Promise<Studio> {
    this.studio ??= import('../humano/process.ts').then((m) => m.Studio.open()).catch((e: unknown) => {
      this.studio = null;
      console.warn('[rostro] no abrió el revisor', e);
      throw new Incapable(e instanceof Error && ABOUT_BROWSER.test(e.message) ? e.message : 'No se pudo abrir el revisor de rostros. Revise su internet e intente otra vez.');
    });
    return this.studio;
  }

  private reference(): Promise<Reference> {
    const n = this.project.peek().portraits.chosen;
    if (n === null) return Promise.reject(new Error('Falta escoger el retrato.'));
    if (this.ref?.n !== n) {
      const made = (async () => {
        const [blob, studio] = await Promise.all([this.portrait(n), this.openStudio()]);
        try {
          return await studio.reference(blob);
        } catch (e) {
          throw verdict(e);
        }
      })();
      made.catch(() => { if (this.ref?.made === made) this.ref = null; });
      this.ref = { n, made };
    }
    return this.ref.made;
  }

  /** Antes de gastar en tomas: que el retrato tenga una sola cara y se deje medir. */
  private async checkPortrait(): Promise<void> {
    const { chosen } = this.project.peek().portraits;
    if (this.checking.peek() || this.checked === chosen) return;
    this.checking.value = true;
    this.portraitOk.value = false;
    this.portraitProblem.value = null;
    try {
      const { poster } = await this.reference();
      // Así la lista ya lo muestra. Uno publicado no se vuelve a subir cada vez que se abre.
      if (!this.project.peek().ready) await this.upload(POSTER, poster);
      this.checked = chosen;
      this.portraitOk.value = true;
    } catch (e) {
      if (this.gone.signal.aborted) return;
      if (e instanceof Unusable) {
        this.checked = chosen;
        this.portraitProblem.value = e.message;
      } else this.halt(e, e instanceof Incapable ? e.message : words(e));
    } finally {
      this.checking.value = false;
    }
    if (this.stuck.peek()) return;
    // Mientras se revisaba pudieron escoger otro.
    if (this.project.peek().portraits.chosen !== chosen) void this.checkPortrait();
    else void this.run();
  }

  /** Un video hecho afuera. */
  bring(id: ShotId, video: Blob): void {
    if (!/^video\/(mp4|webm)$/.test(video.type)) return this.fail(id, 'Ese archivo no es un video que se pueda usar. Tiene que ser MP4 o WebM.');
    if (video.size > MAX_VIDEO) return this.fail(id, 'El video pesa más de 12 MB. Expórtelo en 720p, sin sonido.');
    this.clear(id);
    this.local.value = new Map(this.local.peek()).set(id, video);
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running || this.stuck.peek()) return;
    this.running = true;
    try {
      for (let id = this.next(); id && !this.gone.signal.aborted; id = this.next()) await this.handle(id);
    } catch (e) {
      if (!this.gone.signal.aborted) this.halt(e, e instanceof Incapable ? e.message : words(e));
    } finally {
      this.running = false;
      this.work.value = null;
    }
  }

  private next(): ShotId | null {
    const p = this.project.peek();
    if (p.portraits.chosen === null || this.portraitProblem.peek() || this.checking.peek()) return null;
    return this.local.peek().keys().next().value ?? (Object.keys(p.shots) as ShotId[]).find((id) => p.shots[id]!.state === 'filmada' && !this.skips(id, p)) ?? null;
  }

  private skips(id: ShotId, p: HumanProject): boolean {
    return this.skipped.peek().get(id) === (p.shots[id]?.at ?? 0);
  }

  private async handle(id: ShotId): Promise<void> {
    const mine = this.local.peek().get(id);
    const step = (phase: Work['phase'], ratio = 0) => { this.work.value = { shot: id, phase, ratio }; };
    step(mine ? 'revisando' : 'trayendo');
    // Otra persona pudo revisarla mientras esperaba su turno, o ya es otra toma.
    let at = 0;
    const turn = async (): Promise<boolean> => {
      if (mine) return true;
      const p = await this.api.one(this.id);
      const t = p.shots[id];
      const still = t?.state === 'filmada' && (at === 0 || t.at === at);
      at = t?.at ?? 0;
      if (!still) this.take(p);
      return still;
    };
    if (!(await turn())) return;
    const { signal: stop } = this.gone;
    // Si falla el revisor o el retrato, la toma no tiene la culpa.
    const [studio, ref] = await Promise.all([this.openStudio(), this.reference()]);
    try {
      if (mine?.type.includes('mp4') && !opensMp4()) throw new Incapable(NO_MP4);
      const video = mine ?? (await this.fetchTake(id));
      step('revisando');
      let made: { blob: Blob; problems: string[]; clip: HumanClip | null; mouth: HumanMouth | null };
      try {
        const onProgress = (r: number) => step('revisando', r);
        made = id === 'boca' ? { clip: null, ...(await studio.mouth(ref, video, onProgress, stop)) } : { mouth: null, ...(await studio.clip(ref, id as ClipId, video, onProgress, stop)) };
      } catch (e) {
        if (stop.aborted) throw e;
        throw verdict(e);
      }
      const kept: Kept = { v: 1, sha: await shaOf(made.blob), still: await stillOf(video), problems: made.problems, clip: made.clip, mouth: made.mouth };
      // Otra consola pudo terminarla primero: guardar las dos mezclaría sus archivos.
      if (!(await turn())) return;
      const name = (made.clip ?? made.mouth)!.file;
      step('guardando');
      await this.putKept(id, kept);
      await this.upload(name, made.blob, id, (r) => step('guardando', r));
      this.blobs.set(`${name}:${kept.sha}`, Promise.resolve(made.blob));
      this.kept.value = { ...this.kept.peek(), [id]: kept };
      if (mine) this.drop(id, mine);
      this.version++;
      const p = await this.api.one(this.id);
      if (p.shots[id]?.state !== 'lista') throw new ApiError(500, 'sin_guardar', 'La toma no quedó guardada en el servidor. Intente otra vez.');
      this.seen.set(id, p.shots[id].at ?? 0);
      this.clear(id);
      this.take(p);
    } catch (e) {
      if (!(e instanceof Unusable || e instanceof Incapable)) throw e;
      if (mine) this.drop(id, mine);
      else if (e instanceof Unusable) return this.discard(id, at, e.message);
      else this.skipped.value = new Map(this.skipped.peek()).set(id, at);
      this.fail(id, e.message);
    }
  }

  /** La toma pagada no sirve. Si otra persona ya la resolvió, vale lo que ella hizo. */
  async discard(id: ShotId, at: number, why: string): Promise<void> {
    try {
      await this.change((api, me) => api.unusable(me, id, at, why));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'sin_toma')) throw e;
      this.take(await this.api.one(this.id));
    }
  }

  private async fetchTake(id: ShotId): Promise<Blob> {
    try {
      const r = await this.api.raw(this.id, id, this.gone.signal);
      if (r.headers.get('content-type')?.includes('mp4') && !opensMp4()) {
        void r.body?.cancel();
        throw new Incapable(NO_MP4);
      }
      return await r.blob();
    } catch (e) {
      // Higgsfield la borró o entregó otra cosa: esperar no la va a traer.
      if (e instanceof ApiError && (e.code === 'ya_no_esta' || e.code === 'formato_no_valido')) throw new Unusable(e.message);
      throw e;
    }
  }

  private putKept = (id: ShotId, k: Kept) => this.upload(`${id}.json`, new Blob([JSON.stringify(k)], { type: 'application/json' }));

  /** Quitar o devolver una toma opcional: en su lugar se usa la más parecida. */
  async setOff(id: ShotId, off: boolean): Promise<void> {
    const k = this.kept.peek()[id];
    if (!k) return;
    const next = { ...k, off };
    await this.putKept(id, next);
    this.kept.value = { ...this.kept.peek(), [id]: next };
  }

  private fail(id: ShotId, text: string): void {
    this.trouble.value = { ...this.trouble.peek(), [id]: text };
  }
  private clear(id: ShotId): void {
    const { [id]: _, ...rest } = this.trouble.peek();
    this.trouble.value = rest;
  }
  /** Solo si nadie trajo otro video mientras tanto. */
  private drop(id: ShotId, was: Blob): void {
    if (this.local.peek().get(id) !== was) return;
    const m = new Map(this.local.peek());
    m.delete(id);
    this.local.value = m;
  }

  /* ───────── armarlo ───────── */

  async pack(): Promise<HumanPack> {
    const [{ assemble }, ref] = await Promise.all([import('../humano/process.ts'), this.reference()]);
    const p = this.project.peek();
    const clips: Partial<Record<ClipId, HumanClip>> = {};
    for (const [id, k] of Object.entries(this.kept.peek()) as [ShotId, Kept][]) {
      if (p.shots[id]?.state === 'lista' && !k.off && k.clip) clips[id as ClipId] = k.clip;
    }
    return assemble(p.id, p.name, ref, clips, this.kept.peek().boca?.mouth ?? null);
  }

  /** Lo que ven hoy los tótems, si es este rostro. */
  async live(): Promise<HumanPack | null> {
    const { pack } = await this.api.active();
    return pack?.id === this.id ? pack : null;
  }

  async publish(pack: HumanPack): Promise<void> {
    // El servidor publica el último archivo de cada toma: si otra persona cambió una, iría con las medidas de la anterior.
    const { shots } = await this.api.one(this.id);
    const kept = this.kept.peek();
    const same = (id: ShotId, part: HumanClip | HumanMouth) => shots[id]?.state === 'lista' && shots[id].at === this.seen.get(id) && part === (kept[id]?.clip ?? kept[id]?.mouth);
    if (!Object.entries(pack.clips).every(([id, c]) => same(id as ShotId, c)) || (pack.mouth && !same('boca', pack.mouth))) {
      throw new ApiError(409, 'cambio_una_toma', 'Alguien más cambió una toma. Véala en el paso Filmar y vuelva a conversar antes de usarlo.');
    }
    await this.upload(POSTER, (await this.reference()).poster);
    await this.change((api, id) => api.publish(id, pack));
  }
  get canChangePortrait(): boolean {
    return !locked(this.project.value) && !this.local.value.size && !this.work.value;
  }
}

/* ───────── imágenes ───────── */

const event = (el: EventTarget, name: string) =>
  new Promise<void>((ok, bad) => {
    const t = setTimeout(() => bad(new Error('tarde')), 8000);
    el.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); bad(new Error('error')); }, { once: true });
  });

/** Un cuadro chico de cuando la toma ya se nota: al inicio todas son iguales. */
async function stillOf(video: Blob): Promise<string | null> {
  const url = URL.createObjectURL(video);
  const v = document.createElement('video');
  try {
    v.muted = true;
    v.preload = 'auto';
    const ready = event(v, 'loadeddata');
    v.src = url;
    await ready;
    const there = event(v, 'seeked');
    v.currentTime = (Number.isFinite(v.duration) ? v.duration : 4) * 0.45;
    await there;
    return draw(v, v.videoWidth, v.videoHeight, 180, 320).toDataURL('image/webp', 0.8);
  } catch {
    return null;
  } finally {
    v.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** Llena el cuadro recortando lo que sobre a los lados. */
function draw(src: CanvasImageSource, w: number, h: number, width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const k = Math.max(width / w, height / h);
  c.getContext('2d')!.drawImage(src, (width - w * k) / 2, (height - h * k) / 2, w * k, h * k);
  return c;
}

const LIMIT = 1_500_000;

/** Deja un retrato traído de afuera en 9:16 y por debajo del límite del servidor. */
export async function readPortrait(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => { throw new Error('Ese archivo no es una imagen que se pueda abrir. Use PNG, JPG o WebP.'); });
  try {
    const ratio = img.width / img.height;
    if (Math.abs(ratio - FRAME.width / FRAME.height) > 0.03) throw new Error('El retrato tiene que ser vertical, de 9:16, igual que las tomas.');
    if (img.height < FRAME.height * 0.75) throw new Error(`La imagen es muy pequeña. Tiene que medir al menos ${FRAME.width} × ${FRAME.height}.`);
    // Un WebP se convierte: a Higgsfield se le manda JPG o PNG.
    if (file.size <= LIMIT && /^image\/(png|jpeg)$/.test(file.type)) return file;
    const height = Math.min(img.height, 1920);
    const c = draw(img, img.width, img.height, Math.round((height * 9) / 16), height);
    for (const q of [0.92, 0.84, 0.74]) {
      const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
      if (b && b.size <= LIMIT) return b;
    }
    throw new Error('La imagen pesa demasiado. Guárdela en JPG e intente otra vez.');
  } finally {
    img.close();
  }
}
