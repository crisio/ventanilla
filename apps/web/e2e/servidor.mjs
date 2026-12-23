/**
 * Las dos pantallas contra el servidor de verdad (Worker, Durable Object y D1 en este
 * equipo) y el puente del pinpad firmando los cobros. Solo la terminal del banco es de mentira.
 *
 *   npm run e2e:servidor
 *   CAPTURAS=carpeta       guarda una imagen de cada paso
 *
 * Instala desde cero, vincula un tótem, le conecta el lector y cobra: normal, recargando
 * la pantalla con la tarjeta puesta, con el servidor caído y con el puente apagado.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const root = resolve(web, '../..');
const api = join(root, 'apps/api');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const [WEB, API, PIN] = [5398, 8798, 47698];
const site = `http://localhost:${WEB}`;
const tmp = mkdtempSync(join(tmpdir(), 'ventanilla-e2e-'));
const shots = process.env.CAPTURAS;
if (shots) mkdirSync(shots, { recursive: true });
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);

const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
const alive = new Set();
/** Enciende un programa y espera a que diga que está listo. */
function start(cmd, args, cwd, ready) {
  const p = spawn(cmd, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  alive.add(p);
  let log = '';
  p.log = () => log;
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => bad(new Error(`${args[1] ?? cmd} no arrancó:\n${log.slice(-1500)}`)), 40_000);
    const on = (d) => {
      log += d;
      if (ready.test(log)) {
        clearTimeout(timer);
        ok(p);
      }
    };
    p.stdout.on('data', on);
    p.stderr.on('data', on);
    p.on('exit', () => alive.delete(p));
  });
}
const stop = (p, signal = 'SIGTERM') =>
  new Promise((done) => {
    if (!alive.has(p)) return done();
    p.once('exit', done);
    process.kill(-p.pid, signal);
  });

const state = join(tmp, 'estado');
const wrangler = (...a) => execFileSync('npx', ['wrangler', ...a], { cwd: api, env, stdio: 'pipe' });
const always = JSON.stringify({ name: 'Fibra del Valle', schedule: { timeZone: 'America/Tegucigalpa', days: Array(7).fill({ open: 0, close: 1440 }) } });
const server = () =>
  start('npx', ['wrangler', 'dev', '--local', '--port', String(API), '--inspector-port', '0', '--persist-to', state,
    '--var', 'AUTH_PEPPER:pimienta-de-prueba-0123456789', '--var', 'SETUP_TOKEN:clave-de-instalacion', '--var', 'PAYMENTS_MODE:puente',
    '--var', `ALLOWED_ORIGINS:${site}`, '--var', `COMPANY:${always}`], api, /Ready on/);
const pinConfig = join(tmp, 'puente.json');
const bridgeRun = () => start(process.execPath, ['puente.mjs', '--config', pinConfig], join(root, 'tools/pinpad-bridge'), /Escuchando/);

const problems = [];
let expectNoise = false;
function watch(p, name) {
  p.setDefaultTimeout(30_000);
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() !== 'error' || /XNNPACK|WebGL/.test(m.text())) return;
    // Sin inteligencia artificial en este equipo, la voz contesta 503 y el tótem usa la del navegador.
    if (/voz\/decir|503/.test(`${m.location().url} ${m.text()}`)) return;
    if (!expectNoise) problems.push(`${name}: ${m.text()}`);
  });
  return p;
}
const snap = (p, n) => (shots ? p.screenshot({ path: join(shots, `s-${n}.png`) }) : null);

