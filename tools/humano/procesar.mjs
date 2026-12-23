/**
 * De la foto base y sus 12 fotos al paquete que usa el tótem, con el mismo código de la consola.
 *
 *   node tools/humano/procesar.mjs <carpeta> --id rosa --nombre Rosa [--activo] [--salida carpeta]
 *   node tools/humano/procesar.mjs --recetas [persona.json]
 *
 * La carpeta trae `base.png` (o .jpg, .webp) y cada foto con su nombre: `a.png`, `cerrados.png`…
 * El paquete queda en apps/web/public/humanos/<id>/, o donde diga --salida. Con --activo es el que
 * muestra la demostración; un tótem con servidor muestra el que se escoja en la consola.
 *
 * --recetas imprime los textos para hacerlas a mano. El JSON describe a la persona: name, gender
 * (mujer u hombre), age, look, clothes y wall. Lo que falte sale de Lucía.
 *
 * Usa Playwright, que no es dependencia del proyecto. Si no está instalado en el repo, se le indica
 * dónde: PLAYWRIGHT=/ruta/a/playwright/index.js
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BY_HAND, DEFAULT_PERSONA, FRAME, HAND_CREDITS, isStillId, MODELS, PACK_FILE, packFiles, PHOTO_LIST, PHOTOS, portraitPrompt, readPack, readPersona, stillPrompt, STILLS,
} from '../../packages/core/src/humano.ts';
import { openBrowser } from './imagenes.mjs';

const root = resolve(import.meta.dirname, '../..');
const site = join(root, 'apps/web/public/humanos');
const USE = `Uso: node tools/humano/procesar.mjs <carpeta> --id rosa --nombre Rosa [--activo] [--salida carpeta]
     node tools/humano/procesar.mjs --recetas [persona.json]`;

/** Lo que tiene que arreglar quien lo corre: se dice sin el rastro del programa. */
class Stop extends Error {}
const stop = (text) => { throw new Stop(text); };

try {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: { id: { type: 'string' }, nombre: { type: 'string' }, salida: { type: 'string' }, activo: { type: 'boolean' }, recetas: { type: 'boolean' } },
    });
  } catch {
    stop(USE);
  }
  const { values: opt, positionals } = args;
  if (opt.recetas) recipes(positionals[0]);
  else await build(positionals, opt);
} catch (e) {
  console.error(e instanceof Stop ? e.message : e);
  process.exitCode = 1;
}

/* ─────────────── recetas ─────────────── */

function recipes(file) {
  let raw = {};
  if (file) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      stop(`No se pudo leer ${file}: ${e.message}`);
    }
    const unknown = Object.keys(raw ?? {}).filter((k) => !(k in DEFAULT_PERSONA));
    if (unknown.length) stop(`${file} trae campos que no existen: ${unknown.join(', ')}. Son: ${Object.keys(DEFAULT_PERSONA).join(', ')}.`);
  }
  const { persona, wrong } = readPersona(raw);
  if (wrong.length) stop(`No sirve lo escrito en: ${wrong.join(', ')}. La edad es un entero de 22 a 70, gender es "mujer" u "hombre", y los textos son cortos.`);
  const show = (title, text) => console.log(`\n── ${title}\n${text}`);
  console.log(`${persona.name}. Todo en vertical ${FRAME.aspect}. Hecho a mano gasta unos ${HAND_CREDITS} créditos.`);
  show(`Retrato. ${BY_HAND.portrait.name}, desde cero: haga ${MODELS.portrait.batch} y escoja uno`, portraitPrompt(persona));
  show(`base. ${BY_HAND.edit.name}, con el retrato escogido como imagen`, stillPrompt(persona, 'base'));
  for (const p of PHOTO_LIST) show(`${p.id} (${p.title}${p.essential ? ', indispensable' : ''}). ${BY_HAND.edit.name}, con «base» como imagen`, stillPrompt(persona, p.id));
}

/* ─────────────── el paquete ─────────────── */

function photosIn(dir) {
  let all;
  try {
    all = readdirSync(dir);
  } catch {
    stop(`No se puede abrir la carpeta ${dir}.`);
  }
  const found = {};
  const strange = [];
  for (const file of all) {
    const [, id] = /^(.+)\.(?:png|jpe?g|webp)$/i.exec(file) ?? [];
    if (id === undefined) continue;
    if (!isStillId(id)) strange.push(file);
    else if (found[id]) stop(`«${id}» está dos veces: ${found[id]} y ${file}. Deje solo una.`);
    else found[id] = file;
  }
  if (strange.length) console.log(`No se usan, porque su nombre no es el de ninguna foto: ${strange.join(', ')}.`);
  if (!found.base) stop(`Falta la foto base en ${dir}: base.png, .jpg o .webp. Los nombres: ${STILLS.join(', ')}.`);
  return found;
}

