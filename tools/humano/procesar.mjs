/**
 * De las tomas filmadas al paquete que usa el tótem.
 *
 *   node tools/humano/procesar.mjs <carpeta> [--id lucia] [--name Lucía] [--out carpeta]
 *
 * La carpeta trae `retrato.png` (o .jpg, .webp) y cada toma con su nombre: `reposo.mp4`,
 * `habla.webm`, `boca.mp4`… Sin --out, el paquete queda en apps/web/public/humanos/<id>/.
 *
 * Usa ffmpeg y Playwright, que no son dependencias del proyecto. Si Playwright no está instalado
 * en el repo, se le indica dónde: PLAYWRIGHT=/ruta/a/playwright/index.mjs
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import { FRAME, PACK_FILE, readPack, SHOT_LIST } from '../../packages/core/src/humano.ts';

const root = resolve(import.meta.dirname, '../..');
const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: { id: { type: 'string', default: 'lucia' }, name: { type: 'string', default: 'Lucía' }, out: { type: 'string' } },
});
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
if (positionals.length !== 1) fail('Uso: node tools/humano/procesar.mjs <carpeta> [--id lucia] [--name Lucía] [--out carpeta]');
if (!/^[\w-]{1,64}$/.test(opt.id)) fail('--id lleva solo letras, números y guiones.');
const dir = resolve(positionals[0]);
const out = resolve(opt.out ?? join(root, 'apps/web/public/humanos', opt.id));
const files = readdirSync(dir);
const portrait = files.find((f) => /^retrato\.(png|jpe?g|webp)$/i.test(f));
if (!portrait) fail(`Falta el retrato en ${dir}: retrato.png, .jpg o .webp.`);
const takes = SHOT_LIST.flatMap((s) => {
  const file = files.find((f) => f === `${s.id}.mp4` || f === `${s.id}.webm` || f === `${s.id}.mov`);
  return file ? [{ shot: s, file: join(dir, file) }] : [];
});
if (!takes.length) fail(`No hay tomas en ${dir}. Los nombres: ${SHOT_LIST.map((s) => s.id).join(', ')}.`);

const temp = mkdtempSync(join(tmpdir(), 'humano-'));
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const server = await createServer({
  configFile: resolve(root, 'apps/web/vite.config.ts'),
  // Aparte de la caché de `npm run dev`, para no estorbarse.
  cacheDir: join(tmpdir(), 'ventanilla-humano'),
  server: { port: 5190, strictPort: false, hmr: false, watch: null, forwardConsole: false },
  logLevel: 'error',
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5190/';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const say = (id, state, text = '') => console.log(`  ${id.padEnd(17)} ${state.padEnd(9)} ${text}`);
let bad = false;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.route('**/tomas/*', (r) => r.fulfill({ path: join(temp, new URL(r.request().url()).pathname.split('/').pop()) }));
  await page.goto(`${base}avatar/LICENSE-rocketbox.txt`);
  await page.evaluate(prepare);

  copyFileSync(join(dir, portrait), join(temp, `retrato${extname(portrait).toLowerCase()}`));
  const run = (what, ...args) => page.evaluate(async ([w, a]) => {
    try {
      return { ok: await window.taller[w](...a) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [what, args]);
  const ref = await run('reference', `retrato${extname(portrait).toLowerCase()}`);
  if (ref.error) throw new Error(ref.error);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'retrato.webp'), Buffer.from(ref.ok, 'base64'));
  say('retrato', 'bien');

  const heads = {};
  for (const { shot, file } of takes) {
    const mouth = shot.id === 'boca';
    const problem = normalize(file, join(temp, `${shot.id}.webm`), mouth);
    const r = problem ? { error: problem } : await run(mouth ? 'mouth' : 'clip', shot.id, `${shot.id}.webm`);
    if (r.error) {
      bad ||= shot.essential;
      say(shot.id, 'NO SIRVE', r.error);
      continue;
    }
    const target = join(out, mouth ? 'boca.webp' : `${shot.id}.webm`);
    if (mouth) writeFileSync(target, Buffer.from(r.ok.data, 'base64'));
    else copyFileSync(join(temp, `${shot.id}.webm`), target);
    if (r.ok.head) heads[shot.id] = r.ok.head;
    const notes = [mouth ? `${r.ok.count} bocas de ${r.ok.cell.join('×')}` : '', `${Math.round(statSync(target).size / 1024)} KB`, ...r.ok.problems];
    say(shot.id, r.ok.problems.length ? 'REVISAR' : 'bien', notes.filter(Boolean).join(' · '));
  }

  const pack = await page.evaluate(([id, name]) => window.taller.pack(id, name), [opt.id, opt.name]);
  const missing = SHOT_LIST.filter((s) => s.essential && (s.id === 'boca' ? !pack.mouth : !pack.clips[s.id]));
  if (missing.length) {
    bad = true;
    console.log(`\nFaltan tomas indispensables: ${missing.map((s) => s.id).join(', ')}.`);
  }
  if (!readPack(JSON.parse(JSON.stringify(pack)))) fail('\nEl paquete no quedó completo: sin «reposo» el tótem no tiene qué mostrar.');
  writeFileSync(join(out, PACK_FILE), JSON.stringify(pack));
  const weight = [PACK_FILE, pack.poster, pack.mouth?.file, ...Object.values(pack.clips).map((c) => c.file)].reduce((n, f) => n + (f ? statSync(join(out, f)).size : 0), 0);
  console.log(`\nPaquete en ${out} (${(weight / 1048576).toFixed(1)} MB)`);
  if (existsSync(join(dir, 'verdad.json'))) compare(pack, JSON.parse(readFileSync(join(dir, 'verdad.json'), 'utf8')));
} catch (e) {
  bad = true;
  console.error(e.message);
} finally {
  await browser.close();
  await server.close();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);

/** Mismo tamaño y códec para todas. Devuelve por qué no se pudo, o nada. */
function normalize(from, to, mouth) {
  let info;
  try {
    const raw = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,color_space', '-of', 'json', from], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    info = JSON.parse(raw).streams[0];
  } catch {
    return 'No se pudo abrir el video.';
  }
  if (Math.abs(info.width / info.height / (FRAME.width / FRAME.height) - 1) > 0.03) return `No está en vertical 9:16 (${info.width}×${info.height}).`;
  // A 30 por segundo se deja así: bajarlo a 24 quitaría un cuadro de cada cinco y se vería a saltos.
  const [n, d] = info.r_frame_rate.split('/').map(Number);
  const rate = n / d > 23 && n / d < 30.5 ? info.r_frame_rate : '24';
  // La boca se recorta de aquí: conserva el tamaño original para no perder detalle.
  const width = mouth ? Math.min(1080, Math.max(FRAME.width, info.width)) : FRAME.width;
  const matrix = info.color_space && info.color_space !== 'unknown' ? '' : ':in_color_matrix=bt709';
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', from, '-an', '-sn', '-map', '0:v:0',
    '-vf', `fps=${rate},scale=${width}:${(width * 16) / 9}:flags=lanczos:out_range=tv:out_color_matrix=bt709${matrix},setsar=1,format=yuv420p`,
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:v', 'libvpx-vp9', '-crf', mouth ? '14' : '22', '-b:v', '0', '-deadline', 'good', '-cpu-used', mouth ? '4' : '3', '-row-mt', '1', '-threads', '4', '-g', '48', to,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  return null;
}

