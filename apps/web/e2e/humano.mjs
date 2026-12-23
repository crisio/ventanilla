/**
 * El tótem con un rostro realista en un navegador real:
 *   el rostro   → aparece, respira, mueve los labios al hablar y los descansa al callar;
 *   sin three   → nada de Lucía en 3D se descarga si no hace falta, ni el modelo que mide caras;
 *   paquete roto → atiende Lucía en 3D y la conversación sigue;
 *   sin gráfica  → si la tarjeta gráfica se cae, queda un retrato en lugar de una ventana en blanco, y vuelve sola.
 *
 *   node e2e/humano.mjs                  con la Lucía que trae el sitio
 *   HUMANO=carpeta node e2e/humano.mjs   con otro paquete: humano.json y sus archivos
 *   E2E_URL=http://…                    prueba contra algo que ya está corriendo
 *   CAPTURAS=carpeta                    guarda una imagen de cada paso
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Falta Playwright: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}
const folder = resolve(process.env.HUMANO ?? join(web, 'public/humanos/lucia'));
if (!existsSync(join(folder, 'humano.json'))) {
  console.error(`No hay un humano.json en ${folder}.`);
  process.exit(2);
}
const pack = JSON.parse(readFileSync(join(folder, 'humano.json'), 'utf8'));

const shots = process.env.CAPTURAS;
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 5398;
const url = (process.env.E2E_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '');
const run = (args, ready) =>
  new Promise((ok, bad) => {
    const p = spawn('npx', ['vite', ...args], { cwd: web, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
    if (!ready) return p.on('exit', (c) => (c === 0 ? ok(p) : bad(new Error(`vite ${args[0]} terminó con ${c}`))));
    p.stdout.on('data', (d) => String(d).includes('Local') && ok(p));
    p.on('exit', (c) => bad(new Error(`vite ${args[0]} terminó con ${c}`)));
  });

let server = null;
if (!process.env.E2E_URL) {
  await run(['build', '--logLevel', 'warn']);
  server = await run(['preview', '--port', String(PORT), '--strictPort'], true);
}

const browser = await chromium.launch({
  args: [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
});
const problems = [];
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);
const TYPES = { webp: 'image/webp', json: 'application/json' };

/** El paquete se sirve desde su carpeta, sin copiarlo al sitio. `missing`: los que dan 404. `clock`: para adelantar los minutos. */
async function open(id, name, missing = [], who = `humano=${id}`, clock = false) {
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['camera', 'microphone'] });
  ctx.setDefaultTimeout(45_000);
  await ctx.addInitScript(() => localStorage.setItem('ventanilla.demo.reloj', 'noche'));
  if (clock) await ctx.clock.install();
  await ctx.route(`**/humanos/${id}/**`, (r) => {
    const file = new URL(r.request().url()).pathname.split('/').pop();
    if (missing.includes(file) || !existsSync(join(folder, file))) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ contentType: TYPES[file.split('.').pop()], body: readFileSync(join(folder, file)) });
  });
  const p = await ctx.newPage();
  const files = [];
  p.on('response', (r) => files.push(r));
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() === 'error' && !/XNNPACK|WebGL/.test(m.text()) && !(missing.length && /404/.test(m.text()))) problems.push(`${name}: ${m.text()}`);
  });
  await p.goto(`${url}/totem/?silencio=1&${who}`);
  await p.getByRole('button', { name: 'Encender' }).click();
  return { ctx, p, files };
}
const snap = (p, n) => (shots ? p.screenshot({ path: join(shots, `${n}.png`) }) : null);

/** Una página aparte solo para comparar imágenes. */
const lab = await browser.newPage();
/**
 * Cuánto cambió un pedazo de la pantalla entre dos capturas, 0–255. Con `slack` se prueba
 * correrlo hasta esos píxeles y vale el mejor: así asentir con la cabeza no cuenta como cambio.
 */
const changed = (a, b, box, slack = 0) =>
  lab.evaluate(async ([a, b, [x, y, w, h], slack]) => {
    const read = async (s) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
      const g = new OffscreenCanvas(540, 960).getContext('2d');
      g.drawImage(img, 0, 0, 540, 960);
      const { data } = g.getImageData(0, 0, 540, 960);
      return (x, y) => data[(y * 540 + x) * 4 + 1];
    };
    const [one, two] = [await read(a), await read(b)];
    let best = Infinity;
    for (let dy = -slack; dy <= slack; dy++) {
      for (let dx = -slack; dx <= slack; dx++) {
        let sum = 0;
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) sum += Math.abs(one(x + i, y + j) - two(x + i + dx, y + j + dy));
        best = Math.min(best, sum / (w * h));
      }
    }
    return best;
  }, [a.toString('base64'), b.toString('base64'), box.map(Math.round), slack]);

