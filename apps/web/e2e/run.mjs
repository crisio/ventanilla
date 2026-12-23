/**
 * Recorrido completo en un navegador real, con cámara y micrófono de mentira:
 *   de día  → llega alguien, pide una persona, lo atienden por video, paga y queda reactivado;
 *   en la fila → con la cuenta en pantalla, todos los botones se alcanzan;
 *   de noche → Lucía hace lo mismo sola;
 *   en un teléfono → la demostración de un solo toque, con las reglas de sonido de un iPhone.
 *
 *   npm run e2e            compila, sirve dist/ y prueba
 *   E2E_URL=http://… npm run e2e   prueba contra algo que ya está corriendo
 *   SOLO=dia|noche|fono    una sola parte
 *   AVATAR=1               con el modelo 3D (lento si no hay GPU)
 *   CAPTURAS=carpeta       guarda una imagen de cada paso
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const web = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
let chromium, devices;
try {
  ({ chromium, devices } = require('playwright'));
} catch {
  console.error('Falta Playwright: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const shots = process.env.CAPTURAS;
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 5399;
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

const GPU = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({
  args: [
    ...GPU,
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ...(process.env.CARA ? [`--use-file-for-fake-video-capture=${process.env.CARA}`] : []),
  ],
});
const problems = [];
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);

async function open(ctx, path, name) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() === 'error' && !/XNNPACK|WebGL/.test(m.text())) problems.push(`${name}: ${m.text()}`);
  });
  await p.goto(`${url}/${path}`);
  return p;
}
// Sin GPU el modelo 3D baja a 2 cuadros por segundo; solo se carga para las capturas o con AVATAR=1.
const TOTEM = `totem/?silencio=1${shots || process.env.AVATAR ? '' : '&avatar=fijo'}`;
const context = async (clock) => {
  const c = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['camera', 'microphone'] });
  c.setDefaultTimeout(45_000);
  await c.addInitScript((k) => localStorage.getItem('ventanilla.demo.reloj') ?? localStorage.setItem('ventanilla.demo.reloj', k), clock);
  return c;
};
const snap = (p, n) => (shots ? p.screenshot({ path: join(shots, `${n}.png`) }) : null);
const dial = async (p, digits) => {
  for (const d of digits) await p.locator('.teclas button', { hasText: d }).first().click();
};
/** Un botón cortado abajo no se puede tocar: la pantalla no se desliza. Y Lucía tiene que verse con todo y barbilla. */
const fits = async (p, what) => {
  const was = p.viewportSize();
  // Las dos últimas son lo que queda de un iPhone y de uno chico con las barras de Safari, dentro del marco de la demo.
  for (const [width, height] of [[768, 1366], [1080, 1920], [540, 960], [367, 563], [332, 484]]) {
    await p.setViewportSize({ width, height });
    const bad = await p.evaluate(async () => {
      const counter = document.querySelector('.mostrador');
      await Promise.all(counter.getAnimations().map((a) => a.finished));
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const top = counter.getBoundingClientRect().top;
      const cut = [...counter.querySelectorAll('.opcion, .teclas button, .enlace')]
        .filter((b) => { const r = b.getBoundingClientRect(); return r.top < top - 1 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth; })
        .map((b) => b.textContent || b.className);
      return top < innerHeight * 0.255 ? [...cut, 'el mostrador le tapa la cara a Lucía'] : cut;
    });
    assert.deepEqual(bad, [], `no cabe en ${width}×${height}: ${what}`);
  }
  await p.setViewportSize(was);
};
const said = (p, re) => p.locator('.subtitulo', { hasText: re }).waitFor();