/** Con tomas de ensayo se sabe dónde estaba la cabeza de verdad: cuánto se equivoca el seguimiento, en píxeles. */
function compare(pack, truth) {
  if (!pack.mouth) return;
  const [x, y, w, h] = pack.mouth.box;
  const inside = truth.points.flatMap(([px, py], i) => (px > x && px < x + w && py > y && py < y + h ? [i] : []));
  const at = (list, q) => [...list].sort((a, b) => a - b)[Math.floor(q * (list.length - 1))].toFixed(2);
  console.log('\nSeguimiento contra la posición verdadera, en píxeles (mitad / 95 %):');
  for (const [id, clip] of Object.entries(pack.clips)) {
    const real = truth.shots[id];
    if (!real) continue;
    const off = [];
    real.forEach((points, n) => {
      const [a, b, c, d, e, f] = clip.head.slice(n * 6, n * 6 + 6);
      if (a === undefined) return;
      for (const i of inside) {
        const [px, py] = truth.points[i];
        off.push(Math.hypot(a * px + c * py + e - points[i][0], b * px + d * py + f - points[i][1]));
      }
    });
    say(id, at(off, 0.5), at(off, 0.95));
  }
}

/** Corre dentro de la página, con el mismo código que usa la consola. */
async function prepare() {
  const { assemble, Studio } = await import('/src/humano/process.ts');
  const studio = await Studio.open();
  const get = async (name) => (await fetch(`/tomas/${name}`)).blob();
  const base64 = async (blob) => {
    const url = await new Promise((ok) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.readAsDataURL(blob);
    });
    return url.slice(url.indexOf(',') + 1);
  };
  let ref = null;
  const clips = {};
  let mouth = null;
  window.taller = {
    async reference(file) {
      ref = await studio.reference(await get(file));
      return base64(ref.poster);
    },
    async clip(id, file) {
      const r = await studio.clip(ref, id, await get(file));
      clips[id] = r.clip;
      return { problems: r.problems, head: r.clip.head };
    },
    async mouth(_, file) {
      const r = await studio.mouth(ref, await get(file));
      mouth = r.mouth;
      return { problems: r.problems, count: r.mouth.count, cell: r.mouth.cell, data: await base64(r.blob) };
    },
    pack: (id, name) => assemble(id, name, ref, clips, mouth),
  };
}
