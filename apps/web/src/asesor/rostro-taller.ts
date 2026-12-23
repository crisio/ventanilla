import { batch, computed, signal } from '@preact/signals';
import { stillCents, STILLS, type HumanPack, type HumanProject, type PackPhoto, type PhotoId, type StillId } from '@ventanilla/core';
import type { Portrait, Studio } from '../humano/process.ts';
import { ApiError } from '../lib/config.ts';
import { ABOUT_BROWSER, ESSENTIAL, locked, missing, stateOf, waitingOutside, whoseFault, type Work } from './rostro-words.ts';
import { humans, words, type Humans } from './session.ts';

/**
 * Trabaja un rostro mientras su pantalla está abierta: pregunta cómo va lo pedido, trae cada foto, la
 * revisa aquí mismo y la guarda. Todo lo que importa queda en el servidor, así que cerrar a medias no
 * pierde nada: al volver sigue con lo que falte.
 */

/** Lo que se guarda junto a cada foto, en `<foto>.json`: con esto se arma el rostro sin volver a buscarle la cara. */
export interface Kept {
  v: 1;
  /** De la imagen. Si no coincide, la subida quedó a medias. */
  sha: string;
  problems: string[];
  /** Solo en la base: dónde está la cara y de qué color es la piel. De aquí se miden todas las demás. */
  portrait?: Omit<Portrait, 'poster'>;
  /** En todas las demás. */
  photo?: PackPhoto;
  /** La persona la vio y prefirió no usarla. */
  off?: boolean;
}

/** La foto no sirve: volver a revisar la misma daría lo mismo. */
class Unusable extends Error {}
/** Falla este navegador, no la foto. No se marca como mala: ya está pagada y en otro equipo puede servir. */
class Incapable extends Error {}

const verdict = (e: unknown): Error => {
  const { bad, text } = whoseFault(e);
  if (!bad) console.warn('[rostro] no se pudo revisar', e);
  return bad ? new Unusable(text) : new Incapable(text);
};
/** El servidor contestó que no, y volver a preguntar lo mismo no lo cambia. */
const refused = (e: unknown): e is ApiError => e instanceof ApiError && e.status < 500 && e.status !== 429;

const POLL_MS = 6000;
const AGAIN_MS = 20_000;
const TRIES = 4;
const EMPTY = 'Lo guardado de esta foto no está completo. Súbala o pídala otra vez.';
const LOCKED = 'Las otras fotos salieron de la base, así que ya no se cambia. Para usar otra, cree un rostro nuevo.';

const fileOf = (id: StillId): string => (id === 'base' ? 'retrato.webp' : `${id}.webp`);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const shaOf = async (b: Blob): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('');

export class Taller {
  readonly project = signal<HumanProject>(null!);
  /** Solo lo que hoy está listo en el servidor y ya se bajó. */
  readonly kept = signal<Partial<Record<StillId, Kept>>>({});
  readonly work = signal<Work | null>(null);
  /** Imágenes traídas de afuera que esperan su turno. */
  readonly local = signal<ReadonlyMap<StillId, Blob>>(new Map());
  /** Por qué no sirvió lo último que se intentó con una foto. */
  readonly trouble = signal<Partial<Record<StillId, string>>>({});
  /** Algo ajeno a las fotos detuvo el trabajo: la red, el detector… Se puede reintentar. */
  readonly stuck = signal<string | null>(null);
  readonly offline = signal(false);
  /** Lo que la persona ya confirmó pagar y espera a que la base quede guardada. Vive solo en esta página: al volver se le pregunta otra vez. */
  readonly rest = signal<readonly StillId[]>([]);
  /** Las que este navegador no pudo revisar, por su `at`. Ya están pagadas: no se descartan, y no detienen a las demás. */
  readonly skipped = signal<ReadonlyMap<StillId, number>>(new Map());
  readonly essentials = computed(() => !!this.kept.value.base && ESSENTIAL.every((id) => this.kept.value[id]));