async function day() {
  console.log('De día, con una persona');
  const ctx = await context('dia');
  const desk = await open(ctx, 'asesor/', 'asesor');
  await desk.setViewportSize({ width: 1440, height: 900 });
  await desk.getByRole('button', { name: 'Entrar a la consola' }).click();
  await desk.getByRole('button', { name: /Estoy disponible/ }).click();
  step('el asesor quedó disponible');

  const kiosk = await open(ctx, TOTEM, 'tótem');
  await kiosk.getByRole('button', { name: 'Encender' }).click();
  await kiosk.locator('.invitacion').click();
  await said(kiosk, /ayudar/);
  await fits(kiosk, 'el saludo de día');
  await snap(kiosk, '01-saludo');
  await kiosk.getByRole('button', { name: 'Hablar con una persona' }).click();
  await kiosk.locator('.fila').waitFor();
  await fits(kiosk, 'la fila');
  step('el cliente pidió una persona');

  await desk.bringToFront();
  await desk.locator('.boton-atender').waitFor();
  await snap(desk, '02-asesor-llaman');
  await desk.locator('.boton-atender').click();
  await kiosk.bringToFront();
  await kiosk.locator('[data-cerrados="true"]').waitFor();
  await kiosk.waitForFunction(() => {
    const v = document.querySelector('.persona video');
    return document.querySelector('[data-cerrados="false"]') && v && v.videoWidth > 0 && !v.paused;
  });
  await kiosk.waitForTimeout(1200);
  await snap(kiosk, '03-llamada');
  step('se ven cara a cara');

  await desk.bringToFront();
  await desk.waitForFunction(() => [...document.querySelectorAll('video')].some((v) => v.srcObject?.getAudioTracks().length && v.videoWidth > 0));
  await desk.getByLabel('Código o nombre del cliente').fill('1002');
  await desk.keyboard.press('Enter');
  await desk.locator('.boton-cobrar').waitFor();
  await snap(desk, '04-asesor-cuenta');
  assert.match(await desk.locator('.boton-cobrar').innerText(), /999\.99/);
  await desk.locator('.boton-cobrar').click();
  await kiosk.bringToFront();
  await kiosk.locator('.tarjeta').waitFor();
  assert.match(await kiosk.locator('.cobro-monto').innerText(), /999\.99/);
  await fits(kiosk, 'el cobro durante la llamada');
  await snap(kiosk, '05-cobro');
  step('el lector del tótem se encendió por L 999.99');
  assert.ok(await kiosk.locator('.yo-pausa').isVisible(), 'la cámara del cliente debe pausarse mientras paga');
  await desk.bringToFront();
  await desk.getByText('Video en pausa para proteger la clave').waitFor();
  await snap(desk, '06-asesor-cobrando');
  await kiosk.bringToFront();
  await kiosk.locator('.tarjeta').click();
  await kiosk.locator('.aprobado').waitFor();
  await kiosk.waitForTimeout(900);
  await snap(kiosk, '07-aprobado');
  await desk.bringToFront();
  await desk.getByRole('heading', { name: 'Aprobado' }).waitFor();
  await desk.waitForTimeout(600);
  await snap(desk, '08-asesor-aprobado');
  step('pago aprobado en las dos pantallas');

  await desk.getByRole('button', { name: 'Colgar' }).click();
  await kiosk.bringToFront();
  await kiosk.locator('.mostrador:not([data-llamada="true"])').waitFor();
  step('la llamada terminó y Lucía sigue ahí');
  await ctx.close();
}

async function line() {
  console.log('En la fila, con dos facturas en pantalla');
  const ctx = await context('dia');
  const desk = await open(ctx, 'asesor/', 'asesor');
  await desk.getByRole('button', { name: 'Entrar a la consola' }).click();
  await desk.getByRole('button', { name: /Estoy disponible/ }).click();
  const k = await open(ctx, TOTEM, 'tótem en la fila');
  await k.getByRole('button', { name: 'Encender' }).click();
  await k.locator('.invitacion').click();
  await k.getByRole('button', { name: 'Pagar mi internet' }).click();
  await k.locator('.teclado').waitFor();
  await fits(k, 'el teclado');
  await dial(k, '2045');
  await k.locator('.cuenta').waitFor();
  await fits(k, 'la cuenta con dos facturas');
  await k.getByRole('button', { name: 'Hablar con una persona' }).click();
  await k.locator('.fila').waitFor();
  await fits(k, 'la cuenta con dos facturas, en la fila');
  await snap(k, '09-fila-cuenta');
  step('todos los botones se alcanzan');
  await k.getByRole('button', { name: /^Pagar L/ }).click();
  assert.match(await k.locator('.cobro-que').innerText(), /Marta/, 'antes de poner la tarjeta se dice de quién es la factura');
  await fits(k, 'el cobro, en la fila');
  await k.locator('.tarjeta').click();
  await k.locator('.aprobado').waitFor();
  await fits(k, 'el pago aprobado, en la fila');
  await k.getByRole('button', { name: 'Pagar otra cuenta' }).click();
  await k.locator('.teclado').waitFor();
  await dial(k, '4127');
  await k.locator('.cuenta', { hasText: 'Reina' }).waitFor();
  step('el mismo cliente pagó y siguió con otra cuenta');
  await k.getByRole('button', { name: 'No es mi cuenta' }).click();
  await k.locator('.teclado').waitFor();
  step('y pudo decir que no era la suya');
  await ctx.close();
}

