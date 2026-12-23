import { FACE_POINTS, type HumanPack, PHOTOS } from '@ventanilla/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PACK: HumanPack = {
  v: 2, id: 'lucia', name: 'Lucía', width: 720, height: 1280, poster: 'retrato.webp', eyes: [360, 460], face: [250, 330, 220, 320],
  points: Array.from({ length: FACE_POINTS * 3 }, () => 0), crop: [140, 200, 440, 560],
  photos: Object.fromEntries(PHOTOS.map((id) => [id, { file: `${id}.webp`, points: Array.from({ length: FACE_POINTS * 2 }, () => 0) }])),
};

/** Lo guardado en el navegador, de mentira. Sobrevive entre «reinicios» dentro de una prueba. */
function fakeStore() {
  const kept = new Map<string, Response>();
  return {
    kept,
    caches: {
      open: async () => ({
        match: async (u: string) => kept.get(u)?.clone(),
        put: async (u: string, r: Response) => void kept.set(u, r),
        keys: async () => [...kept.keys()].map((url) => ({ url })),
        delete: async (r: { url: string } | string) => kept.delete(typeof r === 'string' ? r : r.url),
      }),
    },
  };
}
const none = new AbortController().signal;
let routes: Record<string, () => Response | Promise<Response>>;
let asked: string[];
let store: ReturnType<typeof fakeStore>;