/** Dónde queda la boca en pantalla, con la misma cuenta de `heightFor`: entre las comisuras, de la nariz a la barbilla. */
async function mouthOnScreen(p) {
  const box = await p.locator('.avatar-3d canvas').boundingBox();
  const tall = 0.985 * Math.min(pack.height, (pack.width * box.height) / box.width, pack.eyes[1] / 0.385, (pack.height - pack.eyes[1]) / 0.615);
  const k = box.height / tall;
  const [[x], [right], [, y], [, chin]] = [61, 291, 2, 152].map((i) => pack.points.slice(i * 3, i * 3 + 2));
  const [w, h] = [right - x, chin - y];
  return [box.x + box.width / 2 + (x + w * 0.2 - pack.eyes[0]) * k, box.y + 0.385 * box.height + (y + h * 0.15 - pack.eyes[1]) * k, w * 0.6 * k, h * 0.5 * k];
}
/** Cuánto cambian los labios de una captura a la otra: la mediana de varias parejas. */
async function lips(p, pairs) {
  const box = await mouthOnScreen(p);
  const out = [];
  let last = await p.screenshot();
  for (let i = 0; i < pairs; i++) {
    const next = await p.screenshot();
    out.push(await changed(last, next, box, 12));
    last = next;
  }
  return out.sort((a, b) => a - b)[Math.floor(pairs / 2)];
}

async function real() {
  console.log(`Con el rostro de ${folder}`);
  const { ctx, p, files } = await open('prueba', 'rostro');
  await p.locator('.avatar[data-quien="humano"] canvas').waitFor();
  await p.locator('.avatar[data-lista="true"]').waitFor();
  await p.waitForTimeout(800);
  await snap(p, 'h1-espera');
  const [a, , b] = [await p.screenshot(), await p.waitForTimeout(1300), await p.screenshot()];
  const moved = await changed(a, b, [135, 192, 270, 336]);
  assert.ok(moved > 0.15, `en la espera debe estar viva, no ser una foto (cambió ${moved.toFixed(2)})`);
  step(`respira mientras espera (${moved.toFixed(2)})`);

  await p.locator('.invitacion').click();
  await p.locator('.oido[data-modo="habla"]').waitFor();
  assert.match(await p.locator('.oido').innerText(), /asistente virtual/, 'siempre dice que es una asistente virtual');
  await p.waitForTimeout(900);
  const talking = await lips(p, 6);
  await snap(p, 'h2-habla');
  await p.locator('.oido[data-modo="escucha"]').waitFor();
  await p.waitForTimeout(1200);
  const quiet = await lips(p, 6);
  await snap(p, 'h3-escucha');
  assert.ok(talking > 3, `los labios deben moverse al hablar (${talking.toFixed(2)})`);
  assert.ok(quiet < talking / 2, `los labios deben descansar al callar (${quiet.toFixed(2)} contra ${talking.toFixed(2)})`);
  step(`mueve los labios al hablar (${talking.toFixed(2)}) y los descansa al callar (${quiet.toFixed(2)})`);

  const heavy = [];
  for (const r of files) {
    if (/lucia\.(glb|webp)|lucia-poster/.test(r.url())) heavy.push(r.url());
    if (r.request().resourceType() === 'script' && /THREE\.|WebGLRenderer/.test(await r.text().catch(() => ''))) heavy.push(r.url());
  }
  assert.deepEqual(heavy, [], 'con un rostro realista no se descarga nada de Lucía en 3D');
  step('no se descargó three.js ni el modelo');
  // docs/privacidad.md lo promete: ese modelo solo ve a la persona inventada, en el taller de rostros.
  assert.ok(files.some((r) => /vision\/face\.tflite/.test(r.url())), 'el tótem nota si hay alguien enfrente');
  assert.ok(!files.some((r) => /face_landmarker/.test(r.url())), 'el tótem no descarga el modelo que mide caras');
  step('la cámara solo pasa por el detector de presencia');
  await ctx.close();
}

async function broken() {
  console.log('Con un paquete roto');
  const { ctx, p } = await open('roto', 'paquete roto', [pack.photos.a.file]);
  await p.locator('.avatar[data-quien="3d"]').waitFor();
  await p.locator('.invitacion').click();
  await p.locator('.subtitulo', { hasText: /ayudar/ }).waitFor();
  step('la conversación sigue mientras tanto');
  await p.locator('.avatar[data-quien="3d"][data-lista="true"] canvas').waitFor();
  assert.equal(await p.locator('.avatar-3d canvas').count(), 1, 'no queda el lienzo del que falló');
  await snap(p, 'h4-paquete-roto');
  step('atiende Lucía en 3D');
  await ctx.close();
}

