/**
 * Las dos pantallas contra el servidor de verdad (Worker, Durable Object y D1 en este
 * equipo) y el puente del pinpad firmando los cobros. Solo la terminal del banco es de mentira.
 *
 *   npm run e2e:servidor
 *   CAPTURAS=carpeta       guarda una imagen de cada paso
 *
 * Instala desde cero, agrega a alguien que entra con enlace y queda recordado, vincula un tótem, le conecta el lector y cobra: normal, recargando
 * la pantalla con la tarjeta puesta, con el servidor caído y con el puente apagado. Al final, la única supervisora intenta salir.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { alive, env, start, stop } from './encender.mjs';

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

const state = join(tmp, 'estado');
const wrangler = (...a) => execFileSync('npx', ['wrangler', ...a], { cwd: api, env, stdio: 'pipe' });
const always = JSON.stringify({ name: 'ASI Network', schedule: { timeZone: 'America/Tegucigalpa', days: Array(7).fill({ open: 0, close: 1440 }) } });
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
/** El navegador de una persona, con su carpeta: se puede cerrar y volver a abrir como en su computadora. */
let own;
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

  const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  browser = await chromium.launch({ args });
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

  // Agrega a alguien: no hay contraseña, hay un enlace.
  await desk.context().grantPermissions(['camera', 'microphone', 'clipboard-read', 'clipboard-write']);
  await desk.getByRole('button', { name: /Administrar/ }).click();
  await desk.getByRole('tab', { name: 'Asesores' }).click();
  await desk.getByRole('button', { name: 'Agregar un asesor' }).click();
  await desk.getByLabel('Nombre y apellido').fill('Beto Mejía');
  await desk.getByLabel('Usuario o correo').fill('beto@correo.prueba');
  await snap(desk, '00a-agregar');
  await desk.getByRole('button', { name: 'Agregar y ver su enlace' }).click();
  await desk.getByRole('button', { name: 'Copiar enlace' }).click();
  await desk.getByText('Copiado').waitFor();
  const once = await desk.evaluate(() => navigator.clipboard.readText());
  assert.match(once, new RegExp(`^${site}/asesor/#entrar=ve_[\\w-]{43}$`));
  assert.equal(await desk.locator('.enlace-texto').innerText(), once, 'lo copiado es lo que se ve');
  await snap(desk, '00b-enlace');
  await desk.getByRole('button', { name: 'Listo', exact: true }).click();
  const row = desk.locator('.grupo li', { hasText: 'Beto Mejía' });
  await row.getByText('Ningún equipo recordado. Tiene un enlace sin usar').waitFor();
  // El error sale en el formulario, no arriba de una lista larga.
  expectNoise = true;
  await desk.getByRole('button', { name: 'Agregar un asesor' }).click();
  await desk.getByLabel('Nombre y apellido').fill('Otro Beto');
  await desk.getByLabel('Usuario o correo').fill('beto@correo.prueba');
  await desk.getByRole('button', { name: 'Agregar y ver su enlace' }).click();
  await desk.locator('.cajon-forma').getByText('Ya hay alguien con ese usuario').waitFor();
  expectNoise = false;
  await snap(desk, '00b2-repetido');
  await desk.getByRole('button', { name: 'Cancelar' }).click();

  const inside = (p) => p.getByRole('heading', { name: 'Así lo van a ver' }).waitFor();
  const accept = (p) => p.getByRole('button', { name: 'Entrar en este equipo' }).click();
  const openOwn = async () => {
    own = await chromium.launchPersistentContext(join(tmp, 'navegador-de-beto'), { args, viewport: { width: 1200, height: 860 }, permissions: ['camera', 'microphone'] });
    return watch(own.pages()[0], 'beto');
  };
  let beto = await openOwn();
  await beto.goto(once);
  await beto.getByRole('button', { name: 'Entrar en este equipo' }).waitFor();
  assert.equal(beto.url(), `${site}/asesor/`, 'el enlace no se queda en la dirección');
  await beto.reload();
  await beto.getByRole('button', { name: 'Entrar en este equipo' }).waitFor();
  await snap(beto, '00c-llegada');
  await accept(beto);
  await inside(beto);
  await beto.reload();
  await inside(beto);
  await beto.goto(once);
  await inside(beto);
  await own.close();
  beto = await openOwn();
  await beto.goto(`${site}/asesor/`);
  await inside(beto);
  await beto.getByRole('button', { name: 'Salir' }).click();
  await beto.getByRole('button', { name: 'Quedarme' }).click();
  await inside(beto);
  step('entró con el enlace, y sigue dentro al recargar, al volver a abrir el enlace y al cerrar el navegador');

  const second = watch(await (await context({ width: 1200, height: 860 })).newPage(), 'segundo equipo');
  await second.goto(once);
  expectNoise = true;
  await accept(second);
  await second.getByText('Este enlace ya se usó o venció').waitFor();
  await second.getByLabel('Contraseña').waitFor();
  expectNoise = false;
  await snap(second, '00d-gastado');
  step('el mismo enlace no sirve dos veces');

  // Uno que sirve siempre: entra en los equipos que sean. El segundo lo pega con la página ya abierta.
  await row.getByRole('button', { name: 'Enlace nuevo' }).click();
  await desk.getByLabel('Que sirva siempre').check();
  await snap(desk, '00e-siempre');
  await desk.getByRole('button', { name: 'Crear el enlace' }).click();
  const always = await desk.locator('.enlace-texto').innerText();
  await desk.getByRole('button', { name: 'Listo', exact: true }).click();
  await second.goto(always);
  await accept(second);
  await inside(second);
  const third = watch(await (await context({ width: 1200, height: 860 })).newPage(), 'tercer equipo');
  await third.goto(always);
  await accept(third);
  await inside(third);
  await third.goto(always);
  await inside(third);
  await third.goto(always.slice(0, -3));
  await third.getByText('Ese enlace está incompleto').waitFor();
  await snap(third, '00f-incompleto-dentro');
  await third.getByRole('button', { name: 'Seguir como Beto Mejía' }).click();
  await inside(third);
  await third.goto(once);
  await third.getByText('Aquí ya está dentro Beto Mejía').waitFor();
  await snap(third, '00f-ya-dentro');
  await third.getByRole('button', { name: 'Seguir como Beto Mejía' }).click();
  await inside(third);
  step('el enlace que sirve siempre entró en dos equipos');

  // Sale sin internet: se cierra en el servidor cuando vuelve.
  expectNoise = true;
  await third.context().setOffline(true);
  await third.getByRole('button', { name: 'Salir' }).click();
  await third.getByRole('button', { name: 'Sí, salir' }).click();
  await third.getByLabel('Contraseña').waitFor();
  await Promise.all([third.waitForResponse((r) => r.request().method() === 'DELETE' && r.ok()), third.context().setOffline(false)]);
  step('salió sin internet, y la sesión se cerró al volver');
  await second.reload();
  await inside(second);

  await row.getByRole('button', { name: 'Cerrar en todos sus equipos' }).click();
  await desk.getByRole('button', { name: 'Sí, cerrar en todos' }).click();
  await row.getByText('Se cerraron 2 sesiones de Beto Mejía. Su enlace ya no sirve.').waitFor();
  await row.getByText('Ningún equipo recordado.', { exact: true }).waitFor();
  await snap(desk, '00g-cerrados');
  await second.getByText('Su sesión terminó').waitFor();
  await beto.reload();
  await beto.getByText('Este equipo ya no está recordado').waitFor();
  await third.goto(always);
  await accept(third);
  await third.getByText('Este enlace ya se usó o venció').waitFor();
  await own.close();
  for (const p of [second, third]) await p.context().close();
  expectNoise = false;
  await desk.locator('.grupo li', { hasText: '(usted)' }).getByRole('button', { name: 'Enlace para otro equipo' }).click();
  await desk.getByRole('button', { name: 'Crear el enlace' }).click();
  const anas = await desk.locator('.enlace-texto').innerText();
  await desk.getByRole('button', { name: 'Cerrar', exact: true }).click();
  step('cerrar todos sus equipos lo sacó, y su enlace tampoco sirve ya');

  await snap(desk, '00z-sin-totems');
  // Sin tótems, el botón está ahí mismo y lleva directo a los datos.
  await desk.getByRole('button', { name: 'Agregar un tótem' }).click();
  await desk.getByLabel('Lugar').fill('Santa Rosa de Copán');
  await desk.getByLabel('Nombre', { exact: true }).fill('Tótem de la entrada');
  await desk.getByRole('button', { name: 'Agregar y ver el código' }).click();
  const code = (await desk.locator('.codigo-n').innerText()).replace(/\s/g, '');
  await snap(desk, '01-codigo');
  // En una pantalla chica el aviso queda arriba, lejos del botón: se trae a la vista.
  expectNoise = true;
  await desk.setViewportSize({ width: 390, height: 500 });
  await desk.route('**/api/totems/*/codigo', (r) => r.abort());
  await desk.getByRole('button', { name: 'Dar código nuevo' }).click();
  await desk.getByText('No hay conexión con el servidor. Intente otra vez.').waitFor();
  await desk.waitForFunction(() => document.querySelector('.cajon .problema').getBoundingClientRect().top >= 0, null, { timeout: 5000 });
  await desk.unroute('**/api/totems/*/codigo');
  await desk.setViewportSize({ width: 1440, height: 900 });
  expectNoise = false;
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
  await desk.getByRole('button', { name: 'Agregar la de Twilio' }).click();
  await desk.getByLabel('Service SID').fill(`VA${'0'.repeat(32)}`);
  await desk.getByLabel('API Key SID').fill(`SK${'0'.repeat(32)}`);
  await desk.getByLabel('API Key Secret').fill('esta-llave-no-existe-0123456789');
  await desk.getByRole('button', { name: 'Comprobar y guardar' }).click();
  await desk.getByText(/Twilio no (aceptó|contestó)/).waitFor({ timeout: 15_000 });
  await snap(desk, '02c-twilio');
  // Con la llave puesta, «Probar» pregunta a qué teléfono. Twilio se imita: aquí no se manda nada.
  const trial = [];
  await desk.route('**/api/boveda/sms', (r) => r.fulfill({ json: { sms: { source: 'boveda', hint: '0000', savedAt: Date.now(), savedBy: 'Ensayo' } } }));
  await desk.route('**/api/boveda/sms/probar', (r) => { trial.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  await desk.getByRole('button', { name: 'Comprobar y guardar' }).click();
  await desk.getByText('Twilio la aceptó').waitFor();
  await desk.getByRole('button', { name: 'Probar', exact: true }).click();
  await desk.getByLabel('Celular de Honduras').fill('9999-0000');
  await snap(desk, '02d-twilio-probar');
  await desk.getByRole('button', { name: 'Mandar', exact: true }).click();
  await desk.getByText('Twilio lo mandó al 9999-0000').waitFor();
  assert.deepEqual(trial, [{ phone: '9999-0000' }]);
  await snap(desk, '02e-twilio-lista');
  await desk.unroute('**/api/boveda/sms');
  await desk.unroute('**/api/boveda/sms/probar');
  await desk.getByRole('button', { name: 'Cerrar' }).click();

  execFileSync(process.execPath, ['puente.mjs', 'iniciar', '--origen', site, '--puerto', String(PIN), '--config', pinConfig], { cwd: join(root, 'tools/pinpad-bridge') });
  execFileSync(process.execPath, ['puente.mjs', 'secreto', '--config', pinConfig], { cwd: join(root, 'tools/pinpad-bridge'), input: `${secret}\n` });
  const pin = JSON.parse(readFileSync(pinConfig, 'utf8'));
  writeFileSync(pinConfig, JSON.stringify({ ...pin, simularCobrosReales: true, simulada: { tarjetaMs: 300, bancoMs: 2500 } }));
  let bridge = await bridgeRun();
  step('la bóveda no guarda una llave que no sirve');
  step('la llave de Twilio se escribe y se prueba con un teléfono');
  step('tótem creado y puente del pinpad encendido con su secreto');

  const KIOSK = `${site}/totem/?avatar=fijo&silencio=1`;
  await kiosk.goto(KIOSK);
  await kiosk.getByPlaceholder('ABCD-2345').fill(code);
  await kiosk.getByRole('button', { name: 'Vincular' }).click();
  await kiosk.getByRole('button', { name: 'Lector de tarjetas' }).click();
  await kiosk.getByLabel('Puerto').fill(String(PIN));
  await kiosk.getByLabel('Clave de la pantalla').fill(pin.token);
  await kiosk.getByRole('button', { name: 'Conectar el lector' }).click();
  await kiosk.getByText('El lector contestó').waitFor();
  await snap(kiosk, '03-ajustes');
  await kiosk.getByRole('button', { name: 'Listo' }).click();
  await kiosk.locator('.ventana img').waitFor();
  await snap(kiosk, '03-encender');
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

  // La misma cuenta en otro equipo: pregunta antes de encender la cámara y de quitarle la llamada al primero.
  expectNoise = true;
  const other = watch(await (await context({ width: 1200, height: 860 })).newPage(), 'otro equipo de Ana');
  await other.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.cameras = 0;
    navigator.mediaDevices.getUserMedia = (c) => { window.cameras++; return real(c); };
  });
  await other.goto(anas);
  await accept(other);
  const elsewhere = (p) => p.getByRole('heading', { name: 'Esta cuenta está en una llamada en otro equipo' }).waitFor();
  await elsewhere(other);
  await other.getByRole('button', { name: 'Ver si ya terminó' }).click();
  await other.getByText('Todavía está en la llamada.').waitFor();
  await snap(other, '03a-en-otro-equipo');
  assert.equal(await other.evaluate(() => window.cameras), 0, 'no se enciende la cámara sin preguntar');
  assert.ok(await desk.getByRole('button', { name: 'Colgar' }).isVisible(), 'el primero sigue en la llamada');
  await other.getByRole('button', { name: 'Seguir la llamada aquí' }).click();
  await other.getByRole('button', { name: 'Colgar' }).waitFor();
  await desk.bringToFront();
  await snap(desk, '03b-se-abrio-en-otro');
  await desk.getByRole('button', { name: 'Seguir aquí' }).click();
  await elsewhere(desk);
  await desk.getByRole('button', { name: 'Seguir la llamada aquí' }).click();
  await desk.getByRole('button', { name: 'Colgar' }).waitFor();
  await other.context().close();
  await kiosk.bringToFront();
  await inCall();
  expectNoise = false;
  step('en otro equipo pregunta antes de seguir la llamada, y se puede traer de vuelta');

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
  await phone.getByText('L 999.99').first().waitFor();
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

  // Queda una sola supervisora, y entra con enlace: nada la deja fuera sin que lo sepa.
  await desk.getByRole('button', { name: 'Colgar' }).click();
  await desk.getByRole('button', { name: /Administrar/ }).click();
  await desk.getByRole('tab', { name: 'Asesores' }).click();
  const add = async (p, name, user, role) => {
    await p.getByRole('button', { name: 'Agregar un asesor' }).click();
    await p.getByLabel('Nombre y apellido').fill(name);
    await p.getByLabel('Usuario o correo').fill(user);
    await p.getByLabel('Puede').selectOption(role);
    await p.getByRole('button', { name: 'Agregar y ver su enlace' }).click();
    return p.locator('.enlace-texto').innerText();
  };
  const sofia = watch(await (await context({ width: 1440, height: 900 })).newPage(), 'sofía');
  await sofia.goto(await add(desk, 'Sofía Paz', 'sofia@correo.prueba', 'supervisor'));
  await accept(sofia);
  await sofia.getByRole('button', { name: /Administrar/ }).click();
  await sofia.getByRole('tab', { name: 'Asesores' }).click();
  await sofia.locator('.grupo li', { hasText: 'Ana Lucía Torres' }).getByRole('button', { name: 'Quitar' }).click();
  await sofia.getByRole('button', { name: 'Sí, quitar' }).click();
  await sofia.locator('.grupo li', { hasText: 'Ana Lucía Torres' }).waitFor({ state: 'detached' });
  const carlas = await add(sofia, 'Carla Núñez', 'carla@correo.prueba', 'asesor');
  await sofia.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await sofia.getByRole('button', { name: 'Salir' }).click();
  await sofia.getByRole('button', { name: 'Sí, salir' }).click();
  await sofia.getByRole('heading', { name: 'Nadie más puede entrar a administrar' }).waitFor();
  await snap(sofia, '06-ultima-puerta');
  await sofia.getByRole('button', { name: 'Quedarme' }).click();
  // Prueba en su navegador el enlace que acaba de hacer.
  await sofia.goto(carlas);
  await sofia.getByText('nadie podrá volver a entrar a administrar').waitFor();
  await snap(sofia, '07-ultima-llegada');
  await sofia.getByRole('button', { name: 'Seguir como Sofía Paz' }).click();
  await inside(sofia);
  await sofia.reload();
  await inside(sofia);
  step('la única supervisora no se queda fuera sin saberlo');

  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nTodo el recorrido con servidor funciona.');
} catch (e) {
  failed = true;
  console.error('\nFALLÓ:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  if (shots && browser) for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: join(shots, `fallo-${i}.png`) }).catch(() => undefined);
} finally {
  await browser?.close();
  await own?.close().catch(() => undefined);
  for (const p of [...alive]) await stop(p, 'SIGKILL').catch(() => undefined);
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