async function build([folder, ...more], { id, nombre: name, salida, activo }) {
  if (!folder || more.length || !id || !name) stop(USE);
  if (!/^[\w-]{1,64}$/.test(id)) stop('--id lleva solo letras sin tilde, números y guiones, hasta 64.');
  if (name.length > 80) stop('--nombre lleva hasta 80 letras.');
  if (activo && salida) stop('--activo es para un paquete del sitio: quite --salida.');
  const dir = resolve(folder);
  const out = resolve(salida ?? join(site, id));
  if (out === dir) stop('El paquete no puede quedar encima de las fotos: escoja otra carpeta en --salida.');
  const found = photosIn(dir);

  const { createServer } = await import('vite');
  const browser = await openBrowser().catch((e) => stop(e.message));
  const say = (what, state, text = '') => console.log(`  ${what.padEnd(11)} ${state.padEnd(9)} ${text}`.trimEnd());
  const files = new Map();
  const doubtful = [];
  let server;
  let pack;
  try {
    server = await createServer({
      configFile: join(root, 'apps/web/vite.config.ts'),
      // Aparte de la caché de `npm run dev`, para no estorbarse.
      cacheDir: join(tmpdir(), 'ventanilla-humano'),
      server: { port: 5190, strictPort: false, hmr: false, watch: null, forwardConsole: false },
      logLevel: 'error',
    });
    await server.listen();
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(e.message));
    await page.route('**/fotos/*', (r) => r.fulfill({ path: join(dir, found[new URL(r.request().url()).pathname.split('/').pop()]) }));
    await page.route('**/taller', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Taller</title>' }));
    await page.goto(`${server.resolvedUrls.local[0]}taller`);
    await page.evaluate(prepare);

    const portrait = await page.evaluate(() => window.taller.portrait());
    if (portrait.error) stop(`  base        NO SIRVE  ${portrait.error}\nSin la base no se puede revisar ninguna otra.`);
    files.set('retrato.webp', portrait.data);
    say('base', 'bien');
    for (const photo of PHOTOS) {
      if (!found[photo]) {
        say(photo, 'FALTA');
        continue;
      }
      const r = await page.evaluate((p) => window.taller.photo(p), photo);
      if (r.error) {
        say(photo, 'NO SIRVE', r.error);
        continue;
      }
      files.set(r.file, r.data);
      if (r.problems.length) doubtful.push(photo);
      say(photo, r.problems.length ? 'REVISAR' : 'bien', r.problems.join(' '));
    }
    pack = await page.evaluate(([i, n]) => window.taller.pack(i, n), [id, name]);
  } finally {
    await browser.close();
    await server?.close();
  }

  const missing = PHOTO_LIST.filter((p) => p.essential && !pack.photos[p.id]).map((p) => p.id);
  if (missing.length) stop(`\nNo se guardó nada. Sin estas no habla ni parpadea: ${missing.join(', ')}.`);
  if (!readPack(pack)) stop('\nNo se guardó nada: el paquete no cuadra con el formato.');
  mkdirSync(out, { recursive: true });
  for (const [file, data] of files) writeFileSync(join(out, file), Buffer.from(data, 'base64'));
  const json = JSON.stringify(pack);
  writeFileSync(join(out, PACK_FILE), json);
  // Las de la vez anterior que ahora no sirvieron.
  for (const photo of PHOTOS) if (!pack.photos[photo]) rmSync(join(out, `${photo}.webp`), { force: true });
  const weight = packFiles(pack).reduce((n, f) => n + Buffer.byteLength(files.get(f), 'base64'), json.length);
  const less = PHOTOS.length - Object.keys(pack.photos).length;
  console.log(`\nPaquete en ${out}: ${(weight / 1048576).toFixed(1)} MB${less ? `, sin ${less} de las ${PHOTOS.length} fotos: esas expresiones no se verán` : ''}.`);
  if (doubtful.length) console.log(`Quedaron con reparos; véalas antes de usarlo, o repítalas: ${doubtful.join(', ')}.`);
  if (activo) writeFileSync(join(site, 'activo.json'), `{ "id": "${id}" }\n`);
  if (!salida) console.log(activo ? 'Es el que muestra la demostración.' : `Se ve en /totem/?humano=${id}`);
}

/** Corre dentro de la página, con el mismo código que usa la consola. */
async function prepare() {
  const { assemble, Studio } = await import('/src/humano/process.ts');
  const studio = await Studio.open();
  const get = async (id) => (await fetch(`/fotos/${id}`)).blob();
  const base64 = (blob) => new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.readAsDataURL(blob);
  });
  const attempt = (work) => work().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  let ref = null;
  const photos = {};
  window.taller = {
    portrait: () => attempt(async () => {
      ref = await studio.portrait(await get('base'));
      return { data: await base64(ref.poster) };
    }),
    photo: (id) => attempt(async () => {
      const { photo, blob, problems } = await studio.photo(ref, id, await get(id));
      photos[id] = photo;
      return { file: photo.file, problems, data: await base64(blob) };
    }),
    pack: (id, name) => assemble(id, name, ref, photos),
  };
}