  private readonly api: Humans;
  private readonly gone = new AbortController();
  private readonly blobs = new Map<string, Promise<Blob>>();
  private studio: Promise<Studio> | null = null;
  private running = false;
  /** Sube con cada cambio: una consulta que salió antes ya no cuenta. */
  private version = 0;
  private timer = 0;
  private again = 0;
  private misses = 0;
  private readonly seen = new Map<StillId, number>();

  constructor(token: string, first: HumanProject) {
    this.api = humans(token);
    document.addEventListener('visibilitychange', this.onVisible);
    addEventListener('online', this.onVisible);
    this.take(first);
  }

  get id(): string {
    return this.project.peek().id;
  }
  get canChangePortrait(): boolean {
    const p = this.project.value;
    return !locked(p) && stateOf(p, 'base') !== 'pedida' && !this.local.value.size && !this.work.value;
  }

  dispose(): void {
    this.gone.abort();
    clearTimeout(this.timer);
    clearTimeout(this.again);
    document.removeEventListener('visibilitychange', this.onVisible);
    removeEventListener('online', this.onVisible);
    void this.studio?.then((s) => s.close(), () => undefined);
  }

  /* ───────── hablar con el servidor ───────── */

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
      if (refused(e)) {
        this.stuck.value = e.message;
        return;
      }
      if (++this.misses > 1) this.offline.value = true;
    }
    this.plan();
  }

  /** Se detiene y lo dice. Si es cosa de la red, además vuelve a intentar solo. */
  private halt(e: unknown): void {
    if (this.gone.signal.aborted) return;
    this.stuck.value = e instanceof Incapable ? e.message : words(e);
    clearTimeout(this.again);
    if (e instanceof Incapable || refused(e)) return;
    this.again = window.setTimeout(() => this.retry(), AGAIN_MS);
  }

  /** Nunca vuelve a pedir nada que cueste: solo pregunta cómo va y revisa lo que haya. */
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
      const trouble = { ...this.trouble.peek() };
      const kept = { ...this.kept.peek() };
      for (const id of STILLS) {
        const t = p.photos[id];
        // Lo que ya va otra vez en camino deja de tener problema.
        if (t?.state === 'pedida' || (t?.state === 'hecha' && !this.skips(id, p))) delete trouble[id];
        if (t?.state === 'lista' && (t.at ?? 0) === this.seen.get(id)) continue;
        delete kept[id];
        this.seen.delete(id);
      }
      this.trouble.value = trouble;
      this.kept.value = kept;
    });
    this.plan();
    void this.loadKept();
    void this.run();
    void this.orderRest();
  }

  private async loadKept(): Promise<void> {
    const p = this.project.peek();
    await Promise.all(STILLS.map(async (id) => {
      const { state, at = 0 } = p.photos[id] ?? {};
      if (state !== 'lista' || this.seen.has(id)) return;
      this.seen.set(id, at);
      try {
        const k = (await (await this.api.file(this.id, `${id}.json`, { signal: this.gone.signal, fresh: true })).json()) as Kept;
        if (k.v !== 1 || !(id === 'base' ? k.portrait : k.photo)) throw new ApiError(404, 'no_encontrado', EMPTY);
        if (this.seen.get(id) === at) this.kept.value = { ...this.kept.peek(), [id]: k };
      } catch (e) {
        if (this.gone.signal.aborted) return;
        if (e instanceof ApiError && e.status === 404) return this.fail(id, EMPTY);
        this.seen.delete(id);
        this.halt(e);
      }
    }));
    void this.run();
  }

  /* ───────── pedir a Higgsfield ───────── */

  /** La base va sola y primero. Lo demás que la persona confirmó se pide apenas la base quede guardada. */
  async order(list: readonly StillId[], again?: number): Promise<void> {
    const now = list.includes('base') ? (['base'] as const) : list;
    this.rest.value = now === list ? [] : list.filter((id) => id !== 'base');
    try {
      await this.change((api, me) => api.orderPhotos(me, now, stillCents(now.length), again));
    } catch (e) {
      this.rest.value = [];
      throw e;
    }
  }

  private async orderRest(): Promise<void> {
    const p = this.project.peek();
    const base = stateOf(p, 'base');
    if (!this.rest.peek().length || base === 'pedida' || base === 'hecha') return;
    const now = base === 'lista' ? missing(p, this.rest.peek()) : [];
    // Se olvida antes de pedir: si algo falla, no se vuelve a pagar sin preguntar.
    this.rest.value = [];
    if (!now.length) return;
    try {
      await this.change((api, me) => api.orderPhotos(me, now, stillCents(now.length)));
    } catch (e) {
      this.halt(e);
      // Pudo quedar pedido aunque la respuesta no llegara.
      if (!refused(e)) void this.refresh();
    }
  }

  /* ───────── archivos ───────── */

  /** Van numerados desde 1 y nunca cambian de número. */
  portrait(n: number): Promise<Blob> {
    return this.cached(`retrato:${n}`, () => this.api.portrait(this.id, n, this.gone.signal));
  }

  /** La imagen ya revisada de una foto. */
  async file(id: StillId): Promise<Blob> {
    const k = this.kept.peek()[id];
    if (!k) throw new Error(EMPTY);
    return this.cached(`${id}:${k.sha}`, async () => {
      const blob = await (await this.api.file(this.id, fileOf(id), { v: k.sha.slice(0, 12), signal: this.gone.signal })).blob();
      if ((await shaOf(blob)) === k.sha) return blob;
      const { [id]: _, ...rest } = this.kept.peek();
      this.kept.value = rest;
      this.fail(id, EMPTY);
      throw new Error(EMPTY);
    });
  }

  /** Para el escenario: por el nombre que lleva en el paquete. */
  readonly load = (file: string): Promise<Blob> => this.file(STILLS.find((id) => fileOf(id) === file) ?? 'base');

  /** De dónde sale cada una al hacerla a mano. */
  startOf(id: StillId): Promise<Blob> {
    return id === 'base' ? this.portrait(this.project.peek().portraits.chosen ?? 1) : this.file('base');
  }

  private cached(key: string, get: () => Promise<Blob>): Promise<Blob> {
    const hit = this.blobs.get(key);
    if (hit) return hit;
    const made = get();
    this.blobs.set(key, made);
    made.catch(() => this.blobs.delete(key));
    return made;
  }

  private async put(name: string, body: Blob, photo?: StillId): Promise<void> {
    for (let n = 1; ; n++) {
      try {
        return void (await this.api.putFile(this.id, name, body, photo, this.gone.signal));
      } catch (e) {
        if (this.gone.signal.aborted || refused(e) || n === TRIES) throw e;
        await wait(800 * 2 ** n);
      }
    }
  }
  private readonly putKept = (id: StillId, k: Kept, photo?: StillId) => this.put(`${id}.json`, new Blob([JSON.stringify(k)], { type: 'application/json' }), photo);

  /* ───────── revisar ───────── */

  /** Abre el revisor de una vez: si este navegador no puede, se sabe antes de gastar. */
  warm(): void {
    if (missing(this.project.peek()).length) this.openStudio().catch((e: unknown) => this.halt(e));
  }

  private openStudio(): Promise<Studio> {
    this.studio ??= import('../humano/process.ts').then((m) => m.Studio.open()).catch((e: unknown) => {
      this.studio = null;
      console.warn('[rostro] no abrió el revisor', e);
      throw new Incapable(e instanceof Error && ABOUT_BROWSER.test(e.message) ? e.message : 'No se pudo abrir el revisor de fotos. Revise su internet e intente otra vez.');
    });
    return this.studio;
  }

  private async reference(): Promise<Portrait> {
    const poster = await this.file('base');
    return { ...this.kept.peek().base!.portrait!, poster };
  }

  /** Una imagen hecha afuera. */
  bring(id: StillId, image: Blob): void {
    if (!image.type.startsWith('image/')) return this.fail(id, 'Ese archivo no es una imagen. Use PNG, JPG o WebP.');
    if (id === 'base' && locked(this.project.peek())) return this.fail(id, LOCKED);
    this.clear(id);
    this.local.value = new Map(this.local.peek()).set(id, image);
    void this.run();
  }

  /** El retrato escogido, sin pasar por Higgsfield. */
  async asIs(): Promise<void> {
    this.bring('base', await this.startOf('base'));
  }

  private async run(): Promise<void> {
    if (this.running || this.stuck.peek()) return;
    this.running = true;
    try {
      for (let id = this.next(); id && !this.gone.signal.aborted; id = this.next()) await this.handle(id);
    } catch (e) {
      this.halt(e);
    } finally {
      this.running = false;
      this.work.value = null;
    }
  }

  /** Sin la base no hay con qué comparar las demás. */
  private next(): StillId | null {
    const p = this.project.peek();
    const ready = [...this.local.peek().keys(), ...STILLS.filter((id) => stateOf(p, id) === 'hecha' && !this.skips(id, p))];
    return ready.find((id) => id === 'base') ?? (this.kept.peek().base && ready[0]) ?? null;
  }

  private skips(id: StillId, p: HumanProject): boolean {
    return this.skipped.peek().get(id) === (p.photos[id]?.at ?? 0);
  }

  private async handle(id: StillId): Promise<void> {
    const mine = this.local.peek().get(id);
    const step = (phase: Work['phase']) => { this.work.value = { id, phase }; };
    step(mine ? 'revisando' : 'trayendo');
    const base = this.project.peek().photos.base?.at;
    let at = 0;
    let delivered = false;
    // Mientras esperaba su turno, otra persona pudo revisarla, pedirla otra vez o cambiar la base.
    const turn = async (): Promise<boolean> => {
      const p = await this.api.one(this.id);
      const t = p.photos[id];
      let still = !!mine || (t?.state === 'hecha' && (at === 0 || t.at === at));
      if (id !== 'base') still &&= stateOf(p, 'base') === 'lista' && p.photos.base!.at === base;
      else if (mine && locked(p)) {
        still = false;
        this.drop(id, mine);
        this.fail(id, LOCKED);
      }
      at = t?.at ?? 0;
      delivered = t?.state === 'hecha';
      if (!still) this.take(p);
      return still;
    };
    if (!(await turn())) return;
    // Si falla el revisor o la base, la foto no tiene la culpa.
    const [studio, ref] = await Promise.all([this.openStudio(), id === 'base' ? null : this.reference()]);
    try {
      const image = mine ?? (await this.fetchStill(id));
      step('revisando');
      const { blob, ...made } = await review(studio, ref, id, image);
      const kept: Kept = { v: 1, sha: await shaOf(blob), ...made };
      // Otra consola pudo terminarla primero: guardar las dos mezclaría sus archivos.
      if (!(await turn())) return;
      step('guardando');
      // Con la de Higgsfield sin descartar, el servidor sacaría las demás de aquella y no de esta.
      if (mine && id === 'base' && delivered) await this.api.unusable(this.id, id, at, 'Se usó otra imagen.');
      await this.put(fileOf(id), blob);
      await this.putKept(id, kept, id);
      this.version++;
      const p = await this.api.one(this.id);
      if (stateOf(p, id) !== 'lista') throw new ApiError(500, 'sin_guardar', 'La foto no quedó guardada en el servidor. Intente otra vez.');
      this.blobs.set(`${id}:${kept.sha}`, Promise.resolve(blob));
      this.seen.set(id, p.photos[id]!.at ?? 0);
      this.kept.value = { ...this.kept.peek(), [id]: kept };
      if (mine) this.drop(id, mine);
      this.clear(id);
      this.take(p);
    } catch (e) {
      // Lo que el servidor no quiso recibir de una traída de afuera es cosa de esa foto, y las demás siguen.
      const hisOwn = e instanceof Unusable || e instanceof Incapable || (mine && refused(e) && e.status !== 401);
      if (!hisOwn) throw e;
      if (mine) this.drop(id, mine);
      else if (e instanceof Unusable) return this.discard(id, at, e.message);
      else this.skipped.value = new Map(this.skipped.peek()).set(id, at);
      this.fail(id, e.message);
    }
  }

  /** La foto pagada no sirve. Si otra persona ya la resolvió, vale lo que ella hizo. */
  async discard(id: StillId, at: number, why: string): Promise<void> {
    try {
      await this.change((api, me) => api.unusable(me, id, at, why));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) throw e;
      this.take(await this.api.one(this.id));
    }
  }

  private async fetchStill(id: StillId): Promise<Blob> {
    try {
      return await this.api.raw(this.id, id, this.gone.signal);
    } catch (e) {
      // Higgsfield la borró o entregó otra cosa: esperar no la va a traer.
      if (refused(e) && [404, 409, 415].includes(e.status)) throw new Unusable(e.message);
      throw e;
    }
  }

  /** Quitar o devolver una expresión: sin ella se queda con la de siempre. */
  async setOff(id: PhotoId, off: boolean): Promise<void> {
    const k = this.kept.peek()[id];
    if (!k) return;
    const next = { ...k, off };
    await this.putKept(id, next);
    this.kept.value = { ...this.kept.peek(), [id]: next };
  }

  private fail(id: StillId, text: string): void {
    this.trouble.value = { ...this.trouble.peek(), [id]: text };
  }
  private clear(id: StillId): void {
    const { [id]: _, ...rest } = this.trouble.peek();
    this.trouble.value = rest;
  }
  /** Solo si nadie trajo otra imagen mientras tanto. */
  private drop(id: StillId, was: Blob): void {
    if (this.local.peek().get(id) !== was) return;
    const m = new Map(this.local.peek());
    m.delete(id);
    this.local.value = m;
  }

  /* ───────── armarlo ───────── */

  async pack(): Promise<HumanPack> {
    const [{ assemble }, ref] = await Promise.all([import('../humano/process.ts'), this.reference()]);
    const p = this.project.peek();
    const photos: Partial<Record<PhotoId, PackPhoto>> = {};
    for (const [id, k] of Object.entries(this.kept.peek()) as [PhotoId, Kept][]) if (k.photo && !k.off) photos[id] = k.photo;
    return assemble(p.id, p.name, ref, photos);
  }

  /** Lo que ven hoy los tótems, si es este rostro. */
  async live(): Promise<HumanPack | null> {
    const { pack } = await this.api.active();
    return pack?.id === this.id ? pack : null;
  }

  async publish(pack: HumanPack): Promise<void> {
    // El servidor publica el último archivo de cada foto: si otra persona cambió una, iría con las medidas de la anterior.
    const { photos } = await this.api.one(this.id);
    const kept = this.kept.peek();
    const same = (id: StillId) => photos[id]?.state === 'lista' && (photos[id].at ?? 0) === this.seen.get(id);
    if (!same('base') || !Object.entries(pack.photos).every(([id, f]) => same(id as PhotoId) && f === kept[id as PhotoId]?.photo)) {
      throw new ApiError(409, 'cambio_una_foto', 'Alguien más cambió una foto. Véala en el paso Fotos y vuelva a conversar antes de usarlo.');
    }
    await this.change((api, id) => api.publish(id, pack));
  }
}

async function review(studio: Studio, ref: Portrait | null, id: StillId, image: Blob): Promise<{ blob: Blob } & Pick<Kept, 'problems' | 'portrait' | 'photo'>> {
  try {
    if (ref) return await studio.photo(ref, id as PhotoId, image);
    const { poster, ...portrait } = await studio.portrait(image);
    return { blob: poster, problems: [], portrait };
  } catch (e) {
    throw verdict(e);
  }
}
