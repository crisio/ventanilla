/**
 * Crear un rostro realista de principio a fin, con el servidor de verdad (Worker y D1 en este
 * equipo) y Higgsfield de mentira: un programa que contesta igual y entrega tomas de ensayo.
 * No sale a internet ni gasta.
 *
 *   TOMAS=carpeta node e2e/rostro.mjs   las que hace `node tools/humano/ensayo.mjs carpeta`
 *   CAPTURAS=carpeta                    guarda una imagen de cada paso
 *
 * Con llave: retratos, las cuatro tomas necesarias, conversar y ponerlo en un tótem que ya está
 * encendido. Una toma más llega con un video dañado: no se descarta sola ni detiene a las otras. Una segunda
 * consola que quedó vieja no logra pagar lo mismo otra vez. Sin llave: retrato y videos subidos a mano.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const api = resolve(web, '../api');
const { chromium } = createRequire(import.meta.url)('playwright');

const takes = process.env.TOMAS && resolve(process.env.TOMAS);
if (!takes || !existsSync(join(takes, 'boca.webm'))) {
  console.error('Diga dónde están las tomas de ensayo: TOMAS=carpeta node e2e/rostro.mjs');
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
const PHOTO = readFileSync(join(takes, 'retrato.png'));
/** Se reconoce cada toma por su texto. */
const ACTIONS = [['reposo', 'two soft natural blinks'], ['escucha', 'listens closely'], ['habla', 'middle of explaining something'], ['boca', 'every mouth shape'], ['alegre', 'lights up with real joy']];
const orders = [];
const fake = createServer(async (q, a) => {
  const say = (status, body) => a.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const [, host, ...rest] = new URL(q.url, 'http://x').pathname.split('/');
  const path = rest.join('/');
  if (host === 'cdn') {
    const photo = path.endsWith('.png');
    // Empieza como un video y no se puede abrir.
    const body = photo ? PHOTO : path.startsWith('alegre') ? readFileSync(join(takes, 'boca.webm')).subarray(0, 300) : readFileSync(join(takes, path));
    return a.writeHead(200, { 'content-type': photo ? 'image/png' : 'video/webm', 'content-length': body.length }).end(q.method === 'HEAD' ? undefined : body);
  }
  if (q.headers.authorization !== `Key ${KEY.id}:${KEY.secret}`) return say(401, { detail: 'Invalid credentials' });
  const asked = /^requests\/([\w-]+)\/status$/.exec(path)?.[1];
  if (asked) {
    const o = orders[Number(asked.slice(6)) - 1];
    if (!o) return say(404, { detail: 'Not found' });
    const base = { request_id: asked, status_url: '', cancel_url: '' };
    if (Date.now() - o.at < 3000) return say(200, { ...base, status: 'in_progress' });
    return say(200, { ...base, status: 'completed', ...(o.take ? { video: { url: `https://cdn.higgsfield.ai/${o.take}.webm` } } : { images: [1, 2, 3, 4].map((n) => ({ url: `https://cdn.higgsfield.ai/${asked}-${n}.png` })) }) });
  }
  let text = '';
  for await (const d of q) text += d;
  const body = JSON.parse(text);
  const take = path.startsWith('kling') ? (ACTIONS.find(([, w]) => body.prompt.includes(w))?.[0] ?? 'reposo2') : null;
  if (take && !(body.image_url === body.last_image_url && /^https:\/\/cdn\.higgsfield\.ai\/.+\.png$/.test(body.image_url))) return say(422, { detail: [{ loc: ['body', 'image_url'], msg: 'Invalid image' }] });
  orders.push({ take, at: Date.now(), once: q.headers['idempotency-key'], usd: take ? body.duration * 0.0714 : body.batch_size * 0.0057 });
  say(200, { status: 'queued', request_id: `orden-${orders.length}`, status_url: '', cancel_url: '' });
});
await new Promise((ok) => fake.listen(HF, '127.0.0.1', ok));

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
/** Las imágenes entran con un fundido: se espera a que terminen. */
const snap = async (p, n) => {
  if (!shots) return;
  await p.waitForTimeout(700);
  await p.screenshot({ path: join(shots, `r-${n}.png`) });
};