async function night() {
  console.log('De noche, Lucía sola');
  const ctx = await context('noche');
  const k = await open(ctx, TOTEM, 'tótem de noche');
  await k.getByRole('button', { name: 'Encender' }).click();
  await k.waitForTimeout(shots ? 4000 : 0);
  await snap(k, '11-noche-reposo');
  await k.locator('.invitacion').click();
  await said(k, /Buenas noches/);
  await snap(k, '12-noche-saludo');
  await k.getByRole('button', { name: 'Pagar mi internet' }).click();
  await k.locator('.teclado').waitFor();
  await dial(k, '1002');
  await k.locator('.cuenta').waitFor();
  await fits(k, 'la cuenta, de noche');
  await snap(k, '13-noche-cuenta');
  step('encontró la cuenta');
  await k.getByRole('button', { name: /^Pagar L/ }).click();
  await k.getByRole('button', { name: 'Probar un rechazo' }).click();
  await k.locator('.cobro-no').waitFor();
  await fits(k, 'el rechazo');
  step('la primera tarjeta fue rechazada');
  await k.getByRole('button', { name: 'Intentar de nuevo' }).click();
  await k.locator('.tarjeta').click();
  await k.locator('.aprobado').waitFor();
  await fits(k, 'el pago aprobado, de noche');
  await snap(k, '14-noche-aprobado');
  step('la segunda pasó y el servicio quedó activo');
  const link = await k.locator('.aprobado-qr').getAttribute('data-enlace');
  const phone = await ctx.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(link);
  await phone.getByText('L 999.99').first().waitFor();
  assert.match(await phone.locator('body').innerText(), /simulado/i, 'un recibo de la demo debe decir que es simulado');
  await snap(phone, '15-recibo');
  await phone.close();
  step('el recibo del QR abre en un teléfono');
  await k.getByRole('button', { name: 'Eso es todo' }).click();
  await k.locator('[data-fase="reposo"]').waitFor();
  step('se despidió y volvió a la espera');
  await ctx.close();
}

/**
 * Lo que Safari hace en un iPhone y aquí no se nota: no deja sonar nada que no haya empezado con
 * un toque, y la lista de voces llega vacía. Anota en la página de arriba todo lo que suena.
 */
const iphone = () => {
  const log = (window.top.sonido ??= []);
  let free = false;
  speechSynthesis.getVoices = () => [];
  speechSynthesis.speak = (u) => {
    free ||= navigator.userActivation.isActive;
    if (free && u.text.trim()) log.push(['navegador', u.text]);
    setTimeout(() => u.onend?.(), 50);
  };
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (...a) {
    if (this.buffer.length > 1) log.push([this.context.state === 'running' ? 'grabada' : 'muda', this.buffer.duration]);
    return start.apply(this, a);
  };
};

