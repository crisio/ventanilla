/**
 * Saca el retrato fijo de Lucía (fondo transparente) con el mismo código que la
 * dibuja en el tótem, así el retrato y el 3D coinciden al hacer el relevo.
 *
 *   node tools/avatar/poster.mjs
 *
 * Usa Playwright, que no es dependencia del proyecto. Si no está instalado en
 * el repo, se le indica dónde: PLAYWRIGHT=/ruta/a/playwright/index.mjs
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '../..');
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const server = await createServer({
  configFile: resolve(root, 'apps/web/vite.config.ts'),
  server: { port: 5199, strictPort: false, hmr: false },
  logLevel: 'warn',
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5199/';
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`${base}avatar/LICENSE-rocketbox.txt`);
  const data = await page.evaluate(async () => {
    // Azar fijo: el retrato sale igual cada vez.
    let seed = 7;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const { LuciaStage } = await import('/src/avatar/stage.ts');
    document.body.innerHTML = '<div style="position:fixed;inset:0"></div>';
    const stage = new LuciaStage({ assetBase: '/avatar/' });
    stage.setMood('warm');
    stage.setHour(10);
    stage.lookAt({ x: 0, y: 0, distance: 1.1 });
    await stage.mount(document.body.firstElementChild);
    stage.setActive(false);
    const canvas = document.querySelector('canvas');
    // Unos segundos para que se asiente; termina con los ojos abiertos y al frente.
    for (let i = 0; i < 90; i++) stage.step(1 / 30);
    for (let i = 0; i < 90 && (stage.face.blinkAge < 0.6 || stage.body.awayX !== 0); i++) stage.step(1 / 30);
    return canvas.toDataURL('image/webp', 0.9);
  });
  const out = resolve(root, 'apps/web/public/avatar/lucia-poster.webp');
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  writeFileSync(out, bytes);
  console.log(out, `${Math.round(bytes.length / 1024)} KB`);
} finally {
  await browser.close();
  await server.close();
}
