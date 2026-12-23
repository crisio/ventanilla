/**
 * Al revés que `procesar.mjs`: de un paquete publicado a sus 13 imágenes completas, 9:16, como las
 * entregaría Higgsfield. Pega cada recorte en su lugar sobre el retrato. No sale a internet ni gasta.
 *
 *   node tools/humano/imagenes.mjs <carpeta de salida> [--paquete apps/web/public/humanos/lucia]
 *
 * Deja `base.png` y un PNG por foto. Sirven para probar el taller de rostros, y para subir a un
 * servidor propio el rostro que trae el sitio.
 *
 * Usa Playwright, que no es dependencia del proyecto. Si no está instalado en el repo, se le indica
 * dónde: PLAYWRIGHT=/ruta/a/playwright/index.js
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PACK_FILE, readPack } from '../../packages/core/src/humano.ts';

export const LUCIA = resolve(import.meta.dirname, '../../apps/web/public/humanos/lucia');

export async function openBrowser() {
  let playwright;
  try {
    playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
  } catch {
    throw new Error('Falta Playwright: npm i -D playwright && npx playwright install chromium');
  }
  return playwright.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}

/** Devuelve la ruta de cada imagen: `{ base, a, e… }`. Sin `browser` abre uno y lo cierra. */
export async function fullImages(out, { pack: folder = LUCIA, browser } = {}) {
  let pack = null;
  try {
    pack = readPack(JSON.parse(readFileSync(join(folder, PACK_FILE), 'utf8')));
  } catch { /* se dice abajo */ }
  if (!pack) throw new Error(`En ${folder} no hay un paquete que sirva: falta ${PACK_FILE} o no cuadra con el formato.`);
  const read = (file) => readFileSync(join(folder, file), 'base64');
  const own = browser ? null : await openBrowser();
  const page = await (browser ?? own).newPage();
  try {
    mkdirSync(out, { recursive: true });
    const files = {};
    for (const id of ['base', ...Object.keys(pack.photos)]) {
      const png = await page.evaluate(paste, { poster: read(pack.poster), cut: id === 'base' ? null : read(pack.photos[id].file), crop: pack.crop, width: pack.width });
      files[id] = join(out, `${id}.png`);
      writeFileSync(files[id], Buffer.from(png, 'base64'));
    }
    return files;
  } finally {
    await page.close();
    await own?.close();
  }
}

/** Corre dentro de la página. */
async function paste({ poster, cut, crop, width }) {
  const open = async (data) => createImageBitmap(await (await fetch(`data:image/webp;base64,${data}`)).blob());
  const base = await open(poster);
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ink = canvas.getContext('2d');
  ink.drawImage(base, 0, 0);
  // Las medidas del paquete van en su propio cuadro; las imágenes pueden ser más grandes.
  const k = base.width / width;
  if (cut) ink.drawImage(await open(cut), ...crop.map((v) => v * k));
  return canvas.toDataURL('image/png').split(',')[1];
}

if (import.meta.main) {
  const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: { paquete: { type: 'string', default: LUCIA } } });
  if (positionals.length !== 1) {
    console.error('Uso: node tools/humano/imagenes.mjs <carpeta de salida> [--paquete carpeta]');
    process.exit(2);
  }
  try {
    const out = resolve(positionals[0]);
    console.log(`${Object.keys(await fullImages(out, { pack: resolve(opt.paquete) })).length} imágenes en ${out}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
