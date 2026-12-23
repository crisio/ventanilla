/**
 * Qué rostro realista toca mostrar y de dónde salen sus archivos.
 *
 * Se guardan en el navegador para que un tótem que se reinicia no los
 * vuelva a bajar, y para que arranque con su cara de siempre aunque no haya red.
 */
import { type HumanPack, PACK_FILE, packFiles, readPack } from '@ventanilla/core';
import { API_URL, BASE } from '../lib/config.ts';

/** Lo que hace falta para darle vida: el paquete y de dónde leer sus archivos. */
export interface HumanSource {
  pack: HumanPack;
  load(name: string, signal: AbortSignal): Promise<Blob>;
  /** Se llama cuando ya cargó entero. */
  loaded?(): void;
  /** Se llama cuando sus archivos llegaron, pero no se pudieron abrir. */
  failed?(): void;
}
export interface Human extends HumanSource {
  /** Cambia si cambia el rostro o cualquiera de sus archivos. */
  key: string;
}

const STORE = 'ventanilla-humanos';
const ID = /^[\w-]{1,64}$/;
const FILE_TIMEOUT = 90_000;
const ASK_TIMEOUT = 5000;

/** Solo existe con https o en este mismo equipo; sin él todo funciona, pero se baja cada vez. */
const store = async (): Promise<Cache | null> => ('caches' in globalThis ? caches.open(STORE).catch(() => null) : null);

/** De los que ya se bajó todo otra vez. Un equipo que no puede con ellos no va a estarlos bajando el día entero. */
const again = new Set<string>();

/** `where`: carpeta con `/` al final. */
export function human(pack: HumanPack, where: string, version: string, token: string | null): Human {
  const url = (name: string) => new URL(`${where}${name}?v=${version}`, location.href).href;
  const key = `${where}@${version}`;
  let cut = false;
  const download = async (name: string, signal: AbortSignal): Promise<Blob> => {
    const r = await fetch(url(name), {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.any([signal, AbortSignal.timeout(FILE_TIMEOUT)]),
    });
    // Un wifi que pide registrarse contesta «200» con su propia página: eso no se guarda como si fuera la foto.
    if (!r.ok || r.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${name}: ${r.status}`);
    return r.blob();
  };
  return {
    pack,
    key,
    async load(name, signal) {
      const kept = await store();
      const hit = await kept?.match(url(name));
      if (hit) return hit.blob();
      const blob = await download(name, signal).catch((e: unknown) => {
        cut = true;
        throw e;
      });
      // Sin espacio en disco se sigue igual, solo que la próxima vez se baja de nuevo.
      await kept?.put(url(name), new Response(blob)).catch(() => undefined);
      return blob;
    },
    /** Si lo guardado se dañó, sin esto fallaría igual en cada arranque hasta que alguien publique otra versión. */
    failed() {
      if (cut || again.has(key)) return;
      again.add(key);
      void store()
        .then((kept) => Promise.all(packFiles(pack).map((f) => kept?.delete(url(f)))))
        .catch(() => undefined);
    },
    /** Ya no hacen falta los otros rostros ni las versiones viejas. */
    loaded() {
      const mine = new Set([...packFiles(pack).map(url), LAST()]);
      void store()
        .then(async (kept) => {
          for (const old of (await kept?.keys()) ?? []) if (!mine.has(old.url)) await kept!.delete(old);
        })
        .catch(() => undefined);
    },
  };
}

/* ─────────────── el que diga el servidor ─────────────── */

const LAST = () => new URL(`${BASE}humanos/ultimo`, location.href).href;

const fromServer = (answer: unknown, token: string): Human | null => {
  const { pack: raw, version } = (answer ?? {}) as { pack?: unknown; version?: unknown };
  const pack = readPack(raw);
  return pack && human(pack, `${API_URL}/api/humanos/${pack.id}/archivos/`, String(Number(version) || 0), token);
};

/** El activo, o `null` si los tótems llevan a Lucía en 3D. Falla si el servidor no contesta. */
export async function askServer(token: string): Promise<Human | null> {
  const r = await fetch(`${API_URL}/api/humanos/activo`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ASK_TIMEOUT) });
  if (!r.ok) throw new Error(`rostro activo: ${r.status}`);
  const text = await r.text();
  const found = fromServer(JSON.parse(text), token);
  await (await store())?.put(LAST(), new Response(text)).catch(() => undefined);
  return found;
}

async function remembered(token: string): Promise<Human | null> {
  const last = await (await store())?.match(LAST());
  return last ? fromServer(await last.json(), token) : null;
}

/* ─────────────── el que venga con el sitio ─────────────── */

const fingerprint = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};

async function fromSite(id: string): Promise<Human | null> {
  const where = `${BASE}humanos/${id}/`;
  const r = await fetch(where + PACK_FILE, { cache: 'no-cache', signal: AbortSignal.timeout(ASK_TIMEOUT) });
  if (!r.ok) throw new Error(`${PACK_FILE}: ${r.status}`);
  const text = await r.text();
  const pack = readPack(JSON.parse(text));
  if (!pack) throw new Error(`El paquete «${id}» no cuadra con el formato.`);
  return human(pack, where, fingerprint(text), null);
}

/** Otra persona que sale un momento: no desplaza a quien atiende de lo guardado en el equipo. */
export async function siteGuest(id: string): Promise<HumanSource> {
  const { pack } = (await fromSite(id))!;
  return {
    pack,
    async load(name, signal) {
      const r = await fetch(`${BASE}humanos/${id}/${name}`, { signal });
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.blob();
    },
  };
}

async function siteChoice(): Promise<Human | null> {
  const r = await fetch(`${BASE}humanos/activo.json`, { cache: 'no-cache', signal: AbortSignal.timeout(ASK_TIMEOUT) });
  if (!r.ok) return null;
  const { id } = (await r.json()) as { id?: unknown };
  return typeof id === 'string' && ID.test(id) ? fromSite(id) : null;
}

/** `?humano=ensayo` o `?humano=/humanos/ensayo/`, para probar. Nunca de otro sitio. */
export function askedId(value: string, base = BASE, here = location.href): string | null {
  if (ID.test(value)) return value;
  const u = URL.parse(value, here);
  const folder = new URL(`${base}humanos/`, here);
  if (!u || u.origin !== folder.origin || !u.pathname.startsWith(folder.pathname)) return null;
  const id = u.pathname.slice(folder.pathname.length).split('/')[0]!;
  return ID.test(id) ? id : null;
}

/* ─────────────── al encender ─────────────── */

/** `null`: atiende Lucía en 3D. Nunca falla: un rostro que no se encuentra no puede dejar el tótem sin nadie. */
export async function findHuman(token: string | null): Promise<Human | null> {
  try {
    const asked = new URLSearchParams(location.search).get('humano');
    if (asked !== null) {
      const id = askedId(asked);
      return id ? await fromSite(id) : null;
    }
    if (!token) return await siteChoice();
    return await askServer(token).catch((e: unknown) => {
      console.warn('[humano] el servidor no contesta; se usa el último que dijo', e);
      return remembered(token);
    });
  } catch (e) {
    console.warn('[humano] no se encontró el rostro; atiende Lucía en 3D', e);
    return null;
  }
}
