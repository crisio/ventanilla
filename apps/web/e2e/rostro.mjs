/**
 * Crear un rostro realista de principio a fin, con el servidor de verdad (Worker y D1 en este
 * equipo) y Higgsfield de mentira: un programa que contesta igual y entrega las fotos de la Lucía
 * que trae el sitio. No sale a internet ni gasta.
 *
 *   npm run e2e:rostro -w @ventanilla/web
 *   CAPTURAS=carpeta   guarda una imagen de cada paso, en escritorio y en teléfono
 *
 * Con llave: cuatro retratos, la base y las otras doce, que se piden solas. Se cierra la página a
 * medias, una foto llega mala y otra dudosa, y se repiten; si la repetida no sirve, queda la anterior.
 * Se conversa, se publica, y un tótem que ya estaba encendido cambia de rostro. Al abrirlo otra vez no
 * sale ningún error, y si se cae la red las fotos vuelven solas. Ni dos clics ni dos consolas pagan dos veces.
 * En un teléfono: si no guarda WebP lo dice antes de cobrar; si se cierra mientras se hace la base, lo
 * demás no se paga sin volver a preguntar.
 * Sin llave: el retrato y las fotos se hacen por fuera y se suben, juntas o arrastradas.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_PERSONA, MODELS, PHOTOS, photoOf, PORTRAIT_CENTS, portraitPrompt, stillCents, stillPrompt, STILLS } from '../../../packages/core/src/humano.ts';
import { fullImages } from '../../../tools/humano/imagenes.mjs';

const web = resolve(import.meta.dirname, '..');
const api = resolve(web, '../api');
let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Falta Playwright: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const [WEB, API, HF] = [5397, 8797, 8796];
const site = `http://localhost:${WEB}`;
const tmp = mkdtempSync(join(tmpdir(), 'ventanilla-rostro-'));
const shots = process.env.CAPTURAS;
if (shots) mkdirSync(shots, { recursive: true });
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);

/* ───────── Higgsfield de mentira ───────── */

const KEY = { id: 'llave-de-ensayo-0042', secret: 'secreto-de-ensayo-0123456789' };
/** Rutas de las imágenes: `base`, una por foto, `retrato-1` a `retrato-4` y `lejos`, con la cabeza de otro tamaño. */
let files;
const orders = [];
/** Las que Higgsfield no termina hasta que se quiten de aquí. */
const held = new Set();
/** Qué imagen entrega la próxima vez que le pidan esa foto. */
const wrong = new Map();
const CDN = 'https://cdn.higgsfield.ai/';
const fake = createServer(async (q, a) => {
  const say = (status, body) => a.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const [, host, ...rest] = new URL(q.url, 'http://x').pathname.split('/');
  const path = rest.join('/');
  if (host === 'cdn') {
    const [, n, image] = /^orden-(\d+)-([\w-]+)\.png$/.exec(path) ?? [];
    if (!orders[n - 1]?.images.includes(image)) return say(404, {});
    const body = readFileSync(files[image]);
    return a.writeHead(200, { 'content-type': 'image/png', 'content-length': body.length }).end(q.method === 'HEAD' ? undefined : body);
  }
  if (q.headers.authorization !== `Key ${KEY.id}:${KEY.secret}`) return say(401, { detail: 'Invalid credentials' });
  const n = Number(/^requests\/orden-(\d+)\/status$/.exec(path)?.[1]);
  if (q.method === 'GET') {
    const o = orders[n - 1];
    if (!o) return say(404, { detail: 'Not found' });
    const base = { request_id: `orden-${n}`, status_url: '', cancel_url: '' };
    if (held.has(o.what) || Date.now() - o.at < 1500) return say(200, { ...base, status: 'in_progress' });
    return say(200, { ...base, status: 'completed', images: o.images.map((i) => ({ url: `${CDN}orden-${n}-${i}.png` })) });
  }
  let text = '';
  for await (const d of q) text += d;
  const { prompt, image_urls: from, batch_size: batch } = JSON.parse(text);
  const what = path === MODELS.portrait.path ? 'retratos' : path === MODELS.edit.path ? STILLS.find((id) => stillPrompt(DEFAULT_PERSONA, id) === prompt) : null;
  if (!what || (what !== 'retratos' && !(from?.length === 1 && from[0].startsWith(CDN)))) return say(422, { detail: [{ loc: ['body'], msg: 'Invalid request' }] });
  const images = what === 'retratos' ? [1, 2, 3, 4].map((i) => `retrato-${i}`) : [wrong.get(what) ?? what];
  wrong.delete(what);
  const id = orders.push({ what, images, from: from?.[0], at: Date.now(), once: q.headers['idempotency-key'], usd: what === 'retratos' ? batch * MODELS.portrait.usdPerImage : MODELS.edit.usdPerImage });
  // Lo que tarda en contestar es cuando un segundo clic podría pagar otra vez.
  await new Promise((ok) => setTimeout(ok, 300));
  say(200, { status: 'queued', request_id: `orden-${id}`, status_url: '', cancel_url: '' });
});
await new Promise((ok) => fake.listen(HF, '127.0.0.1', ok));
const asked = () => orders.map((o) => o.what);