async function phone() {
  console.log('En un teléfono');
  const safari = await chromium.launch({ args: [...GPU, '--autoplay-policy=document-user-activation-required'] });
  const visit = async (name, before = async () => undefined) => {
    const ctx = await safari.newContext({ ...devices['iPhone 14'], ...(shots ? {} : { deviceScaleFactor: 1 }) });
    ctx.setDefaultTimeout(45_000);
    await ctx.addInitScript(iphone);
    await before(ctx);
    const p = await open(ctx, 'demo/', name);
    p.on('requestfailed', (q) => q.failure()?.errorText !== 'net::ERR_ABORTED' && problems.push(`${name}: ${q.url()} ${q.failure()?.errorText}`));
    return [p, p.frameLocator('iframe')];
  };
  /** Todo lo que se toca cabe, dentro de su marco, en un teléfono chico, uno grande y uno acostado. */
  const fitsPhone = async (p, what) => {
    const was = p.viewportSize();
    for (const [width, height] of [[375, 548], [360, 560], [320, 454], [430, 739], [740, 340]]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(700);
      const cut = await p.evaluate(() => {
        const inner = document.querySelector('iframe').contentWindow;
        const out = (w) => (b) => { const q = b.getBoundingClientRect(); return q.width > 0 && getComputedStyle(b).visibility === 'visible' && (q.top < -1 || q.left < -1 || q.right > w.innerWidth + 1 || q.bottom > w.innerHeight + 1); };
        return [...(document.documentElement.scrollWidth > innerWidth ? ['la página, a lo ancho'] : []), ...[...document.querySelectorAll('.barra button, .barra a')].filter(out(window)), ...[...inner.document.querySelectorAll('button')].filter(out(inner))].map((b) => b.textContent || b.className);
      });
      assert.deepEqual(cut, [], `no cabe en un teléfono de ${width}×${height}: ${what}`);
    }
    await p.setViewportSize(was);
  };
  const heard = (p) => p.evaluate(() => window.sonido);
  /** Todo sonó, y con la voz grabada: la del navegador es solo el respaldo. */
  const allRecorded = async (p, least) => {
    const log = await heard(p);
    assert.ok(log.length >= least, `solo se oyeron ${log.length} frases`);
    assert.deepEqual(log.filter(([how]) => how !== 'grabada'), [], 'algo no sonó, o no estaba grabado');
  };

  const day = async () => {
    const [p, k] = await visit('teléfono de día');
    await k.locator('.retrato').waitFor();
    await fitsPhone(p, 'el inicio');
    await snap(p, '20-fono-inicio');
    assert.equal(await p.getByText(/consola|guion/i).count(), 0, 'en un teléfono solo está el tótem');
    await k.getByRole('button', { name: 'Empezar' }).tap();
    await said(k, /ayudar/);
    step('un toque, y Lucía saluda sola');
    await fitsPhone(p, 'el saludo');
    await k.getByRole('button', { name: 'Hablar con una persona' }).tap();
    await k.locator('.llamada-dice', { hasText: 'le saluda Daniel' }).waitFor();
    await k.locator('.persona canvas').waitFor();
    await k.getByText('Asesor simulado').waitFor();
    step('contesta el asesor simulado');
    await k.locator('.tarjeta').waitFor();
    await fitsPhone(p, 'el cobro en la llamada');
    await snap(p, '21-fono-cobro');
    await k.getByRole('button', { name: 'Probar un rechazo' }).tap();
    await k.locator('.cobro-no').waitFor();
    await k.locator('.tarjeta').waitFor();
    await k.locator('.tarjeta').tap();
    await k.locator('.llamada-dice', { hasText: 'ya está funcionando' }).waitFor();
    await snap(p, '22-fono-aprobado');
    step('un rechazo, otra tarjeta y quedó pagado');
    await k.locator('.llamada').waitFor({ state: 'detached' });
    await k.locator('.aprobado').waitFor();
    step('se despidió y volvió Lucía');
    await allRecorded(p, 6);
  };

  const night = async () => {
    const [p, k] = await visit('teléfono de noche');
    await p.getByRole('button', { name: 'Noche' }).tap();
    await k.getByText('atiendo yo sola').waitFor();
    await k.getByRole('button', { name: 'Empezar' }).tap();
    await k.getByRole('button', { name: 'Pagar mi internet' }).tap();
    await k.locator('.prueba').waitFor();
    await fitsPhone(p, 'el teclado');
    await k.locator('.prueba', { hasText: '1002' }).tap();
    await k.getByRole('button', { name: /^Pagar L/ }).tap();
    await k.locator('.tarjeta').tap();
    await k.locator('.aprobado').waitFor();
    step('de noche, Lucía cobra sola con el código de prueba');
    await k.getByRole('button', { name: 'Pagar otra cuenta' }).tap();
    await k.locator('.prueba', { hasText: '2045' }).waitFor();
    await dial(k, '9999');
    await said(k, /no encontr/i);
    await allRecorded(p, 5);
    await p.getByRole('button', { name: 'Empezar de nuevo' }).tap();
    await k.getByRole('button', { name: 'Empezar' }).waitFor();
    step('empezar de nuevo');
  };

  /** Un teléfono que abre la página de ayer: se da cuenta y se recarga, una sola vez. */
  const stale = async () => {
    let asked = 0;
    const [p, k] = await visit('teléfono con la página de ayer', (ctx) =>
      ctx.route(/\/demo\/$/, async (route) => {
        if (route.request().isNavigationRequest()) return route.fallback();
        asked++;
        const r = await route.fetch();
        return route.fulfill({ response: r, body: (await r.text()).replace(/assets\/demo-[\w-]+\.js/, 'assets/demo-otra.js') });
      }),
    );
    let loads = 0;
    p.on('load', () => loads++);
    await k.getByRole('button', { name: 'Empezar' }).waitFor();
    await p.waitForTimeout(4000);
    assert.equal(asked, 2, 'pregunta al abrir y después de recargar');
    assert.ok(loads <= 2, `se recargó ${loads} veces`);
    step('la página vieja se cambió sola por la nueva');
  };

  try {
    await Promise.all([day(), night(), stale()]);
  } catch (e) {
    if (shots) for (const [i, c] of safari.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: join(shots, `fallo-fono-${i}.png`) }).catch(() => undefined);
    throw e;
  } finally {
    await safari.close();
  }
}

let failed = false;
try {
  const only = process.env.SOLO;
  if (!only || only === 'dia') await day();
  if (!only || only === 'dia') await line();
  if (!only || only === 'noche') await night();
  if (!only || only === 'fono') await phone();
  assert.deepEqual(problems, [], 'errores en la consola del navegador');
  console.log('\nTodo el recorrido funciona.');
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