let browser;
let failed = false;
try {
  console.log('Preparando el servidor');
  wrangler('d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state);
  wrangler('d1', 'execute', 'DB', '--local', '--persist-to', state, '--file', 'seed/demo.sql');
  let worker = await server();
  env.VITE_API_URL = `http://localhost:${API}`;
  const dist = join(tmp, 'dist');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: web, env, stdio: 'inherit' });
  await start('npx', ['vite', 'preview', '--outDir', dist, '--port', String(WEB), '--strictPort'], web, /Local/);
  step('servidor y sitio encendidos');

  browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const context = (viewport) => browser.newContext({ viewport, deviceScaleFactor: shots ? 2 : 1, permissions: ['camera', 'microphone'] });
  const desk = watch(await (await context({ width: 1440, height: 900 })).newPage(), 'asesor');
  const kiosk = watch(await (await context({ width: 540, height: 960 })).newPage(), 'tótem');

  await desk.goto(`${site}/asesor/`);
  await desk.getByLabel('Clave de instalación').fill('clave-de-instalacion');
  await desk.getByLabel('Nombre y apellido').fill('Ana Lucía Torres');
  await desk.getByLabel('Usuario').fill('ana');
  await desk.getByLabel('Contraseña').fill('una frase bien larga');
  await desk.getByLabel('Repítala').fill('una frase bien larga');
  await desk.getByRole('button', { name: 'Crear la cuenta y entrar' }).click();
  await desk.getByRole('button', { name: /Estoy disponible/ }).click();
  step('la supervisora creó su cuenta y entró');

  await desk.getByRole('button', { name: /Administrar/ }).click();
  await desk.getByRole('tab', { name: 'Tótems' }).click();
  await desk.getByRole('button', { name: 'Agregar un tótem' }).click();
  await desk.getByLabel('Lugar').fill('Gracias, Lempira');
  await desk.getByLabel('Nombre', { exact: true }).fill('Tótem de la entrada');
  await desk.getByRole('button', { name: 'Agregar y ver el código' }).click();
  const code = (await desk.locator('.codigo-n').innerText()).replace(/\s/g, '');
  await snap(desk, '01-codigo');
  await desk.getByRole('button', { name: 'Listo', exact: true }).click();
  await desk.getByRole('button', { name: 'Conectar lector' }).click();
  await desk.getByRole('button', { name: 'Sí, crearlo' }).click();
  const secret = await desk.locator('.codigo-secreto').innerText();
  await snap(desk, '02-secreto');
  await desk.getByRole('button', { name: 'Ya lo copié' }).click();
  // Una llave inventada: con red, Cloudflare la rechaza; sin red, no contesta. En los dos casos no se guarda.
  await desk.getByRole('tab', { name: 'Llaves' }).click();
  await desk.getByRole('button', { name: 'Escribir la llave' }).click();
  await desk.getByLabel('Identificador').fill('0123456789abcdef0123456789abcdef');
  await desk.getByLabel('Llave', { exact: true }).fill('esta-llave-no-existe-0123456789');
  await desk.getByRole('button', { name: 'Comprobar y guardar' }).click();
  await desk.getByText(/Cloudflare no (aceptó|contestó)/).waitFor({ timeout: 10_000 });
  await snap(desk, '02b-llave');
  await desk.getByRole('button', { name: 'Cancelar' }).click();
  await desk.getByText('Todavía no hay llave').waitFor();
  await desk.getByRole('button', { name: 'Cerrar' }).click();

  execFileSync(process.execPath, ['puente.mjs', 'iniciar', '--origen', site, '--puerto', String(PIN), '--config', pinConfig], { cwd: join(root, 'tools/pinpad-bridge') });
  execFileSync(process.execPath, ['puente.mjs', 'secreto', '--config', pinConfig], { cwd: join(root, 'tools/pinpad-bridge'), input: `${secret}\n` });
  const pin = JSON.parse(readFileSync(pinConfig, 'utf8'));
  writeFileSync(pinConfig, JSON.stringify({ ...pin, simularCobrosReales: true, simulada: { tarjetaMs: 300, bancoMs: 2500 } }));
  let bridge = await bridgeRun();
  step('la bóveda no guarda una llave que no sirve');
  step('tótem creado y puente del pinpad encendido con su secreto');

  const KIOSK = `${site}/totem/?avatar=fijo&silencio=1`;
  await kiosk.goto(KIOSK);
  await kiosk.getByPlaceholder('ABCD-2345').fill(code);
  await kiosk.getByRole('button', { name: 'Vincular' }).click();
  await kiosk.getByRole('button', { name: 'Ajustes del lector' }).click();
  await kiosk.getByLabel('Puerto').fill(String(PIN));
  await kiosk.getByLabel('Clave de la pantalla').fill(pin.token);
  await kiosk.getByRole('button', { name: 'Conectar el lector' }).click();
  await kiosk.getByText('El lector contestó').waitFor();
  await snap(kiosk, '03-ajustes');
  await kiosk.getByRole('button', { name: 'Listo' }).click();
  await kiosk.getByRole('button', { name: 'Encender' }).click();
  await kiosk.locator('.invitacion').click();
  step('tótem vinculado, con el lector conectado');

  const inCall = () => kiosk.waitForFunction(() => {
    const v = document.querySelector('.persona video');
    return document.querySelector('[data-cerrados="false"]') && v && v.videoWidth > 0 && !v.paused;
  });
  /** `leave`: cuántas facturas se dejan sin cobrar. */
  const charge = async (customer, leave = 0) => {
    await desk.bringToFront();
    await desk.getByLabel('Código o nombre del cliente').fill(customer);
    await desk.keyboard.press('Enter');
    await desk.locator('.cuenta', { hasText: customer }).first().waitFor();
    for (let i = 0; i < leave; i++) await desk.locator('.factura').nth(i).click();
    await desk.locator('.boton-cobrar').click();
    await kiosk.bringToFront();
    await kiosk.locator('.cobro[data-paso="espera"]').waitFor();
  };
  const press = (key) => bridge.stdin.write(`${key}\n`);
  const approved = async () => {
    await kiosk.locator('.aprobado').waitFor();
    await desk.bringToFront();
    await desk.getByRole('heading', { name: 'Aprobado' }).waitFor();
  };

  await kiosk.getByRole('button', { name: 'Hablar con una persona' }).click();
  await desk.bringToFront();
  await desk.locator('.boton-atender').click();
  await kiosk.bringToFront();
  await inCall();
  step('se ven cara a cara a través del servidor');

  await charge('1002');
  assert.equal(await kiosk.locator('.tarjeta').count(), 0, 'con lector de verdad no se dibuja la tarjeta de mentira');
  await snap(kiosk, '04-cobro-real');
  press('a');
  await kiosk.locator('.cobro[data-paso="banco"]').waitFor();
  await approved();
  await desk.getByText('ya está reactivado').waitFor();
  const link = await kiosk.locator('.aprobado-qr').getAttribute('data-enlace');
  step('cobro firmado, aprobado y servicio reactivado');

  const phone = watch(await (await context({ width: 390, height: 844 })).newPage(), 'teléfono');
  await phone.goto(link);
  await phone.getByText('L 899.00').first().waitFor();
  assert.match(await phone.locator('body').innerText(), /Ramón M\./);
  await phone.close();
  step('el recibo sale del servidor con su llave');

  // La pantalla se recarga con la tarjeta puesta.
  await desk.getByRole('button', { name: 'Volver a la cuenta' }).click();
  await charge('2045', 1);
  press('a');
  await kiosk.locator('.cobro[data-paso="banco"]').waitFor();
  await kiosk.goto(`${KIOSK}&auto`);
  await approved();
  step('recargar el tótem con la tarjeta puesta no pierde la aprobación');

  // El servidor se cae con la tarjeta puesta y vuelve.
  await desk.getByRole('button', { name: 'Volver a la cuenta' }).click();
  await charge('4127');
  press('a');
  await kiosk.locator('.cobro[data-paso="banco"]').waitFor();
  expectNoise = true;
  await stop(worker, 'SIGKILL');
  await kiosk.waitForTimeout(3500);
  worker = await server();
  await kiosk.locator('.aprobado').waitFor({ timeout: 60_000 });
  step('el banco aprobó con el servidor caído, y al volver quedó registrado');
  await desk.bringToFront();
  await desk.getByRole('heading', { name: 'Aprobado' }).waitFor({ timeout: 60_000 });
  await kiosk.bringToFront();
  await inCall();
  step('la videollamada se recuperó sola');
  expectNoise = false;

  // El puente está apagado: se dice, y no se cobra nada.
  await desk.bringToFront();
  await desk.getByRole('button', { name: 'Volver a la cuenta' }).click();
  expectNoise = true;
  await stop(bridge);
  await desk.getByLabel('Código o nombre del cliente').fill('2045');
  await desk.keyboard.press('Enter');
  await desk.locator('.cuenta', { hasText: '2045' }).first().waitFor();
  await desk.locator('.boton-cobrar').click();
  await desk.getByRole('heading', { name: 'El lector no encendió' }).waitFor();
  await snap(desk, '05-lector-apagado');
  bridge = await bridgeRun();
  step('con el puente apagado, el asesor ve que el lector no encendió');

  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nTodo el recorrido con servidor funciona.');
} catch (e) {
  failed = true;
  console.error('\nFALLÓ:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  if (shots && browser) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: join(shots, `fallo-${i}.png`) }).catch(() => undefined);
} finally {
  await browser?.close();
  for (const p of [...alive]) await stop(p, 'SIGKILL').catch(() => undefined);
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
