/*
 * Guarda el sitio en el teléfono: abre al instante, gasta menos datos y sigue abriendo sin red.
 * `src/pwa/plugin.ts` le pone los datos de cada versión y lo publica como `sw.js`.
 *
 * Nunca deja una versión vieja: la página se busca siempre primero en internet, y lo demás lleva
 * en el nombre, o en la lista de abajo, la huella de su contenido.
 */
const { base, version, shell, assets, files } = __DATOS__;

const PAGES = 'ventanilla-paginas';
const KEPT = 'ventanilla-archivos';
const LIST = 'lista-de-archivos';
/** Con mala señal no se espera más que esto si ya hay una copia. */
const PATIENCE = 3000;

/** Bajo qué nombre se guarda un archivo del sitio. `null`: de ese no se guarda copia. */
const keyOf = (path) => (assets.includes(path) ? path : files[path] ? `${path}?h=${files[path]}` : null);
const MINE = [...assets, ...Object.keys(files).map(keyOf)].map((k) => new URL(base + k, location.href).href);

/** Un wifi que pide registrarse contesta «200» con su propia página: eso no se guarda. */
const good = (r, path) => r.ok && r.type === 'basic' && !r.redirected && (!r.headers.get('content-type')?.startsWith('text/html') || path === '' || path.endsWith('/'));

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const [pages, kept] = await Promise.all([caches.open(PAGES), caches.open(KEPT)]);
      await Promise.all(
        shell.map(async (path) => {
          const page = path.endsWith('/');
          const key = base + (page ? path : keyOf(path));
          if (!page && (await kept.match(key))) return;
          const r = await fetch(base + path, { cache: page ? 'reload' : 'default' });
          if (!good(r, path)) throw new Error(`${path}: ${r.status}`);
          await (page ? pages : kept).put(key, r);
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const kept = await caches.open(KEPT);
      // Una pestaña abierta desde antes todavía puede pedir algo de la versión anterior: esa se conserva, las demás no.
      const before = (await (await kept.match(base + LIST))?.json()) ?? { version, urls: [] };
      const keep = new Set([...MINE, ...before.urls]);
      for (const old of await kept.keys()) if (!keep.has(old.url)) await kept.delete(old);
      if (before.version !== version || !before.urls.length) await kept.put(base + LIST, Response.json({ version, urls: MINE }));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(base) || request.headers.has('range')) return;
  const path = url.pathname.slice(base.length);
  if (request.mode === 'navigate') return void e.respondWith(page(e, path));
  // Con consulta lleva su propia versión. Y la página que pregunta si hay otra (`lib/fresco.ts`) no está en la lista:
  // en las dos solo vale lo que diga internet.
  const key = url.search ? null : keyOf(path);
  if (key) e.respondWith(file(e, path, base + key));
});

async function page(e, path) {
  const pages = await caches.open(PAGES);
  // Sin la consulta: `totem/?demo&solo=dia` y `totem/` son la misma página.
  const mine = await pages.match(base + path);
  const net = fetch(e.request).then((r) => {
    if (good(r, path)) e.waitUntil(pages.put(base + path, r.clone()));
    return r;
  });
  if (!mine) return net;
  e.waitUntil(net.catch(() => undefined));
  return Promise.race([net.catch(() => mine), new Promise((ok) => setTimeout(ok, PATIENCE, mine))]);
}

async function file(e, path, key) {
  const kept = await caches.open(KEPT);
  const mine = await kept.match(key);
  // Lo que lleva su huella en el nombre nunca cambia. Lo demás, si la página lo pide fresco, se busca primero.
  if (mine && (key === base + path || e.request.cache === 'default' || e.request.cache === 'force-cache')) return mine;
  try {
    const r = await fetch(e.request);
    if (good(r, path)) e.waitUntil(kept.put(key, r.clone()).catch(() => undefined));
    return r;
  } catch (x) {
    if (mine) return mine;
    throw x;
  }
}