let browser;
let failed = false;
try {
  console.log('Preparando el servidor');
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd: api, env, stdio: 'pipe' });
  await start(['wrangler', 'dev', 'test/worker-de-ensayo.ts', '--local', '--port', String(API), '--inspector-port', '0', '--persist-to', state,
    '--var', 'AUTH_PEPPER:pimienta-de-prueba-0123456789', '--var', 'SETUP_TOKEN:clave-de-instalacion', '--var', `ALLOWED_ORIGINS:${site}`,
    '--var', `HIGGSFIELD_DE_ENSAYO:http://127.0.0.1:${HF}`], api, /Ready on/);
  const dist = join(tmp, 'dist');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: web, env, stdio: 'inherit' });
  await start(['vite', 'preview', '--outDir', dist, '--port', String(WEB), '--strictPort'], web, /Local/);
  step('servidor y sitio encendidos');

  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const context = (viewport) => browser.newContext({ viewport, permissions: ['camera', 'microphone'] });
  const desk = watch(await (await context({ width: 1440, height: 900 })).newPage(), 'asesor');
  const button = (name) => desk.getByRole('button', { name });
  const admin = async (tab) => {
    if (!(await desk.getByRole('tab', { name: tab }).isVisible())) await button(/Administrar/).click();
    await desk.getByRole('tab', { name: tab }).click();
  };

  await desk.goto(`${site}/asesor/`);
  await desk.getByLabel('Clave de instalación').fill('clave-de-instalacion');
  await desk.getByLabel('Nombre y apellido').fill('Ana Lucía Torres');
  await desk.getByLabel('Usuario').fill('ana');
  await desk.getByLabel('Contraseña').fill('una frase bien larga');
  await desk.getByLabel('Repítala').fill('una frase bien larga');
  await button('Crear la cuenta y entrar').click();
  await admin('Tótems');
  await button('Agregar un tótem').click();
  await desk.getByLabel('Lugar').fill('Gracias, Lempira');
  await desk.getByLabel('Nombre', { exact: true }).fill('Tótem de la entrada');
  await button('Agregar y ver el código').click();
  const code = (await desk.locator('.codigo-n').innerText()).replace(/\s/g, '');
  await button('Listo').click();
  await admin('Asesores');
  await button('Agregar un asesor').click();
  await desk.getByLabel('Nombre y apellido').fill('Beto Mejía');
  await desk.getByLabel('Usuario').fill('beto');
  await desk.getByLabel('Puede').selectOption('supervisor');
  await desk.getByLabel('Contraseña').fill('otra frase bien larga');
  await button('Crear el usuario').click();
  await button('Ya la anoté').click();

  // El tótem ya está encendido, en reposo y con Lucía en 3D, antes de que exista el rostro.
  const kioskContext = await context({ width: 540, height: 960 });
  // Pregunta cada 10 minutos si cambió: aquí se adelanta su reloj.
  await kioskContext.addInitScript(() => {
    const now = performance.now.bind(performance);
    globalThis.adelanto = 0;
    performance.now = () => now() + globalThis.adelanto;
  });
  const kiosk = watch(await kioskContext.newPage(), 'tótem');
  await kiosk.goto(`${site}/totem/?silencio=1`);
  await kiosk.getByPlaceholder('ABCD-2345').fill(code);
  await kiosk.getByRole('button', { name: 'Vincular' }).click();
  await kiosk.getByRole('button', { name: 'Encender' }).click();
  await kiosk.locator('.avatar[data-quien="3d"][data-lista="true"]').waitFor({ timeout: 60_000 });
  step('tótem encendido con Lucía en 3D');

  await admin('Llaves');
  const writeKey = async (secret) => {
    await desk.getByLabel('Key ID').fill(KEY.id);
    await desk.getByLabel('Key Secret').fill(secret);
    await button('Comprobar y guardar').click();
  };
  await button('Agregar la de Higgsfield').click();
  expectNoise = true;
  await writeKey('un-secreto-que-no-es-0123');
  await desk.getByText('Higgsfield no aceptó esa llave').waitFor();
  expectNoise = false;
  await writeKey(KEY.secret);
  await desk.getByText('Su identificador termina en').waitFor();
  await snap(desk, '01-llave');
  step('llave de Higgsfield comprobada y guardada');

  await admin('Rostro');
  await button('Crear un rostro').click();
  await snap(desk, '02-describir');
  await button('Seguir al retrato').click();
  await button(/^Hacer 4 retratos/).click();
  await snap(desk, '03-confirmar-retratos');
  await button('Sí, pedirlo').dblclick();
  const portraits = desk.getByRole('group', { name: 'Retratos' }).getByRole('button');
  await portraits.nth(3).waitFor();
  await portraits.nth(2).click();
  await snap(desk, '04-escoger');
  await button('Quedarme con este').click();
  step('cuatro retratos hechos y uno escogido');

  // Otro supervisor con la misma pantalla, que no se entera de lo que sigue.
  const stale = watch(await (await context({ width: 1200, height: 900 })).newPage(), 'consola vieja');
  await stale.goto(`${site}/asesor/`);
  await stale.getByLabel('Usuario').fill('beto');
  await stale.getByLabel('Contraseña').fill('otra frase bien larga');
  await stale.getByRole('button', { name: 'Entrar', exact: true }).click();
  await stale.getByRole('button', { name: /Administrar/ }).click();
  await stale.getByRole('tab', { name: 'Rostro' }).click();
  await stale.getByRole('button', { name: 'Seguir', exact: true }).click();
  await stale.getByRole('button', { name: /^Filmar estas cuatro/ }).waitFor({ timeout: 60_000 });

  await button(/^Se alegra\./).click();
  await button(/^Filmarla/).click();
  await button('Sí, pedirlo').click();
  await button(/^Se alegra\. Filmando/).waitFor();
  const four = button(/^Filmar estas cuatro/);
  await four.click();
  await snap(desk, '05-confirmar-tomas');
  const bill = await desk.locator('.gasto').innerText();
  assert.match(bill, /4 tomas, 25 segundos de video: unos US\$\s1\.79/);
  await button('Sí, pedirlo').dblclick();
  await desk.locator('.toma[data-tono="espera"]').first().waitFor();
  await snap(desk, '06-filmando');
  await button(/^Conversar con/).waitFor({ timeout: 240_000 });
  await snap(desk, '07-listas');
  assert.match(await desk.locator('.tomas-13').getByRole('button', { name: /^Se alegra/ }).innerText(), /Falta revisarla/);
  assert.deepEqual(await desk.locator('.tomas-4 .toma-estado').allInnerTexts(), ['Lista', 'Lista', 'Lista', 'Lista']);
  step('las cuatro tomas filmadas, revisadas en el navegador y guardadas; la dañada no las detuvo');

  await desk.locator('.tomas-13').getByRole('button', { name: /^Se alegra/ }).click();
  await desk.getByText('Este navegador no pudo abrir el video.').waitFor();
  await snap(desk, '07b-danada');
  await button('Descartarla').click();
  await snap(desk, '07b-descartar');
  await button('Sí, descartarla').click();
  await button(/^Se alegra\. No sirvió/).waitFor();
  expectNoise = true;
  await stale.getByRole('button', { name: /^Filmar estas cuatro/ }).click();
  await stale.getByRole('button', { name: 'Sí, pedirlo' }).click();
  await stale.getByText('ya está lista').waitFor();
  await snap(stale, '07c-consola-vieja');
  await stale.context().close();
  expectNoise = false;
  step('una consola que quedó vieja no pagó otra vez');

  await button(/^Conversar con/).click();
  await desk.locator('.pantalla-viva[data-lista="true"]').waitFor({ timeout: 60_000 });
  await button(/Listo, ya quedó pagado/).click();
  await desk.waitForTimeout(1500);
  await snap(desk, '08-conversar');
  await button('Usar en los tótems').click();
  await button('Sí, cambiar').click();
  await desk.getByText('atiende hoy en los tótems').waitFor();
  await snap(desk, '09-en-uso');
  step('publicado y puesto en los tótems');

  assert.equal(await kiosk.locator('.avatar[data-quien="3d"]').count(), 1);
  await kiosk.evaluate(() => { globalThis.adelanto = 11 * 60_000; });
  await kiosk.locator('.avatar[data-quien="humano"][data-lista="true"]').waitFor({ timeout: 60_000 });
  await kiosk.waitForTimeout(1200);
  await snap(kiosk, '10-totem-en-reposo');
  await kiosk.locator('.invitacion').click();
  await kiosk.waitForTimeout(2500);
  await snap(kiosk, '11-totem-atiende');
  step('el tótem que ya estaba encendido cambió solo de rostro, y atiende');

  assert.deepEqual(orders.map((o) => o.take ?? 'retratos').sort(), ['alegre', 'boca', 'escucha', 'habla', 'reposo', 'retratos'], 'cada cosa se pidió una vez, aunque hubo doble clic');
  assert.equal(new Set(orders.map((o) => o.once)).size, orders.length);
  const token = await desk.evaluate(() => sessionStorage.getItem('ventanilla.asesor.sesion'));
  const ask = async (path) => (await fetch(`http://localhost:${API}${path}`, { headers: { authorization: `Bearer ${token}` } })).json();
  const { humanos: [first] } = await ask('/api/humanos');
  const { spentCents } = await ask(`/api/humanos/${first.id}`);
  const paid = orders.reduce((n, o) => n + o.usd * 100, 0);
  assert.ok(spentCents >= paid && spentCents <= paid + 2, `anotado ${spentCents}, cobrado ${paid}`);
  step(`se pagó lo que se confirmó: ${(paid / 100).toFixed(2)} dólares, anotados ${(spentCents / 100).toFixed(2)}`);

  // Sin llave, todo hecho por fuera.
  await button('Rostros').click();
  await admin('Llaves');
  await button('Borrar').click();
  await button('Sí, borrarla').click();
  await button('Agregar la de Higgsfield').waitFor();
  await admin('Rostro');
  await button('Crear un rostro').click();
  await button(/^Arturo/).click();
  await desk.getByText('la cara y la voz no van a coincidir').waitFor();
  await snap(desk, '12-hombre');
  await button('Seguir al retrato').click();
  const pick = async (label, file) => {
    const [chooser] = await Promise.all([desk.waitForEvent('filechooser'), button(label).click()]);
    await chooser.setFiles(join(takes, file));
  };
  await pick('Subir el retrato', 'retrato.png');
  await button('Sí, usar este retrato').click();
  await desk.getByText('Sin la llave de Higgsfield no se filma desde aquí').waitFor();
  await snap(desk, '13-sin-llave');
  for (const [title, file] of [['En reposo', 'reposo'], ['Escucha', 'escucha'], ['Habla', 'habla'], ['La boca', 'boca']]) {
    await button(new RegExp(`^${title}\\.`)).click();
    await pick('Subir video', `${file}.webm`);
  }
  await button(/^Conversar con/).click({ timeout: 240_000 });
  await desk.locator('.pantalla-viva[data-lista="true"]').waitFor({ timeout: 60_000 });
  await snap(desk, '14-sin-llave-vivo');
  assert.equal(orders.length, 6);
  step('sin llave, con el retrato y los videos subidos a mano, también cobra vida');

  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nCrear un rostro funciona de principio a fin.');
} catch (e) {
  failed = true;
  console.error('\nFALLÓ:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  if (shots && browser) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: join(shots, `r-fallo-${i}.png`) }).catch(() => undefined);
} finally {
  await browser?.close();
  for (const p of alive) try { process.kill(-p.pid, 'SIGKILL'); } catch { /* ya terminó */ }
  fake.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