/** Una imagen a partir de otra: más cerca, en espejo o con otra luz. */
async function variant(browser, from, name, { zoom = 1, mirror = false, filter = 'none' }) {
  const page = await browser.newPage();
  const png = await page.evaluate(async ([data, zoom, mirror, filter]) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const g = c.getContext('2d');
    g.filter = filter;
    g.translate(c.width / 2, c.height * 0.36);
    g.scale(mirror ? -zoom : zoom, zoom);
    g.drawImage(img, -c.width / 2, -c.height * 0.36);
    return c.toDataURL('image/png').split(',')[1];
  }, [readFileSync(from, 'base64'), zoom, mirror, filter]);
  await page.close();
  const file = join(tmp, 'imagenes', `${name}.png`);
  writeFileSync(file, Buffer.from(png, 'base64'));
  return file;
}

/* ───────── el sistema ───────── */

const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', VITE_API_URL: `http://localhost:${API}` };
const alive = new Set();
function start(args, cwd, ready) {
  const p = spawn('npx', args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  alive.add(p);
  p.on('exit', () => alive.delete(p));
  let log = '';
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => bad(new Error(`${args[0]} no arrancó:\n${log.slice(-1500)}`)), 40_000);
    const on = (d) => {
      log += d;
      if (!ready.test(log)) return;
      clearTimeout(timer);
      ok();
    };
    p.stdout.on('data', on);
    p.stderr.on('data', on);
  });
}
const state = join(tmp, 'estado');
const problems = [];
let expectNoise = false;
function watch(p, name) {
  p.setDefaultTimeout(30_000);
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    // Sin inteligencia artificial en este equipo, la voz contesta 503 y el tótem usa la del navegador.
    // Y la lista pide la miniatura de un rostro aunque todavía no la tenga.
    if (m.type() === 'error' && !expectNoise && !/XNNPACK|WebGL|voz\/decir|503|retrato\.webp/.test(`${m.location().url} ${m.text()}`)) problems.push(`${name}: ${m.text()}`);
  });
  return p;
}
const PHONE = { width: 390, height: 844 };
/** Las imágenes entran con un fundido: se espera a que terminen. */
async function snap(p, name) {
  if (!shots) return;
  const size = p.viewportSize();
  const take = async (where) => {
    await p.waitForTimeout(700);
    await p.screenshot({ path: join(shots, `${name}${where}.png`) });
  };
  if (size.width < 1000) return take('');
  await take('-escritorio');
  await p.setViewportSize(PHONE);
  await take('-telefono');
  await p.setViewportSize(size);
}

/* ───────── lo que hace una persona en la consola ───────── */

