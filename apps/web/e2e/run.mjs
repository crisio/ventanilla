/**
 * Recorrido completo en un navegador real, con cámara y micrófono de mentira:
 *   de día  → llega alguien, pide una persona, lo atienden por video, paga y queda reactivado;
 *   en la fila → con la cuenta en pantalla, todos los botones se alcanzan;
 *   de noche → Lucía hace lo mismo sola;
 *   en un teléfono → la demostración de un solo toque, con las reglas de sonido de un iPhone;
 *   con la voz     → en un teléfono, ve una cara y entiende lo que se le dice;
 *   la app         → pagar desde el teléfono, y volver a abrirla sin red.
 *
 *   npm run e2e            compila, sirve dist/ y prueba
 *   E2E_URL=http://… npm run e2e   prueba contra algo que ya está corriendo
 *   SOLO=dia|noche|fono|voz|app   una sola parte
 *   AVATAR=1               con el modelo 3D (lento si no hay GPU)
 *   CAPTURAS=carpeta       guarda una imagen de cada paso
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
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
const API = 'https://api.prueba.test';
const PORT = 5399;
const url = (process.env.E2E_URL ?? `http://localhost:${PORT}`).replace(/\/$/, '');
const run = (args, ready) =>
  new Promise((ok, bad) => {
    // El servidor lo hace esta prueba: ninguna llamada sale de aquí.
    const p = spawn('npx', ['vite', ...args], { cwd: web, stdio: ['ignore', 'pipe', 'inherit'], detached: true, env: { ...process.env, VITE_API_URL: API } });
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
/** Sin red, el navegador anota cada intento como un error. */
let offline = false;
const t0 = Date.now();
const step = (s) => console.log(`  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${s}`);

async function open(ctx, path, name) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() === 'error' && !offline && !/XNNPACK|WebGL|status of 503/.test(m.text())) problems.push(`${name}: ${m.text()}`);
  });
  await p.goto(`${url}/${path}`);
  return p;
}
// Sin GPU el modelo 3D baja a 2 cuadros por segundo; solo se carga para las capturas o con AVATAR=1.
const TOTEM = `totem/?demo&silencio=1${shots || process.env.AVATAR ? '' : '&avatar=fijo'}`;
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
  const desk = await open(ctx, 'asesor/?demo', 'asesor');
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
  const desk = await open(ctx, 'asesor/?demo', 'asesor');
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

const IPHONE = { ...devices['iPhone 14'], ...(shots ? {} : { deviceScaleFactor: 1 }) };
/** Los botones de instalar salen solo en un iPhone de verdad: aquí se le parece en lo que se revisa. */
const apple = () => {
  Object.defineProperty(Navigator.prototype, 'vendor', { get: () => 'Apple Computer, Inc.' });
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 });
};
/** De teléfonos chicos, grandes y uno acostado, ya sin las barras de Safari. */
const SIZES = [[375, 548], [360, 560], [320, 454], [430, 739], [740, 340]];