/** Arranca de cero, como al recargar la página. */
async function boot(search = '') {
  vi.resetModules();
  vi.stubGlobal('location', new URL(`http://totem.local/totem/${search}`));
  return import('./find.ts');
}
beforeEach(() => {
  routes = {};
  asked = [];
  store = fakeStore();
  vi.stubGlobal('caches', store.caches);
  vi.stubGlobal('fetch', async (u: string) => {
    asked.push(u);
    const r = routes[new URL(u, 'http://totem.local').pathname];
    if (!r) return new Response('no', { status: 404 });
    return r();
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('qué rostro toca', () => {
  it('sin servidor, el que diga el sitio', async () => {
    const { findHuman } = await boot();
    routes['/humanos/activo.json'] = () => Response.json({ id: null });
    expect(await findHuman(null)).toBeNull();
    routes['/humanos/activo.json'] = () => Response.json({ id: 'lucia' });
    routes['/humanos/lucia/humano.json'] = () => Response.json(PACK);
    expect((await findHuman(null))?.pack.id).toBe('lucia');
  });

  it('un paquete roto o que no está deja a Lucía en 3D, sin fallar', async () => {
    const { findHuman } = await boot('?humano=lucia');
    expect(await findHuman(null)).toBeNull();
    routes['/humanos/lucia/humano.json'] = () => new Response('<html>');
    expect(await findHuman(null)).toBeNull();
    routes['/humanos/lucia/humano.json'] = () => Response.json({ ...PACK, photos: {} });
    expect(await findHuman(null)).toBeNull();
  });

  it('con servidor manda el servidor, también cuando dice que ninguno', async () => {
    const { findHuman } = await boot();
    routes['/humanos/activo.json'] = () => Response.json({ id: 'lucia' });
    routes['/humanos/lucia/humano.json'] = () => Response.json(PACK);
    routes['/api/humanos/activo'] = () => Response.json({ pack: null });
    expect(await findHuman('llave')).toBeNull();
    routes['/api/humanos/activo'] = () => Response.json({ pack: PACK, version: 3 });
    expect((await findHuman('llave'))?.key).toBe('/api/humanos/lucia/archivos/@3');
  });

  it('si al encender no hay red, usa el último que dijo el servidor', async () => {
    routes['/api/humanos/activo'] = () => Response.json({ pack: PACK, version: 3 });
    await (await boot()).findHuman('llave');
    const again = await boot();
    routes['/api/humanos/activo'] = () => Promise.reject(new TypeError('sin red'));
    expect((await again.findHuman('llave'))?.key).toBe('/api/humanos/lucia/archivos/@3');
    // Pero quien pregunta más tarde sí se entera de que no hubo respuesta.
    await expect(again.askServer('llave')).rejects.toThrow('sin red');
  });

  it('?humano= solo acepta carpetas de este sitio', async () => {
    const { askedId } = await boot();
    const here = 'https://ejemplo.hn/ventanilla/totem/';
    const id = (v: string) => askedId(v, '/ventanilla/', here);
    expect(id('ensayo')).toBe('ensayo');
    expect(id('/ventanilla/humanos/ensayo/')).toBe('ensayo');
    expect(id('https://ejemplo.hn/ventanilla/humanos/ensayo/humano.json')).toBe('ensayo');
    for (const bad of ['https://otro.hn/ventanilla/humanos/ensayo/', '//otro.hn/ventanilla/humanos/x/', '/otra/humanos/ensayo/', '/ventanilla/humanos/../secreto/', '/ventanilla/humanos/', 'data:,x', '../x', '']) expect(id(bad), bad).toBeNull();
  });
});

describe('los archivos', () => {
  const file = '/api/humanos/lucia/archivos/a.webp';

  it('se bajan una vez por versión y sobreviven a un reinicio', async () => {
    routes[file] = () => new Response('foto');
    const load = async (version: string) => {
      const h = (await boot()).human(PACK, '/api/humanos/lucia/archivos/', version, 'llave');
      return (await h.load('a.webp', none)).text();
    };
    expect(await load('1')).toBe('foto');
    expect(await load('1')).toBe('foto');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('?v=1');
    await load('2');
    expect(asked).toHaveLength(2);
  });

  it('un archivo que falla no se guarda', async () => {
    const h = (await boot()).human(PACK, '/api/humanos/lucia/archivos/', '1', 'llave');
    await expect(h.load('a.webp', none)).rejects.toThrow('404');
    expect(store.kept.size).toBe(0);
  });

  it('la página de un wifi que pide registrarse no pasa por una foto', async () => {
    routes[file] = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
    const h = (await boot()).human(PACK, '/api/humanos/lucia/archivos/', '1', 'llave');
    await expect(h.load('a.webp', none)).rejects.toThrow('a.webp');
    expect(store.kept.size).toBe(0);
  });

  it('si lo guardado no abre, se baja otra vez, pero una sola', async () => {
    routes[file] = () => new Response('foto dañada');
    const { human } = await boot();
    const start = async () => {
      const h = human(PACK, '/api/humanos/lucia/archivos/', '1', 'llave');
      await h.load('a.webp', none);
      h.failed!();
      await new Promise((r) => setTimeout(r));
    };
    await start();
    expect(store.kept.size).toBe(0);
    await start();
    await start();
    expect(asked).toHaveLength(2);
  });

  it('si lo que falló fue la red, lo que sí bajó se conserva', async () => {
    routes[file] = () => new Response('foto');
    const h = (await boot()).human(PACK, '/api/humanos/lucia/archivos/', '1', 'llave');
    await h.load('a.webp', none);
    await expect(h.load('piensa.webp', none)).rejects.toThrow('404');
    h.failed!();
    await new Promise((r) => setTimeout(r));
    expect(store.kept.size).toBe(1);
  });

  it('al terminar de cargar se borra lo de versiones viejas y se recuerda el activo', async () => {
    routes['/api/humanos/activo'] = () => Response.json({ pack: PACK, version: 2 });
    routes[file] = () => new Response('foto');
    const { human, askServer } = await boot();
    await human(PACK, '/api/humanos/lucia/archivos/', '1', 'llave').load('a.webp', none);
    const now = (await askServer('llave'))!;
    await now.load('a.webp', none);
    now.loaded!();
    await vi.waitFor(() => expect([...store.kept.keys()].map((u) => u.replace('http://totem.local', '')).sort()).toEqual([`${file}?v=2`, '/humanos/ultimo']));
  });
});