const button = (p, name) => p.getByRole('button', { name });
const slot = (p, id) => p.getByRole('group', { name: id === 'base' ? 'La base' : photoOf(id).title, exact: true });
const says = (p, id, text) => slot(p, id).locator('.foto-estado', { hasText: text }).waitFor({ timeout: 60_000 });
const progress = (p, text) => p.getByText(text).first().waitFor({ timeout: 120_000 });
async function admin(p, tab) {
  if (!(await p.getByRole('tab', { name: tab }).isVisible())) await button(p, /Administrar/).click();
  await p.getByRole('tab', { name: tab }).click();
}
/** Cierra la página de verdad y vuelve a abrir el rostro que estaba a medias. */
async function comeBack(p, name) {
  await p.reload();
  await admin(p, 'Rostro');
  await p.locator('.rostros li', { hasText: name }).getByRole('button', { name: /^(Seguir|Abrir)$/ }).click();
}
/** Un rostro terminado se pone en movimiento sin que aparezca ningún aviso de error por el camino. */
async function comesAlive(p) {
  const alive = p.locator('.pantalla-viva[data-lista="true"]');
  const bad = p.locator('.problema').or(button(p, 'Intentar otra vez'));
  await alive.or(bad).first().waitFor({ timeout: 60_000 });
  assert.deepEqual(await bad.allInnerTexts(), [], 'abrir un rostro terminado no muestra errores');
}
async function upload(p, trigger, list) {
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), trigger.click()]);
  await chooser.setFiles(list);
}
async function save(p, label) {
  const [d] = await Promise.all([p.waitForEvent('download'), button(p, label).click()]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}

let browser;
let failed = false;
try {
  console.log('Preparando el servidor');
  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  files = await fullImages(join(tmp, 'imagenes'), { browser });
  files['retrato-1'] = await variant(browser, files.base, 'retrato-1', { zoom: 1.06 });
  files['retrato-2'] = await variant(browser, files.base, 'retrato-2', { filter: 'brightness(1.06) saturate(1.1)' });
  files['retrato-3'] = await variant(browser, files.base, 'retrato-3', { mirror: true });
  files['retrato-4'] = await variant(browser, files.base, 'retrato-4', { zoom: 1.12, filter: 'sepia(0.18)' });
  files.lejos = await variant(browser, files.base, 'lejos', { zoom: 1.5 });

  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd: api, env, stdio: 'pipe' });
  await start(['wrangler', 'dev', 'test/worker-de-ensayo.ts', '--local', '--port', String(API), '--inspector-port', '0', '--persist-to', state,
    '--var', 'AUTH_PEPPER:pimienta-de-prueba-0123456789', '--var', 'SETUP_TOKEN:clave-de-instalacion', '--var', `ALLOWED_ORIGINS:${site}`,
    '--var', `HIGGSFIELD_DE_ENSAYO:http://127.0.0.1:${HF}`], api, /Ready on/);
  const dist = join(tmp, 'dist');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: web, env, stdio: 'inherit' });
  await start(['vite', 'preview', '--outDir', dist, '--port', String(WEB), '--strictPort'], web, /Local/);
  step('servidor y sitio encendidos');

  const context = (viewport, more = {}) => browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1, permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'], ...more });
  const desk = watch(await (await context({ width: 1440, height: 900 })).newPage(), 'asesora');
  await desk.goto(`${site}/asesor/`);
  await desk.getByLabel('Clave de instalación').fill('clave-de-instalacion');
  await desk.getByLabel('Nombre y apellido').fill('Ana Lucía Torres');
  await desk.getByLabel('Usuario').fill('ana');
  await desk.getByLabel('Contraseña').fill('una frase bien larga');
  await desk.getByLabel('Repítala').fill('una frase bien larga');
  await button(desk, 'Crear la cuenta y entrar').click();
  await admin(desk, 'Tótems');
  await button(desk, 'Agregar un tótem').click();
  await desk.getByLabel('Lugar').fill('Santa Rosa de Copán');
  await desk.getByLabel('Nombre', { exact: true }).fill('Tótem de la entrada');
  await button(desk, 'Agregar y ver el código').click();
  const code = (await desk.locator('.codigo-n').innerText()).replace(/\s/g, '');
  await button(desk, 'Listo').click();
  await admin(desk, 'Asesores');
  await button(desk, 'Agregar un asesor').click();
  await desk.getByLabel('Nombre y apellido').fill('Beto Mejía');
  await desk.getByLabel('Usuario').fill('beto');
  await desk.getByLabel('Puede').selectOption('supervisor');
  await button(desk, 'Agregar y ver su enlace').click();
  await button(desk, 'Listo').click();
  const ask = async (path, body) => {
    const token = await desk.evaluate(() => localStorage.getItem('ventanilla.asesor.sesion'));
    return (await fetch(`http://localhost:${API}${path}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })).json();
  };
  const { id: beto } = (await ask('/api/asesores')).asesores.find((a) => a.user === 'beto');
  /** Entra como Beto en ese navegador, con un enlace recién hecho. */
  const enter = async (p) => {
    const { token } = await ask(`/api/asesores/${beto}/enlace`, {});
    await p.goto(`${site}/asesor/#entrar=${token}`);
    await button(p, 'Entrar en este equipo').click();
    await button(p, 'Entrar en este equipo').waitFor({ state: 'detached' });
  };

  // El tótem ya está encendido, en reposo y con Lucía en 3D, antes de que exista el rostro.
  const kioskContext = await context({ width: 540, height: 960 });
  // Pregunta cada 10 minutos si cambió: aquí se adelanta su reloj.
  await kioskContext.addInitScript(() => {
    const now = performance.now.bind(performance);
    globalThis.adelanto = 0;
    performance.now = () => now() + globalThis.adelanto;
  });
  const kiosk = watch(await kioskContext.newPage(), 'tótem');
  const served = [];
  kiosk.on('response', (r) => served.push(r.url()));
  kiosk.on('console', (m) => { if (m.type() === 'warning' && m.text().startsWith('[avatar]')) console.log('   tótem:', m.text()); });
  await kiosk.goto(`${site}/totem/?silencio=1`);
  await kiosk.getByPlaceholder('ABCD-2345').fill(code);
  await button(kiosk, 'Vincular').click();
  await button(kiosk, 'Encender').click();
  await kiosk.locator('.avatar[data-quien="3d"][data-lista="true"]').waitFor({ timeout: 60_000 });
  step('tótem encendido con Lucía en 3D');

  /* ───────── con llave ───────── */

  await admin(desk, 'Llaves');
  const writeKey = async (secret) => {
    await desk.getByLabel('Key ID').fill(KEY.id);
    await desk.getByLabel('Key Secret').fill(secret);
    await button(desk, 'Comprobar y guardar').click();
  };
  await button(desk, 'Agregar la de Higgsfield').click();
  expectNoise = true;
  await writeKey('un-secreto-que-no-es-0123');
  await desk.getByText('Higgsfield no aceptó esa llave').waitFor();
  expectNoise = false;
  await writeKey(KEY.secret);
  await desk.getByText('Su identificador termina en').waitFor();
  await snap(desk, '01-llave');
  step('llave de Higgsfield comprobada y guardada');

  await admin(desk, 'Rostro');
  await snap(desk, '02-lista-vacia');
  await button(desk, 'Crear un rostro').click();
  await snap(desk, '03-describir');
  await button(desk, 'Seguir al retrato').click();
  const fourLabel = /^Hacer 4 retratos/;
  await button(desk, fourLabel).waitFor();
  await snap(desk, '04-retrato');

  // Otro supervisor abre el mismo rostro, y los dos piden a la vez. Ella, además, con dos clics.
  const other = watch(await (await context({ width: 1200, height: 900 })).newPage(), 'la otra consola');
  await enter(other);
  await admin(other, 'Rostro');
  await button(other, 'Seguir').click();
  await button(desk, fourLabel).click();
  await button(other, fourLabel).click();
  assert.match(await desk.locator('.gasto').innerText(), new RegExp(`4 retratos: unos US\\$\\s${(PORTRAIT_CENTS / 100).toFixed(2)}`));
  await snap(desk, '05-precio-retratos');
  expectNoise = true;
  await Promise.all([button(desk, 'Sí, pedirlo').dblclick(), button(other, 'Sí, pedirlo').click()]);
  await desk.getByText('Haciendo los retratos').waitFor();
  await snap(desk, '06-haciendo-retratos');
  const portraits = desk.getByRole('group', { name: 'Retratos' }).getByRole('button');
  await portraits.nth(3).waitFor();
  expectNoise = false;
  assert.deepEqual(asked(), ['retratos'], 'dos consolas y tres clics pagan una sola vez');
  await portraits.nth(1).click();
  await snap(desk, '07-escoger');
  await button(desk, 'Quedarme con este').click();
  step('cuatro retratos pagados una sola vez, y uno escogido');

  // La otra consola queda en el mismo punto y ya no se entera de lo que sigue.
  const all = /^Hacer las 13 fotos/;
  await comeBack(other, DEFAULT_PERSONA.name);
  await button(other, all).waitFor();

  const price = stillCents(1) + stillCents(PHOTOS.length);
  await snap(desk, '08-fotos-sin-pedir');
  await button(desk, all).click();
  assert.match(await desk.locator('.gasto').innerText(), new RegExp(`13 fotos: unos US\\$\\s${(price / 100).toFixed(2)}`));
  await snap(desk, '09-precio-fotos');
  wrong.set('u', 'lejos').set('cerrados', 'base');
  for (const id of ['base', 'f', 's', 'cerrados', 'alegre', 'atenta']) held.add(id);
  await button(desk, 'Sí, pedirlo').dblclick();
  await says(desk, 'base', 'Haciéndose');
  await snap(desk, '10-haciendo-la-base');
  held.delete('base');
  await says(desk, 'o', 'Lista');
  const { humanos: [first] } = await ask('/api/humanos');
  const { portraits: { chosen } } = await ask(`/api/humanos/${first.id}`);
  assert.equal(chosen, 3, 'los más nuevos van primero: el segundo de la fila es el 3');
  const [, base, ...rest] = orders;
  assert.deepEqual([base.what, base.from], ['base', `${CDN}orden-1-retrato-3.png`], 'la base sale del retrato escogido');
  assert.deepEqual(rest.map((o) => o.what).sort(), [...PHOTOS].sort(), 'apenas quedó la base, se pidieron solas las otras doce');
  assert.ok(rest.every((o) => o.from === `${CDN}orden-2-base.png`), 'y todas salen de ella');
  await snap(desk, '11-a-medias');
  step('la base revisada y guardada; las otras doce se pidieron solas');

  await comeBack(desk, DEFAULT_PERSONA.name);
  await says(desk, 'f', 'Haciéndose');
  await snap(desk, '12-al-volver');
  held.clear();
  await progress(desk, /12 de 13 listas, 1 que no sirvió/);
  await says(desk, 'u', 'No sirvió');
  await slot(desk, 'u').getByText('La cabeza está en otro lugar o de otro tamaño que en el retrato.').waitFor();
  await says(desk, 'cerrados', 'Mírela bien');
  await slot(desk, 'cerrados').getByText('Los ojos no quedaron cerrados.').waitFor();
  assert.equal(orders.length, 14, 'cerrar y volver no pide nada otra vez');
  await slot(desk, 'u').getByRole('button').first().click();
  await snap(desk, '13-una-mala-y-una-dudosa');
  step('se cerró la página a medias y al volver siguió; una foto no pasó la revisión y otra quedó en duda');

  await button(desk, /^Repetir la que no sirvió/).click();
  await button(desk, 'Sí, pedirlo').click();
  await says(desk, 'u', 'Lista');
  await slot(desk, 'cerrados').getByRole('button').first().click();
  await slot(desk, 'cerrados').getByRole('button', { name: /^Repetir/ }).click();
  await snap(desk, '14-repetir');
  wrong.set('cerrados', 'lejos');
  await button(desk, 'Sí, pedirlo').dblclick();
  await says(desk, 'cerrados', 'Haciéndose');
  await slot(desk, 'cerrados').getByText('Se sigue usando la anterior.').waitFor({ timeout: 60_000 });
  await slot(desk, 'cerrados').getByText('Los ojos no quedaron cerrados.').waitFor();
  await progress(desk, '13 de 13 listas.');
  await snap(desk, '14-repetida-y-mala');
  await slot(desk, 'cerrados').getByRole('button', { name: /^Repetir/ }).click();
  await button(desk, 'Sí, pedirlo').dblclick();
  await says(desk, 'cerrados', 'Haciéndose');
  await says(desk, 'cerrados', 'Lista');
  await progress(desk, '13 de 13 listas.');
  await snap(desk, '15-todas-listas');
  assert.deepEqual(asked().slice(14), ['u', 'cerrados', 'cerrados']);
  step('las dos se repitieron; una volvió a salir mal, quedó la que había, y a la siguiente sí sirvió');

  expectNoise = true;
  await button(other, all).click();
  await button(other, 'Sí, pedirlo').click();
  await other.locator('.problema').waitFor();
  await progress(other, '13 de 13 listas.');
  await snap(other, '16-consola-vieja');
  await other.context().close();
  expectNoise = false;
  assert.equal(orders.length, 17);
  step('una consola que quedó vieja no pagó otra vez, y se puso al día');

  await button(desk, /^Conversar con/).click();
  await desk.locator('.pantalla-viva[data-lista="true"]').waitFor({ timeout: 60_000 });
  await button(desk, /Listo, ya quedó pagado/).click();
  await desk.waitForTimeout(1500);
  await snap(desk, '17-conversar');
  await button(desk, 'Usar en los tótems').click();
  await snap(desk, '18-confirmar-uso');
  await button(desk, 'Sí, cambiar').click();
  await desk.getByText('atiende hoy en los tótems').waitFor();
  await snap(desk, '19-en-uso');
  step('publicado y puesto en los tótems');

  // Con una red lenta: el rostro espera a que lleguen todas.
  await desk.route('**/archivos/sonrisa.json*', async (r) => {
    await new Promise((ok) => setTimeout(ok, 2000));
    await r.continue();
  });
  for (let i = 0; i < 2; i++) {
    await comeBack(desk, DEFAULT_PERSONA.name);
    await comesAlive(desk);
    await desk.getByText('atiende hoy en los tótems').waitFor();
  }
  await desk.unroute('**/archivos/sonrisa.json*');
  step('abrirlo otra vez, ya terminado, no muestra ningún error');

  expectNoise = true;
  await desk.route('**/archivos/a.webp*', (r) => r.abort());
  await comeBack(desk, DEFAULT_PERSONA.name);
  await button(desk, /Fotos$/).click();
  await slot(desk, 'a').getByText('No se pudo traer.').waitFor();
  await slot(desk, 'o').locator('img').waitFor();
  assert.equal(await slot(desk, 'a').locator('img').count(), 0, 'no se muestra otra foto en su lugar');
  assert.equal(await slot(desk, 'a').getByRole('button', { name: /^Repetir/ }).count(), 0, 'ni se ofrece pagarla otra vez');
  await snap(desk, '19-una-no-baja');
  await desk.unroute('**/archivos/a.webp*');
  await slot(desk, 'a').locator('img').waitFor({ timeout: 15_000 });
  await slot(desk, 'a').getByText('No se pudo traer.').waitFor({ state: 'detached' });
  expectNoise = false;
  step('una foto que no bajó vuelve sola al regresar la red');

  // Si el servidor tarda en contestar, el tótem vuelve a preguntar en la siguiente vuelta de su reloj.
  const change = async (turns = 4) => {
    await kiosk.evaluate(() => { globalThis.adelanto += 11 * 60_000; });
    await kiosk.locator('.avatar[data-quien="humano"][data-lista="true"]').waitFor({ timeout: 40_000 }).catch((e) => {
      if (turns === 1) throw e;
      return change(turns - 1);
    });
  };
  assert.equal(await kiosk.locator('.avatar[data-quien="3d"]').count(), 1);
  await change();
  await kiosk.waitForTimeout(1200);
  await snap(kiosk, '20-totem-en-reposo');
  const from = `/api/humanos/${first.id}/archivos/`;
  assert.deepEqual([...new Set(served.filter((u) => u.includes('/archivos/')).map((u) => new URL(u)).map((u) => u.pathname + u.search))].sort(),
    ['retrato', ...PHOTOS].map((f) => `${from}${f}.webp?v=1`).sort(), 'el tótem bajó este rostro, completo y ningún otro archivo');
  await kiosk.locator('.invitacion').click();
  await kiosk.waitForTimeout(2500);
  await snap(kiosk, '21-totem-atiende');
  step('el tótem que ya estaba encendido cambió solo a ese rostro, y atiende');

  /* ───────── en un teléfono, cerrando mientras se hace la base ───────── */

  // Safari contesta con un PNG cuando se le pide WebP.
  const safari = watch(await (await context(PHONE, { isMobile: true, hasTouch: true })).newPage(), 'teléfono sin WebP');
  await safari.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done) { real.call(this, done, 'image/png'); };
  });
  await enter(safari);
  await admin(safari, 'Rostro');
  await button(safari, 'Crear un rostro').tap();
  await safari.getByLabel('Nombre').fill('Marta');
  await button(safari, 'Seguir al retrato').tap();
  await safari.getByText('Abra esta página en una computadora, con Chrome o Edge.').waitFor();
  await button(safari, 'Seguir').tap();
  await safari.waitForTimeout(1000);
  await safari.getByText('Abra esta página en una computadora, con Chrome o Edge.').waitFor();
  assert.equal(await button(safari, fourLabel).count(), 0, 'no ofrece pagar lo que no va a poder guardar');
  await snap(safari, '29-sin-webp');
  await comeBack(safari, DEFAULT_PERSONA.name);
  await button(safari, /Fotos$/).tap();
  await safari.getByText('Abra esta página en una computadora, con Chrome o Edge.').waitFor();
  await slot(safari, 'a').locator('img').waitFor();
  assert.equal(await safari.getByRole('button', { name: /^Repetir/ }).count(), 0, 'tampoco ofrece repetir una foto ya hecha');
  await safari.context().close();
  step('un teléfono que no guarda WebP lo dice antes de cobrar');

  const phone = watch(await (await context(PHONE, { isMobile: true, hasTouch: true })).newPage(), 'teléfono');
  await enter(phone);
  await admin(phone, 'Rostro');
  await snap(phone, '30-lista');
  await phone.locator('.rostros li', { hasText: 'Marta' }).getByRole('button', { name: 'Seguir' }).tap();
  await button(phone, fourLabel).tap();
  await button(phone, 'Sí, pedirlo').tap();
  await phone.getByRole('group', { name: 'Retratos' }).getByRole('button').nth(3).waitFor();
  await snap(phone, '31-escoger');
  await button(phone, 'Quedarme con este').tap();
  held.add('base');
  await button(phone, all).tap();
  await button(phone, 'Sí, pedirlo').tap();
  await says(phone, 'base', 'Haciéndose');
  await snap(phone, '32-haciendo-la-base');
  await phone.getByText('se piden solas las otras 12').waitFor();
  await slot(phone, 'sonrisa').getByRole('button').first().tap();
  await upload(phone, button(phone, 'Subir una imagen'), files.sonrisa);
  // La que se trae ya no se paga.
  await phone.getByText('se piden solas las otras 11').waitFor();
  await phone.reload();
  held.clear();
  await admin(phone, 'Rostro');
  await phone.locator('.rostros li', { hasText: 'Marta' }).getByRole('button', { name: 'Seguir' }).tap();
  await says(phone, 'base', 'Lista');
  const left = /^Hacer las 12 que faltan/;
  await button(phone, left).waitFor();
  await snap(phone, '33-al-volver');
  // Más que la pausa entre preguntas: si fuera a pedirlas sola, ya lo habría hecho.
  await phone.waitForTimeout(7000);
  assert.deepEqual(asked().slice(17), ['retratos', 'base'], 'lo que se confirmó antes de cerrar no se paga sin volver a preguntar');
  await button(phone, left).tap();
  assert.match(await phone.locator('.gasto').innerText(), new RegExp(`12 fotos: unos US\\$\\s${(stillCents(PHOTOS.length) / 100).toFixed(2)}`));
  await snap(phone, '34-precio');
  await button(phone, 'Sí, pedirlo').tap();
  await progress(phone, '13 de 13 listas.');
  await snap(phone, '35-listas');
  await button(phone, /^Conversar con Marta/).tap();
  await phone.locator('.pantalla-viva[data-lista="true"]').waitFor({ timeout: 60_000 });
  await button(phone, /^Buenas tardes/).tap();
  await phone.waitForTimeout(1500);
  await snap(phone, '36-conversar');
  await phone.context().close();
  step('en el teléfono: cerrada antes de terminar la base, preguntó otra vez por las doce que faltaban');

  assert.equal(new Set(orders.map((o) => o.once)).size, orders.length, 'cada pedido lleva su propia clave');
  const paid = orders.reduce((n, o) => n + o.usd * 100, 0);
  let noted = 0;
  for (const h of (await ask('/api/humanos')).humanos) noted += (await ask(`/api/humanos/${h.id}`)).spentCents;
  assert.equal(noted, 2 * (PORTRAIT_CENTS + price) + 3 * stillCents(1), 'se anotó lo mismo que se fue mostrando');
  assert.ok(noted >= paid && noted <= paid + 2, `anotado ${noted}, cobrado ${paid}`);
  step(`se pagó lo que se confirmó: ${(paid / 100).toFixed(2)} dólares por dos rostros y tres repeticiones, anotados ${(noted / 100).toFixed(2)}`);

  /* ───────── sin llave, todo hecho por fuera ───────── */

  const before = orders.length;
  await button(desk, 'Rostros').click();
  await admin(desk, 'Llaves');
  await button(desk, 'Borrar').click();
  await button(desk, 'Sí, borrarla').click();
  await button(desk, 'Agregar la de Higgsfield').waitFor();
  await admin(desk, 'Rostro');
  await snap(desk, '40-lista');
  await button(desk, 'Crear un rostro').click();
  await button(desk, /^Arturo/).click();
  await desk.getByText('la cara y la voz no van a coincidir').waitFor();
  await snap(desk, '41-hombre');
  await button(desk, /^Lucía/).click();
  await desk.getByLabel('Nombre').fill('Elena');
  await button(desk, 'Seguir al retrato').click();
  await desk.getByText('falta la llave de Higgsfield').waitFor();
  await snap(desk, '42-retrato-sin-llave');
  const clipboard = () => desk.evaluate(() => navigator.clipboard.readText());
  await button(desk, 'Copiar la receta').click();
  await button(desk, 'Copiada').waitFor();
  assert.equal(await clipboard(), portraitPrompt(DEFAULT_PERSONA));
  await upload(desk, button(desk, 'Subir el retrato'), files['retrato-1']);
  await button(desk, 'Sí, usar este retrato').waitFor();
  await snap(desk, '43-retrato-propio');
  await button(desk, 'Sí, usar este retrato').click();
  await button(desk, 'Descargar el retrato').waitFor();
  await snap(desk, '44-fotos-a-mano');
  const mine = await save(desk, 'Descargar el retrato');
  assert.equal(mine.name, 'retrato.png');
  await slot(desk, 'base').getByRole('button', { name: 'Copiar receta' }).click();
  await slot(desk, 'base').getByRole('button', { name: 'Copiada' }).waitFor();
  assert.equal(await clipboard(), stillPrompt(DEFAULT_PERSONA, 'base'));
  await upload(desk, slot(desk, 'base').getByRole('button', { name: 'Subir' }), files.base);
  await says(desk, 'base', 'Lista');
  assert.equal((await save(desk, 'Descargar la base')).name, 'base.png');

  // Casi todas se reconocen por su nombre. De dos no se sabe cuál es cuál, y llegan al revés.
  const nameless = ['s', 'f'].map((id, i) => {
    const file = join(tmp, `descarga_${i + 1}.png`);
    copyFileSync(files[id], file);
    return file;
  });
  const named = PHOTOS.filter((id) => !['f', 's', 'sonrisa', 'piensa'].includes(id));
  await upload(desk, button(desk, 'Subir varias'), [...named.map((id) => files[id]), ...nameless]);
  await desk.getByText('¿Cuál es cada una?').waitFor();
  await desk.getByLabel('Qué foto es descarga_1.png').selectOption('s');
  await snap(desk, '45-cual-es-cada-una');
  assert.equal(await desk.getByLabel('Qué foto es descarga_2.png').inputValue(), 'f', 'dos no caben en la misma casilla: se cambian de lugar');
  await button(desk, 'Están bien, revisarlas').click();
  const drop = async (id, file) => {
    const data = await desk.evaluateHandle(([bytes, name]) => {
      const d = new DataTransfer();
      d.items.add(new File([Uint8Array.fromBase64(bytes)], name, { type: 'image/png' }));
      return d;
    }, [readFileSync(file, 'base64'), 'sin nombre que ayude.png']);
    await slot(desk, id).dispatchEvent('dragover', { dataTransfer: data });
    await desk.getByText(`Suéltela en «${photoOf(id).title}»`).waitFor();
    if (id === 'sonrisa') await snap(desk, '46-arrastrar');
    await slot(desk, id).dispatchEvent('drop', { dataTransfer: data });
  };
  await drop('sonrisa', files.sonrisa);
  await progress(desk, '12 de 13 listas.');
  for (const id of ['base', ...PHOTOS.filter((x) => x !== 'piensa')]) assert.equal(await slot(desk, id).locator('.foto-estado').innerText(), 'Lista', id);
  await snap(desk, '47-a-mano-listas');
  await button(desk, 'Conversar con Elena').click();
  await desk.locator('.pantalla-viva[data-lista="true"]').waitFor({ timeout: 60_000 });
  await snap(desk, '48-sin-llave-vivo');
  assert.equal(orders.length, before, 'a mano no se le pide nada a la API');
  step('sin llave, con todo subido a mano, también cobra vida; sin «Busca un dato» usa la base');

  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nCrear un rostro funciona de principio a fin.');
} catch (e) {
  failed = true;
  console.error('\nFALLÓ:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  if (shots && browser) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: join(shots, `fallo-${i}.png`) }).catch(() => undefined);
} finally {
  await browser?.close();
  for (const p of alive) try { process.kill(-p.pid, 'SIGKILL'); } catch { /* ya terminó */ }
  fake.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
