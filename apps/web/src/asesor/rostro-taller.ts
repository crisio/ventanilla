import { batch, computed, signal } from '@preact/signals';
import { stillCents, STILLS, type HumanPack, type HumanProject, type PackPhoto, type PhotoId, type StillId } from '@ventanilla/core';
import type { Portrait, Studio } from '../humano/process.ts';
import { ApiError } from '../lib/config.ts';
import { savesWebp } from './rostro-imagen.ts';
import { ABOUT_BROWSER, ESSENTIAL, locked, missing, stateOf, waitingOutside, whoseFault, type Work } from './rostro-words.ts';
import { humans, words, type Humans, type PhotoUpdate, type Seen } from './session.ts';

/**
 * Trabaja un rostro mientras su pantalla está abierta: pregunta cómo va lo pedido, trae cada foto, la
 * revisa aquí mismo y la guarda. Todo lo que importa queda en el servidor, así que cerrar a medias no
 * pierde nada: al volver sigue con lo que falte.
 */

/** Lo que se guarda junto a cada foto, en `<foto>.json`: con esto se arma el rostro sin volver a buscarle la cara. */
export interface Kept {
  v: 1;
  /** De la imagen. Si no coincide, alguien la cambió después de bajar esto. */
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
export const refused = (e: unknown): e is ApiError => e instanceof ApiError && e.status < 500 && e.status !== 429;

const POLL_MS = 6000;
const AGAIN_MS = 20_000;
const TRIES = 4;
/** Nunca invita a pedirla otra vez: casi siempre basta con volver a leerla. */
const EMPTY = 'No se pudo leer lo guardado de esta foto. Recargue la página antes de cambiarla.';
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
  /** El `at` de cada una que se bajó. */
  private readonly seen = new Map<StillId, number>();
  private loading: Promise<unknown> = Promise.resolve();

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
    this.take(p);
  }
  private readonly one = () => this.api.one(this.id, this.gone.signal);

  async refresh(): Promise<void> {
    const mine = this.version;
    try {
      const p = await this.one();
      this.misses = 0;
      this.offline.value = false;
      if (mine === this.version) return this.take(p);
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
    // Si lo que falla es el navegador, se vuelve a decir antes de ofrecer que se pague.
    this.warm();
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
    // Cerrada la página ya no se pide ni se revisa nada más.
    if (this.gone.signal.aborted) return;
    batch(() => {
      this.project.value = p;
      const trouble = { ...this.trouble.peek() };
      const kept = { ...this.kept.peek() };
      for (const id of STILLS) {
        const t = p.photos[id];
        if (t?.state === 'lista' && (t.at ?? 0) === this.seen.get(id)) continue;
        // La que va otra vez en camino, o que ya es otra, deja de tener problema.
        if (this.seen.has(id) || t?.state === 'pedida' || (t?.state === 'hecha' && !this.skips(id, p))) delete trouble[id];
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

  /** Termina cuando llegan todas, también las que ya venían en camino. */
  private loadKept(): Promise<unknown> {
    const p = this.project.peek();
    const mine = STILLS.map(async (id) => {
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
    });
    return (this.loading = Promise.all([this.loading, ...mine]).then(() => { void this.run(); }));
  }

  /* ───────── pedir a Higgsfield ───────── */

  /** La base va sola y primero. Lo demás que la persona confirmó se pide apenas la base quede guardada. */
  async order(list: readonly StillId[]): Promise<void> {
    const now = list.includes('base') ? (['base'] as const) : list;
    this.rest.value = now === list ? [] : list.filter((id) => id !== 'base');
    try {
      await this.pay(now);
    } catch (e) {
      this.rest.value = [];
      throw e;
    }
  }
  /** Dice qué se estaba viendo de cada una: si esta pantalla quedó vieja, el servidor no pide nada. */
  private pay(list: readonly StillId[]): Promise<void> {
    const { photos } = this.project.peek();
    const seen: Seen = Object.fromEntries(list.map((id) => [id, photos[id]?.at]));
    return this.change((api, me) => api.orderPhotos(me, list, stillCents(list.length), seen));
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
      await this.pay(now);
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
      // Otra persona la cambió después de bajar sus datos: hay que traer los nuevos.
      const { [id]: _, ...rest } = this.kept.peek();
      this.kept.value = rest;
      this.fail(id, EMPTY);
      void this.refresh();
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

  /** Si se pierde la respuesta se manda otra vez: el servidor reconoce lo que ya guardó. */
  private async save(id: StillId, data: Kept, u: Omit<PhotoUpdate, 'data'>): Promise<void> {
    for (let n = 1; ; n++) {
      try {
        return await this.change(async (api, me) => {
          const p = await api.savePhoto(me, id, { ...u, data }, this.gone.signal);
          if (u.image) this.blobs.set(`${id}:${data.sha}`, Promise.resolve(u.image));
          this.seen.set(id, p.photos[id]?.at ?? 0);
          this.kept.value = { ...this.kept.peek(), [id]: data };
          return p;
        });
      } catch (e) {
        if (this.gone.signal.aborted || refused(e) || n === TRIES) throw e;
        await wait(800 * 2 ** n);
      }
    }
  }

  /* ───────── revisar ───────── */

  /** Si este navegador no puede, se sabe antes de gastar, también al repetir. El revisor pesa: solo se abre si falta algo. */
  warm(): void {
    (missing(this.project.peek()).length ? this.openStudio() : this.canSave()).catch((e: unknown) => this.halt(e));
  }

  private async canSave(): Promise<void> {
    if (!(await savesWebp())) throw new Incapable('Este navegador no puede guardar las fotos. Abra esta página en una computadora, con Chrome o Edge.');
  }

  private openStudio(): Promise<Studio> {
    this.studio ??= (async () => {
      await this.canSave();
      return (await import('../humano/process.ts')).Studio.open();
    })().catch((e: unknown) => {
      this.studio = null;
      console.warn('[rostro] no abrió el revisor', e);
      throw e instanceof Incapable ? e : new Incapable(e instanceof Error && ABOUT_BROWSER.test(e.message) ? e.message : 'No se pudo abrir el revisor de fotos. Revise su internet e intente otra vez.');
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
    // La que trae la persona ya no hay que pagarla.
    this.rest.value = this.rest.peek().filter((x) => x !== id);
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

  /** Sin la base no hay con qué comparar las demás. Una traída de afuera espera si Higgsfield todavía está haciendo esa. */
  private next(): StillId | null {
    const p = this.project.peek();
    const ready = [...[...this.local.peek().keys()].filter((id) => stateOf(p, id) !== 'pedida'), ...STILLS.filter((id) => stateOf(p, id) === 'hecha' && !this.skips(id, p))];
    return ready.find((id) => id === 'base') ?? (this.kept.peek().base && ready[0]) ?? null;
  }

  private skips(id: StillId, p: HumanProject): boolean {
    return this.skipped.peek().get(id) === (p.photos[id]?.at ?? 0);
  }

  private async handle(id: StillId): Promise<void> {
    const mine = this.local.peek().get(id);
    const step = (phase: Work['phase']) => { this.work.value = { id, phase }; };
    step(mine ? 'revisando' : 'trayendo');
    // De dónde sale, según lo que se está viendo: si cambia de aquí a guardarla, el servidor no la recibe.
    const base = this.seen.get('base');
    const from = id === 'base' ? this.project.peek().portraits.chosen : base;
    // Mientras esperaba su turno, otra persona pudo revisarla, pedirla otra vez o cambiar la base.
    const p = await this.one();
    const { state, at } = p.photos[id] ?? {};
    if ((mine ? state === 'pedida' : state !== 'hecha') || (id !== 'base' && p.photos.base?.at !== base)) return this.take(p);
    if (mine && id === 'base' && locked(p)) {
      this.take(p);
      this.drop(id, mine);
      return this.fail(id, LOCKED);
    }
    // Si falla el revisor o la base, la foto no tiene la culpa.
    const [studio, ref] = await Promise.all([this.openStudio(), id === 'base' ? null : this.reference()]);
    try {
      const image = mine ?? (await this.fetchStill(id));
      step('revisando');
      const { blob, ...made } = await review(studio, ref, id, image);
      step('guardando');
      await this.save(id, { v: 1, sha: await shaOf(blob), ...made }, { image: blob, at, from, own: !!mine });
      if (mine) this.drop(id, mine);
      this.clear(id);
    } catch (e) {
      // Lo que el servidor no quiso recibir de una traída de afuera es cosa de esa foto, y las demás siguen.
      const changed = e instanceof ApiError && e.status === 409;
      if (!(e instanceof Unusable || e instanceof Incapable || changed || (mine && refused(e) && e.status !== 401))) throw e;
      if (changed) this.take(await this.one());
      if (mine) {
        // La pidieron mientras se revisaba: se usa la de la persona apenas termine aquella.
        if (stateOf(this.project.peek(), id) === 'pedida') return;
        this.drop(id, mine);
      } else if (e instanceof Unusable) return this.discard(id, at ?? 0, e.message);
      else if (e instanceof Incapable) this.skipped.value = new Map(this.skipped.peek()).set(id, at ?? 0);
      else return;
      this.fail(id, e.message);
    }
  }

  /** La foto pagada no sirve. Si otra persona ya la resolvió, vale lo que ella hizo. */
  async discard(id: StillId, at: number, why: string): Promise<void> {
    try {
      await this.change((api, me) => api.unusable(me, id, at, why));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) throw e;
      this.take(await this.one());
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
    if (k) await this.save(id, { ...k, off }, { at: this.seen.get(id), from: this.seen.get('base') });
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
    await this.loadKept();
    const p = this.project.peek();
    // Armado con lo que haya, saldría a los tótems alguien que nunca sonríe.
    const late = STILLS.find((id) => stateOf(p, id) === 'lista' && !this.kept.peek()[id]);
    if (late) throw new Error(this.trouble.peek()[late] ?? 'Todavía se están trayendo sus fotos. Intente otra vez en un momento.');
    const [{ assemble }, ref] = await Promise.all([import('../humano/process.ts'), this.reference()]);
    const photos: Partial<Record<PhotoId, PackPhoto>> = {};
    for (const [id, k] of Object.entries(this.kept.peek()) as [PhotoId, Kept][]) if (k.photo && !k.off) photos[id] = k.photo;
    return assemble(p.id, p.name, ref, photos);
  }

  /** Lo que ven hoy los tótems, si es este rostro. */
  async live(): Promise<HumanPack | null> {
    const { pack } = await this.api.active();
    return pack?.id === this.id ? pack : null;
  }

  /** Si el paquete lleva las mismas fotos que hay ahora. Con una repetida o recién llegada, ya no. */
  current(pack: HumanPack): boolean {
    return (Object.entries(this.kept.value) as [StillId, Kept][]).every(([id, k]) => id === 'base' || JSON.stringify(pack.photos[id]) === JSON.stringify(k.off ? undefined : k.photo));
  }

  async publish(pack: HumanPack): Promise<void> {
    const kept = this.kept.peek();
    if (!this.current(pack) || !Object.keys(pack.photos).every((id) => kept[id as StillId])) throw new ApiError(409, 'cambio_una_foto', 'Una foto cambió mientras conversaba. Véala en el paso Fotos y vuelva a conversar antes de usarlo.');
    // El servidor lo compara al guardar: el paquete nunca sale con los puntos de otra imagen, ni sin una que ya estaba lista.
    const seen: Seen = Object.fromEntries((Object.keys(kept) as StillId[]).map((id) => [id, this.seen.get(id)]));
    await this.change((api, id) => api.publish(id, pack, seen));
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