const lose = (p) => p.evaluate(() => {
  window.gpu = document.querySelector('.avatar-3d canvas').getContext('webgl2').getExtension('WEBGL_lose_context');
  window.gpu.loseContext();
});
async function lively(p, name, how) {
  await p.locator('.avatar[data-lista="true"] canvas').waitFor();
  assert.equal(await p.locator('.avatar-3d canvas').count(), 1, 'queda un solo lienzo');
  await p.waitForTimeout(900);
  const [a, , b] = [await p.screenshot(), await p.waitForTimeout(1300), await p.screenshot()];
  await snap(p, name);
  const moved = await changed(a, b, [135, 192, 270, 336]);
  assert.ok(moved > 0.1, `debe moverse (cambió ${moved.toFixed(2)})`);
  step(`${how} (${moved.toFixed(2)})`);
  return b;
}
async function sameFace(p, name, before, how) {
  await snap(p, name);
  const off = await changed(before, await p.screenshot(), [180, 280, 180, 220], 8);
  assert.ok(off < 30, `debe verse una cara donde estaba (cambió ${off.toFixed(2)})`);
  step(`${how} (${off.toFixed(2)})`);
}
async function still(p, ...o) {
  await p.locator('.avatar[data-lista="false"]').waitFor({ timeout: 8000 });
  await p.waitForTimeout(700);
  await sameFace(p, ...o);
}

async function crash3d() {
  console.log('Con Lucía en 3D, si la tarjeta gráfica se cae');
  const { ctx, p } = await open('prueba', '3D sin tarjeta', [], 'avatar=3d', true);
  const before = await lively(p, 'h5-atiende-3d', 'atiende');
  await lose(p);
  await still(p, 'h6-se-cae-3d', before, 'queda el retrato fijo');
  await p.clock.fastForward(10_000);
  await lively(p, 'h7-vuelve-3d', 'no la devuelven: monta otra y vuelve');
  await ctx.close();
}

async function crash() {
  console.log('Con su rostro, si la tarjeta gráfica se cae');
  const { ctx, p, files } = await open('prueba', 'sin tarjeta', [], undefined, true);
  const before = await lively(p, 'h8-atiende', 'atiende');
  await lose(p);
  await still(p, 'h9-se-cae', before, 'queda su retrato');
  await p.evaluate(() => window.gpu.restoreContext());
  await lively(p, 'h10-la-devuelven', 'el navegador la devuelve y sigue viva');

  // Tras varias caídas, Chrome no la devuelve y por un rato tampoco da otra.
  await p.evaluate(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    Object.assign(window, { asked: 0, allow: false });
    HTMLCanvasElement.prototype.getContext = function (kind, ...o) {
      if (kind !== 'webgl2' || this.isConnected || window.allow) return real.call(this, kind, ...o);
      window.asked++;
      return null;
    };
  });
  await lose(p);
  await still(p, 'h11-no-vuelve', before, 'se cae y no vuelve: queda su retrato');
  await p.clock.fastForward(10_000);
  await p.waitForFunction(() => window.asked === 1);
  await p.clock.fastForward(60_000);
  await still(p, 'h12-lo-intenta', before, 'lo intentó y no pudo: sigue su retrato');
  assert.equal(await p.evaluate(() => window.asked), 1, 'no insiste a cada rato');
  await p.evaluate(() => { window.allow = true; });
  await p.clock.fastForward(60_000);
  await lively(p, 'h13-vuelve', 'a los dos minutos lo intenta otra vez y vuelve');
  const photos = files.map((r) => r.url()).filter((u) => /humanos\/.+webp/.test(u));
  assert.equal(new Set(photos).size, photos.length, 'sus fotos no se bajan otra vez');

  // Un choque de verdad, y otros con el retrato ya puesto: el navegador borra los lienzos, también los que no usan la tarjeta.
  const cdp = await browser.newBrowserCDPSession();
  for (let i = 0; i < 3; i++) {
    await cdp.send('Browser.crashGpuProcess');
    await p.waitForTimeout(2500);
  }
  await sameFace(p, 'h14-tres-choques', before, 'tres choques seguidos: sigue su cara');
  await ctx.close();
}

let failed = false;
try {
  await real();
  await broken();
  await crash3d();
  // Al final: después de los choques, Chrome niega la tarjeta un rato a toda la prueba.
  await crash();
  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nEl rostro realista funciona.');
} catch (e) {
  failed = true;
  console.error('\nFALLÓ:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  if (shots) for (const [i, c] of browser.contexts().entries()) for (const [j, p] of c.pages().entries()) await p.screenshot({ path: join(shots, `fallo-${i}-${j}.png`) }).catch(() => undefined);
} finally {
  await browser.close();
  if (server) process.kill(-server.pid);
}
process.exit(failed ? 1 : 0);