async function phone() {
  console.log('En un teléfono');
  // Aquí nadie da permiso de cámara ni de micrófono: todo se tiene que poder hacer tocando.
  const safari = await chromium.launch({ args: [...GPU, '--autoplay-policy=document-user-activation-required', '--deny-permission-prompts'] });
  const visit = async (name, before = async () => undefined) => {
    const ctx = await safari.newContext({ ...IPHONE, serviceWorkers: 'block' });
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
    for (const [width, height] of SIZES) {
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
    await k.getByText('Toque una opción').waitFor();
    assert.equal(await k.locator('.yo-chico').count(), 0, 'sin cámara no hay espejo');
    step('sin permiso de cámara ni micrófono, todo se puede tocando');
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

/**
 * Una cara y una voz para los aparatos de mentira de Chromium, hechas con las del propio sitio:
 * un video de un solo cuadro (Y4M) y un sonido (WAV) que habla un momento y después calla.
 */
async function faceAndVoice() {
  const dir = mkdtempSync(join(tmpdir(), 'ventanilla-'));
  const p = await browser.newPage();
  await p.goto(`${url}/recibo/`);
  const [video, sound] = await p.evaluate(async () => {
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
    const W = 480, H = 640;
    const img = await createImageBitmap(await (await fetch('../humanos/daniel/retrato.webp')).blob());
    const g = new OffscreenCanvas(W, H).getContext('2d');
    const k = W / img.width;
    g.drawImage(img, 0, 0, W, img.height * k);
    const px = g.getImageData(0, 0, W, H).data;
    const yuv = new Uint8Array((W * H * 3) / 2);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, [r, gr, b] = [px[i], px[i + 1], px[i + 2]];
      yuv[y * W + x] = 16 + 0.257 * r + 0.504 * gr + 0.098 * b;
      if (y % 2 || x % 2) continue;
      const c = W * H + (y / 2) * (W / 2) + x / 2;
      yuv[c] = 128 - 0.148 * r - 0.291 * gr + 0.439 * b;
      yuv[c + (W * H) / 4] = 128 + 0.439 * r - 0.368 * gr - 0.071 * b;
    }
    const files = Object.values(await (await fetch('../voz/lucia/indice.json')).json());
    const RATE = 48000, a = new OfflineAudioContext(1, RATE * 12, RATE);
    const src = new AudioBufferSourceNode(a, { buffer: await a.decodeAudioData(await (await fetch(`../voz/lucia/${files[0]}`)).arrayBuffer()) });
    src.connect(a.destination);
    src.start(0.7, 0, 2);
    const pcm = Int16Array.from((await a.startRendering()).getChannelData(0), (v) => Math.max(-1, Math.min(1, v)) * 32767);
    const head = new DataView(new ArrayBuffer(44));
    [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']].forEach(([o, t]) => [...t].forEach((c, i) => head.setUint8(o + i, c.charCodeAt(0))));
    head.setUint32(4, 36 + pcm.byteLength, true); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
    head.setUint32(24, RATE, true); head.setUint32(28, RATE * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true); head.setUint32(40, pcm.byteLength, true);
    return [b64(yuv), b64(new Uint8Array([...new Uint8Array(head.buffer), ...new Uint8Array(pcm.buffer)]))];
  });
  await p.close();
  const face = join(dir, 'cara.y4m'), voice = join(dir, 'voz.wav');
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Buffer.from(video, 'base64')]);
  writeFileSync(face, Buffer.concat([Buffer.from('YUV4MPEG2 W480 H640 F10:1 Ip A1:1 C420jpeg\n'), ...Array(10).fill(frame)]));
  writeFileSync(voice, Buffer.from(sound, 'base64'));
  return [`--use-file-for-fake-video-capture=${face}`, `--use-file-for-fake-audio-capture=${voice}`];
}
const senses = async () => chromium.launch({ args: [...GPU, '--autoplay-policy=document-user-activation-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(await faceAndVoice())] });

/** El tótem del teléfono ve a quien lo tiene en la mano y entiende lo que le dice. */
async function voice() {
  console.log('Hablándole, en un teléfono');
  const safari = await senses();
  try {
    const ctx = await safari.newContext({ ...IPHONE, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(40_000);
    await ctx.addInitScript(iphone);
    // `null`: el servidor no pudo.
    const answers = ['quiero pagar mi internet', '', null, 'mil dos', 'sí, quiero pagar'];
    await ctx.route(`${API}/api/demo/escuchar`, (r) => {
      const wav = r.request().postDataBuffer();
      assert.ok(wav.length > 20_000 && wav.length < 480 * 1024 && wav.subarray(0, 4).toString() === 'RIFF', `mandó ${wav.length} bytes`);
      const text = answers.shift();
      return r.fulfill({ status: text === null ? 503 : 200, headers: { 'access-control-allow-origin': '*' }, json: { text: text ?? '' } });
    });
    const p = await open(ctx, 'demo/', 'hablándole');
    const k = p.frameLocator('iframe');
    await k.getByRole('button', { name: 'Empezar' }).tap();
    await k.locator('.yo-chico', { hasText: 'Le veo' }).waitFor();
    step('le ve la cara');
    await k.getByText('Le escucho').waitFor();
    await snap(p, '30-fono-escucha');
    await said(k, /código de cliente/);
    step('entendió «quiero pagar mi internet»');
    await k.getByText('No le escuché bien').waitFor();
    step('un ruido sin palabras: pide que lo repita');
    await k.locator('.cuenta', { hasText: 'Ramón M.' }).waitFor();
    step('entendió «mil dos»');
    await k.locator('.tarjeta').waitFor();
    await k.locator('.tarjeta').tap();
    await k.locator('.aprobado').waitFor();
    step('entendió que sí, y quedó pagado');
    const log = await p.evaluate(() => window.sonido);
    assert.deepEqual(log.filter(([how]) => how !== 'grabada'), [], 'algo no sonó, o no estaba grabado');
  } finally {
    await safari.close();
  }
}

/** La app de pagos: el código una vez, un toque para pagar, y abre sin red. */
async function app() {
  console.log('La app para pagar');
  const safari = await senses();
  try {
    const ctx = await safari.newContext(IPHONE);
    ctx.setDefaultTimeout(20_000);
    await ctx.addInitScript(apple);
    await ctx.route(`${API}/**`, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { text: '' } }));
    const p = await open(ctx, 'pagar/?demo', 'app de pagos');
    /** A lo ancho no se sale nada, y lo que se toca es grande. */
    const fits = async (what) => {
      const was = p.viewportSize();
      for (const [width, height] of SIZES) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(250);
        const bad = await p.evaluate(() => {
          const out = [...document.querySelectorAll('button, input, dialog[open]')].filter((b) => { const q = b.getBoundingClientRect(); return q.width > 0 && (q.left < -1 || q.right > innerWidth + 1 || q.height < 43.5); });
          return [...(document.documentElement.scrollWidth > innerWidth ? ['la página, a lo ancho'] : []), ...out.map((b) => b.textContent || b.className)];
        });
        assert.deepEqual(bad, [], `no cabe en un teléfono de ${width}×${height}: ${what}`);
      }
      await p.setViewportSize(was);
    };
    const code = p.locator('#codigo');
    await fits('el código');
    await code.pressSequentially('9999');
    await p.getByText('No encontramos el 9999').waitFor();
    await code.pressSequentially('2045');
    await p.locator('.deuda-monto', { hasText: '1,599.98' }).waitFor();
    await fits('la cuenta');
    await snap(p, '40-app-cuenta');
    step('con el código sale lo que debe');
    await p.getByRole('button', { name: 'Pagar ahora' }).tap();
    await fits('el cobro');
    await p.getByRole('button', { name: 'Probar un rechazo' }).tap();
    await p.getByText('No se le cobró nada').waitFor();
    assert.deepEqual(await p.locator('.billetera').allInnerTexts().then((t) => t.map((x) => x.replace(/\s+/g, ' '))), ['Pagar con Apple Pay', 'Pagar con Google Pay'], 'en un iPhone, primero la suya');
    await p.getByRole('button', { name: 'Pagar con Apple Pay' }).tap();
    await p.getByText('Su internet está activo').waitFor();
    await fits('el pago aprobado');
    await snap(p, '41-app-aprobado');
    step('un rechazo, otra vez, y quedó pagado');
    await p.getByRole('button', { name: 'Ver mi recibo' }).tap();
    await p.frameLocator('.encima iframe').getByText('Pago simulado').waitFor();
    await p.getByRole('button', { name: 'Volver', exact: true }).tap();
    await p.getByText('Está al día').waitFor();
    step('tiene su recibo');
    await p.getByRole('button', { name: 'Instalar en este teléfono' }).tap();
    await p.getByText('Agregar a inicio').waitFor();
    await fits('cómo instalarla');
    await p.getByRole('button', { name: 'Cerrar' }).tap();

    await p.getByRole('button', { name: 'Cambiar cuenta' }).tap();
    await p.getByRole('button', { name: 'Probar con el 1002' }).tap();
    await p.getByRole('button', { name: /Hable con Lucía/ }).tap();
    const k = p.frameLocator('.encima iframe');
    await k.getByRole('button', { name: 'Empezar' }).tap();
    await k.getByRole('button', { name: 'Pagar mi internet' }).tap();
    await k.locator('.prueba', { hasText: '1002' }).tap();
    await k.getByRole('button', { name: /^Pagar L/ }).tap();
    await k.locator('.tarjeta').tap();
    await k.locator('.aprobado').waitFor();
    await p.getByRole('button', { name: 'Volver', exact: true }).tap();
    await p.getByText('Está al día').waitFor();
    step('lo que cobró Lucía queda pagado en la app');

    await p.evaluate(async () => { await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 50)); });
    await ctx.setOffline(true);
    offline = true;
    await p.reload();
    await p.getByText('Hola, Ramón').waitFor();
    await p.getByText('Está al día').waitFor();
    assert.ok(await p.evaluate(() => document.fonts.check('600 16px Poppins')), 'sin red perdió sus letras');
    step('sin red abre igual y se acuerda de la cuenta');
    await p.goto(`${url}/demo/`);
    await p.frameLocator('iframe').getByRole('button', { name: 'Empezar' }).waitFor();
    await p.frameLocator('iframe').locator('.retrato').waitFor();
    step('la demostración también');
    offline = false;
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
  if (!only || only === 'voz') await voice();
  if (!only || only === 'app') await app();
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
