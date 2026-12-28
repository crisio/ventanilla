/**
 * La app del cliente contra el servidor de verdad: un teléfono que nadie vinculó, y la consola del asesor.
 *
 *   npm run e2e:app
 *   CAPTURAS=carpeta       guarda una imagen de cada paso
 *
 * Entra con su código y el que le llega al teléfono, paga con su billetera, habla con Lucía, pasa con una
 * persona por video, esa persona le cobra, y al salir el teléfono queda olvidado.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { alive, env, start, stop } from './encender.mjs';

const web = resolve(import.meta.dirname, '..');
const api = resolve(web, '../api');
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const [WEB, API] = [5399, 8799];
const site = `http://localhost:${WEB}`;
const tmp = mkdtempSync(join(tmpdir(), 'ventanilla-app-'));
const shots = process.env.CAPTURAS;
if (shots) mkdirSync(shots, { recursive: true });
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);
const snap = (p, n) => (shots ? p.screenshot({ path: join(shots, `a-${n}.png`) }) : null);

const problems = [];
let expectNoise = false;
function watch(p, name) {
  p.setDefaultTimeout(30_000);
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    // Sin inteligencia artificial en este equipo, la voz contesta 503 y se usa la del navegador.
    if (m.type() !== 'error' || expectNoise || /XNNPACK|WebGL|voz\/decir|503/.test(`${m.location().url} ${m.text()}`)) return;
    problems.push(`${name}: ${m.text()}`);
  });
  return p;
}

let browser;
let failed = false;
try {
  console.log('Preparando el servidor');
  const state = join(tmp, 'estado');
  const wrangler = (...a) => execFileSync('npx', ['wrangler', ...a], { cwd: api, env, stdio: 'pipe' });
  const db = (sql) => JSON.parse(wrangler('d1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql))[0].results;
  wrangler('d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state);
  wrangler('d1', 'execute', 'DB', '--local', '--persist-to', state, '--file', 'seed/demo.sql');
  const always = JSON.stringify({ name: 'ASI Network', schedule: { timeZone: 'America/Tegucigalpa', days: Array(7).fill({ open: 0, close: 1440 }) } });
  await start('npx', ['wrangler', 'dev', '--local', '--port', String(API), '--inspector-port', '0', '--persist-to', state,
    '--var', 'AUTH_PEPPER:pimienta-de-prueba-0123456789', '--var', 'SETUP_TOKEN:clave-de-instalacion', '--var', 'PAYMENTS_MODE:simulado',
    '--var', `ALLOWED_ORIGINS:${site}`, '--var', `COMPANY:${always}`], api, /Ready on/);
  env.VITE_API_URL = `http://localhost:${API}`;
  const dist = join(tmp, 'dist');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: web, env, stdio: 'inherit' });
  await start('npx', ['vite', 'preview', '--outDir', dist, '--port', String(WEB), '--strictPort'], web, /Local/);
  step('servidor y sitio encendidos');

  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--autoplay-policy=document-user-activation-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  const desk = watch(await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['camera', 'microphone'] })).newPage(), 'asesor');
  const hand = await browser.newContext({ ...devices['iPhone 14'], ...(shots ? {} : { deviceScaleFactor: 1 }), permissions: ['camera', 'microphone'] });
  await hand.addInitScript(() => Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' }));
  // Sin GPU el modelo 3D baja a 2 cuadros por segundo: solo se carga para las capturas.
  if (!shots) await hand.addInitScript(() => { if (/\/totem\/$/.test(location.pathname)) history.replaceState(null, '', `${location.href}&avatar=fijo`); });
  const phone = watch(await hand.newPage(), 'teléfono');

  await desk.goto(`${site}/asesor/`);
  await desk.getByLabel('Clave de instalación').fill('clave-de-instalacion');
  await desk.getByLabel('Nombre y apellido').fill('Ana Lucía Torres');
  await desk.getByLabel('Usuario').fill('ana');
  await desk.getByLabel('Contraseña').fill('una frase bien larga');
  await desk.getByLabel('Repítala').fill('una frase bien larga');
  await desk.getByRole('button', { name: 'Crear la cuenta y entrar' }).click();
  await desk.getByRole('button', { name: /Estoy disponible/ }).click();
  await desk.getByRole('heading', { name: 'Nadie está esperando' }).waitFor();
  step('la asesora está disponible, sin ningún tótem vinculado');

  /** Nada se sale a lo ancho y lo que se toca es grande, en un teléfono chico y en uno grande. */
  const fits = async (what) => {
    const was = phone.viewportSize();
    for (const [width, height] of [[375, 548], [320, 454], [430, 739]]) {
      await phone.setViewportSize({ width, height });
      await phone.waitForTimeout(250);
      const bad = await phone.evaluate(() => [
        ...(document.documentElement.scrollWidth > innerWidth ? ['la página, a lo ancho'] : []),
        ...[...document.querySelectorAll('button, input, dialog[open]')].filter((b) => { const q = b.getBoundingClientRect(); return q.width > 0 && (q.left < -1 || q.right > innerWidth + 1 || q.height < 43.5); }).map((b) => b.textContent || b.className),
      ]);
      assert.deepEqual(bad, [], `no cabe en un teléfono de ${width}×${height}: ${what}`);
    }
    await phone.setViewportSize(was);
  };
  const code = phone.locator('#codigo');

  await phone.goto(`${site}/pagar/`);
  await phone.getByRole('heading', { name: 'Entre a su cuenta' }).waitFor();
  await fits('la entrada');
  await snap(phone, '01-entrada');
  expectNoise = true;
  await code.pressSequentially('9999');
  await phone.getByText('No encontramos ese código').waitFor();
  expectNoise = false;
  await code.pressSequentially('1002');
  await phone.getByText('teléfono que termina en 21').waitFor();
  assert.equal(await phone.getByText('Ramón').count(), 0, 'antes de comprobarlo no se dice de quién es');
  await phone.locator('.mensaje').waitFor();
  await fits('el código del teléfono');
  await snap(phone, '02-codigo');
  expectNoise = true;
  const pin = (await phone.locator('.mensaje b').innerText()).replace(/\D/g, '');
  await code.pressSequentially(pin === '000000' ? '111111' : '000000');
  await phone.getByText('Le quedan 4 intentos').waitFor();
  expectNoise = false;
  await code.pressSequentially(pin);
  await phone.getByText('Hola, Ramón').waitFor();
  await phone.locator('.deuda-monto', { hasText: '999.99' }).waitFor();
  await fits('la cuenta');
  await snap(phone, '03-cuenta');
  await phone.reload();
  await phone.locator('.deuda-monto', { hasText: '999.99' }).waitFor();
  step('entró con su código y el de su teléfono, y queda recordado');

  await phone.getByRole('button', { name: 'Pagar ahora' }).tap();
  await fits('con qué pagar');
  await snap(phone, '04-pagar');
  await phone.getByRole('button', { name: 'Probar un rechazo' }).tap();
  await phone.getByText('El banco no autorizó la tarjeta. No se le cobró nada.').waitFor();
  await phone.getByRole('button', { name: 'Pagar con Google Pay' }).tap();
  await phone.getByText('la cara o la huella').waitFor();
  await snap(phone, '05-confirmar');
  await phone.getByText('Su internet está activo').waitFor();
  await fits('el pago aprobado');
  await snap(phone, '06-aprobado');
  await phone.getByRole('button', { name: 'Ver mi recibo' }).tap();
  const paper = phone.frameLocator('.encima iframe');
  await paper.getByText('Google Pay, tarjeta terminada en 4242').waitFor();
  await snap(phone, '07-recibo');
  await phone.getByRole('button', { name: 'Volver', exact: true }).tap();
  await phone.getByText('Está al día').waitFor();
  assert.deepEqual(db("SELECT state, brand, requested_by FROM payments ORDER BY created_at"), [{ state: 'rechazado', brand: 'Apple Pay', requested_by: 'app' }, { state: 'aprobado', brand: 'Google Pay', requested_by: 'app' }]);
  assert.equal(db("SELECT status FROM customers WHERE code = '1002'")[0].status, 'activo');
  step('un rechazo, después Google Pay, y el servidor le reactivó el internet');
  await phone.getByRole('button', { name: 'Volver a empezar la demostración' }).tap();
  await phone.locator('.deuda-monto', { hasText: '999.99' }).waitFor();

  // Con Lucía: ya sabe quién es.
  const k = phone.frameLocator('.encima iframe');
  await phone.getByRole('button', { name: /Hable con Lucía/ }).tap();
  await k.getByRole('button', { name: 'Empezar' }).tap();
  await k.getByText('Ramón').first().waitFor();
  await k.getByRole('button', { name: 'Pagar mi internet' }).waitFor();
  await snap(phone, '08-lucia');
  assert.equal(await desk.getByRole('heading', { name: 'Nadie está esperando' }).count(), 1, 'con Lucía no se molesta a nadie');
  await k.getByRole('button', { name: 'Pagar mi internet' }).tap();
  await k.getByRole('button', { name: /^Pagar L/ }).tap();
  await k.locator('.cobro-app').waitFor();
  await phone.waitForTimeout(400);
  await snap(phone, '09-lucia-cobro');
  await k.getByRole('button', { name: 'No pagar ahora' }).tap();
  await k.getByText('Cobro cancelado').waitFor();
  step('Lucía le saluda por su nombre y no le pide ningún código');
  await phone.getByRole('button', { name: 'Volver', exact: true }).tap();

  // Con una persona, de un toque.
  await phone.getByRole('button', { name: /Hable con una persona/ }).tap();
  await k.getByRole('button', { name: 'Empezar' }).tap();
  await desk.bringToFront();
  await desk.getByRole('heading', { name: 'Ramón M. llama desde la app' }).waitFor();
  await desk.getByText('Código 1002, comprobado con su teléfono').waitFor();
  await snap(desk, '10-llama');
  await desk.locator('.boton-atender').click();
  await phone.bringToFront();
  await phone.waitForFunction(() => {
    const d = document.querySelector('.encima iframe').contentDocument;
    const v = d.querySelector('.persona video');
    return d.querySelector('[data-cerrados="false"]') && v && v.videoWidth > 0 && !v.paused;
  });
  assert.deepEqual(await phone.evaluate(() => document.querySelector('.encima iframe').contentDocument.querySelector('.yo video').srcObject.getTracks().map((t) => `${t.kind} ${t.readyState}`).sort()), ['audio live', 'video live'], 'en la llamada manda cámara y micrófono');
  await snap(phone, '11-llamada');
  await desk.bringToFront();
  await desk.waitForFunction(() => { const v = document.querySelector('.cliente video'); return v && v.videoWidth > 0 && !document.querySelector('.cortina'); });
  await desk.getByRole('heading', { name: 'Ramón Antonio Mejía Rivera' }).waitFor();
  await snap(desk, '12-consola-llamada');
  step('se ven y se oyen, y la cuenta ya estaba abierta');

  await desk.getByRole('button', { name: /Cobrar en su teléfono/ }).click();
  await desk.getByRole('heading', { name: 'El cobro está en su teléfono' }).waitFor();
  await snap(desk, '13-consola-cobro');
  await phone.bringToFront();
  await k.getByRole('button', { name: 'Pagar con Apple Pay' }).waitFor();
  await phone.waitForTimeout(400);
  await snap(phone, '14-cobro-en-llamada');
  await k.getByRole('button', { name: 'Pagar con Apple Pay' }).tap();
  await k.locator('.aprobado').waitFor();
  await phone.waitForTimeout(1600);
  await snap(phone, '15-pagado-en-llamada');
  assert.match(await k.getByRole('link', { name: 'Ver mi recibo' }).getAttribute('href'), /\/recibo\/\?id=[\w-]+&k=[\w-]+$/);
  await desk.bringToFront();
  await desk.getByRole('heading', { name: 'Aprobado' }).waitFor();
  assert.equal(await desk.getByText(/lector/i).count(), 0, 'con un teléfono no se habla de ningún lector');
  step('la asesora mandó el cobro a su teléfono y lo pagó con Apple Pay');

  // Cierra la app a media llamada: la consola lo sabe en el acto.
  await phone.bringToFront();
  await phone.getByRole('button', { name: 'Volver', exact: true }).tap();
  await phone.getByText('Está al día').waitFor();
  await desk.bringToFront();
  await desk.getByText('El cliente colgó').waitFor({ timeout: 4000 });
  await snap(desk, '16-colgo');
  step('al volver a su cuenta la llamada se cierra, y ya dice que está al día');

  // En la fila, y el teléfono se queda sin red de golpe.
  await phone.bringToFront();
  await phone.getByRole('button', { name: /Hable con una persona/ }).tap();
  await k.getByRole('button', { name: 'Empezar' }).tap();
  await desk.bringToFront();
  await desk.locator('.boton-atender').waitFor();
  await phone.close();
  await desk.locator('.boton-atender').waitFor({ state: 'detached', timeout: 60_000 });
  step('si el teléfono desaparece, sale de la fila solo');

  const later = watch(await hand.newPage(), 'teléfono');
  await later.goto(`${site}/pagar/`);
  await later.getByText('Está al día').waitFor();
  await later.getByRole('button', { name: 'Salir' }).tap();
  await later.getByRole('button', { name: 'Sí, salir' }).tap();
  await later.getByRole('heading', { name: 'Entre a su cuenta' }).waitFor();
  await later.waitForTimeout(500);
  assert.equal(db('SELECT COUNT(*) AS n FROM app_sessions')[0].n, 0, 'al salir no queda ninguna llave');
  await later.goto(`${site}/totem/?app`);
  await later.getByRole('link', { name: 'Entrar a la app' }).waitFor();
  step('al salir, el teléfono queda olvidado');

  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nLa app con servidor funciona.');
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
