/**
 * Tomas de ensayo, sin gastar un centavo: Lucía en 3D hace el papel de la persona filmada.
 *
 *   node tools/humano/ensayo.mjs <carpeta> [toma toma…]
 *
 * Deja `retrato.png`, un .webm por toma y `verdad.json`, con la posición exacta de la cabeza en
 * cada cuadro: con eso `procesar.mjs` mide cuánto se equivoca el seguimiento. Trae a propósito
 * los defectos del video generado: otro color, otro encuadre y algo de grano en cada toma.
 *
 * Usa ffmpeg y Playwright, que no son dependencias del proyecto. Si Playwright no está instalado
 * en el repo, se le indica dónde: PLAYWRIGHT=/ruta/a/playwright/index.mjs
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { FRAME, SHOT_LIST } from '../../packages/core/src/humano.ts';

const FPS = 24;
const [dir, ...only] = process.argv.slice(2);
if (!dir) {
  console.error('Uso: node tools/humano/ensayo.mjs <carpeta> [toma toma…]');
  process.exit(2);
}
const out = resolve(dir);
mkdirSync(out, { recursive: true });

/** Lo que hace en cada toma. `at` son segundos; lo que no se diga queda en calma. */
const ACTING = {
  reposo: { blinks: [1.3, 3.5] },
  escucha: { mood: 'attentive', listen: true, nods: [[2.2, 1]], blinks: [1.2, 3.7] },
  habla: { talk: true, beats: [0.8, 1.9, 3.1], blinks: [1.5, 3.6] },
  boca: { say: true, blinks: [2.5, 6.2] },
  calida: { mood: 'warm', blinks: [1.1, 3.8] },
  piensa: { mood: 'thinking', look: [0.7, -2.2], blinks: [0.9, 3.9] },
  preocupada: { mood: 'concerned', nods: [[2, 1.1]], blinks: [1.4, 3.6] },
  alegre: { mood: 'joy', blinks: [1, 3.4] },
  reposo2: { breath: 1.2, blinks: [0.9, 2.9] },
  habla2: { talk: true, beats: [1, 2.4], nods: [[1.7, 0.9]], blinks: [2.1, 4] },
  'habla-calida': { mood: 'warm', talk: true, beats: [0.7, 2.2], nods: [[3, 0.6]], blinks: [1.6, 3.7] },
  'habla-preocupada': { mood: 'concerned', talk: true, nods: [[1.4, 0.8]], beats: [2.8], blinks: [1.2, 3.5] },
  'habla-alegre': { mood: 'joy', talk: true, beats: [0.8, 1.8, 2.9], nods: [[2.2, 0.8]], blinks: [1.3, 3.8] },
  saluda: { mood: 'warm', gesture: 'wave', blinks: [2.4] },
  asiente: { nods: [[0.6, 1.1], [1.4, 1]], blinks: [2.1] },
  presenta: { gesture: 'present', look: [0, -1.6], blinks: [1.9] },
  agradece: { mood: 'warm', gesture: 'thanks', nods: [[1.2, 1.3]], blinks: [2.6] },
};
/** Pasa por todas las formas de la boca, despacio. */
const SPEECH = 'Mamá papa, efe fumo. Ufa, iba uno. Bebé feo, vi mi foto. Año, tubo, uva, piso. Efímero, ahí muy bien. Pau fue a México.';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const server = await createServer({
  configFile: resolve(import.meta.dirname, '../../apps/web/vite.config.ts'),
  // Aparte de la caché de `npm run dev`, para no estorbarse.
  cacheDir: join(tmpdir(), 'ventanilla-humano'),
  server: { port: 5190, strictPort: false, hmr: false, watch: null, forwardConsole: false },
  logLevel: 'error',
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5190/';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: FRAME.width, height: FRAME.height }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`${base}avatar/LICENSE-rocketbox.txt`);
  await page.evaluate(director, { frame: FRAME, fps: FPS, speech: SPEECH });
  const png = (data) => Buffer.from(data.split(',')[1], 'base64');
  writeFileSync(join(out, 'retrato.png'), png(await page.evaluate(() => window.ensayo.portrait())));

  const file = join(out, 'verdad.json');
  const truth = { fps: FPS, points: await page.evaluate(() => window.ensayo.points), shots: {} };
  if (only.length) try { truth.shots = JSON.parse(readFileSync(file, 'utf8')).shots; } catch { /* primera vez */ }

  for (const [i, shot] of SHOT_LIST.entries()) {
    if (only.length && !only.includes(shot.id)) continue;
    const t0 = Date.now();
    const total = shot.seconds * FPS;
    await page.evaluate(([acting, seconds, seed]) => window.ensayo.start(acting, seconds, seed), [ACTING[shot.id], shot.seconds, 11 + i * 37]);
    // Tinte y brillo propios: dos tomas generadas nunca salen del mismo color.
    const tint = [0, 1, 2].map((c) => (1 + 0.022 * Math.sin(i * 2.4 + c * 2.1)).toFixed(4));
    const ff = spawn('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', `${FPS}`, '-i', 'pipe:0',
      '-vf', `colorchannelmixer=rr=${tint[0]}:gg=${tint[1]}:bb=${tint[2]},noise=alls=4:allf=t,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`,
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-deadline', 'good', '-cpu-used', '5', '-row-mt', '1', '-threads', '3', '-g', `${FPS}`,
      join(out, `${shot.id}.webm`),
    ], { stdio: ['pipe', 'inherit', 'inherit'] });
    truth.shots[shot.id] = [];
    for (let n = 0; n < total; n++) {
      const { image, points } = await page.evaluate((k) => window.ensayo.frame(k), n);
      truth.shots[shot.id].push(points);
      if (!ff.stdin.write(png(image))) await once(ff.stdin, 'drain');
    }
    ff.stdin.end();
    const [code] = await once(ff, 'exit');
    if (code !== 0) throw new Error(`ffmpeg terminó con ${code} en ${shot.id}`);
    writeFileSync(file, JSON.stringify(truth));
    console.log(`  ${shot.id.padEnd(17)} ${total} cuadros en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} finally {
  await browser.close();
  await server.close();
}

/** Corre dentro de la página. Usa el mismo escenario del tótem y le gobierna el tiempo, la cámara y los labios. */
async function director({ frame, fps, speech }) {
  const { LuciaStage } = await import('/src/avatar/stage.ts');
  const { sampleVisemes, textToVisemes, fitToDuration } = await import('/src/avatar/visemes-es.ts');
  const { width: W, height: H, eyes } = frame;
  let seed = 7;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px`;
  document.body.replaceChildren(host);
  const stage = new LuciaStage({ assetBase: '/avatar/' });
  stage.setHour(10);
  await stage.mount(host);
  stage.setActive(false);
  const { rig, face, body, camera, renderer, shared } = stage;
  // Parpadea cuando se le dice: el retrato y los extremos de cada toma van con los ojos abiertos.
  face.nextBlink = Infinity;
  const bones = rig.head.skeleton.bones;

  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const pose = () => ({
    q: bones.map((b) => b.quaternion.clone()),
    p: bones.map((b) => b.position.clone()),
    w: new Map(stage.weights.entries()),
    eye: shared.uEyeRot.value.map((m) => m.clone()),
    lids: shared.uLids.value.toArray(),
  });
  const setPose = (a, b, body, face) => {
    bones.forEach((bone, i) => {
      bone.quaternion.copy(a.q[i]).slerp(b.q[i], body);
      bone.position.copy(a.p[i]).lerp(b.p[i], body);
    });
    const names = new Set([...a.w.keys(), ...b.w.keys()]);
    stage.weights.clear();
    for (const n of names) stage.weights.set(n, (a.w.get(n) ?? 0) + ((b.w.get(n) ?? 0) - (a.w.get(n) ?? 0)) * face);
    shared.uEyeRot.value.forEach((m, k) => m.elements.forEach((_, j) => (m.elements[j] = a.eye[k].elements[j] + (b.eye[k].elements[j] - a.eye[k].elements[j]) * face)));
    shared.uLids.value.fromArray(a.lids.map((v, k) => v + (b.lids[k] - v) * face));
    rig.applyMorphs(stage.weights);
    rig.root.updateMatrixWorld(true);
  };

  // `step` avanza y dibuja: aquí solo se le deja avanzar, y se dibuja aparte.
  const draw = renderer.render.bind(renderer);
  renderer.render = () => undefined;
  const advance = (seconds) => {
    for (let i = 0; i < seconds * fps; i++) stage.step(1 / fps);
  };
  stage.lookAt({ x: 0, y: 0, distance: 1.1 });
  advance(4);
  const neutral = pose();
  const d = 1.45;
  const visible = 0.95;
  const place = () => {
    camera.fov = (2 * Math.atan(visible / 2 / d) * 180) / Math.PI;
    camera.aspect = W / H;
    camera.position.set(0, rig.eyeLevel.y + (eyes - 0.5) * visible, d);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };

  // Puntos pegados a la cabeza: vértices de la cara en el retrato, vistos desde el hueso.
  setPose(neutral, neutral, 0, 0);
  place();
  const headBone = rig.bone('Head');
  const toHead = headBone.matrixWorld.clone().invert();
  const v = rig.eyeLevel.clone();
  const local = [];
  const project = (p) => {
    v.copy(p).applyMatrix4(headBone.matrixWorld).project(camera);
    return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
  };
  const count = rig.head.geometry.getAttribute('position').count;
  const front = [];
  for (let i = 0; i < count; i += 40) {
    const p = rig.head.getVertexPosition(i, v.clone()).applyMatrix4(rig.head.matrixWorld);
    front.push(p);
  }
  const nose = Math.max(...front.map((p) => p.z));
  for (const p of front) if (p.z > nose - 0.075 && Math.abs(p.x) < 0.065) local.push(p.applyMatrix4(toHead));

  // Pared de cal: un degradado y manchas suaves.
  const wall = new OffscreenCanvas(W, H);
  {
    const c = wall.getContext('2d');
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#4a67b4');
    g.addColorStop(1, '#2b458f');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 500; i++) {
      const [x, y, r] = [Math.random() * W, Math.random() * H, 30 + Math.random() * 120];
      const s = c.createRadialGradient(x, y, 0, x, y, r);
      const tone = Math.random() < 0.5 ? '255,255,255' : '10,20,60';
      s.addColorStop(0, `rgba(${tone},.035)`);
      s.addColorStop(1, `rgba(${tone},0)`);
      c.fillStyle = s;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }
  const sheet = document.createElement('canvas');
  sheet.width = W;
  sheet.height = H;
  const ink = sheet.getContext('2d');
  /** `zoom` alrededor del centro y corrimiento en píxeles: el encuadre propio de cada toma. */
  const compose = ({ zoom, dx, dy }) => {
    place();
    draw(stage.scene, camera);
    ink.setTransform(zoom, 0, 0, zoom, W / 2 - (W / 2) * zoom + dx, H / 2 - (H / 2) * zoom + dy);
    ink.drawImage(wall, 0, 0);
    ink.drawImage(renderer.domElement, 0, 0, W, H);
    ink.setTransform(1, 0, 0, 1, 0, 0);
  };
  const still = { zoom: 1, dx: 0, dy: 0 };
  const mouth = { visemes: new Float32Array(15), level: 0, activity: 0 };
  let take = null;

  window.ensayo = {
    points: local.map(project),
    portrait() {
      setPose(neutral, neutral, 0, 0);
      compose(still);
      return sheet.toDataURL('image/png');
    },
    start(acting, seconds, s) {
      seed = s;
      const spoken = acting.say ? fitToDuration(textToVisemes(speech), seconds - 1.2) : null;
      take = {
        acting, seconds, spoken, time: -1,
        // Siempre algo más cerca que el retrato: así el corrimiento no deja ver el borde.
        drift: { zoom: 1.013 + 0.005 * Math.sin(s), dx: 3.5 * Math.sin(s * 1.7), dy: 4 * Math.cos(s * 2.3) },
      };
      stage.setMood(acting.mood ?? 'neutral');
      stage.setListening(acting.listen ?? false);
      const [x, y] = acting.look ?? [0, 0];
      // Hablar con los labios juntos: el cuerpo habla y la boca espera.
      stage.speech = acting.talk || acting.say
        ? {
            ended: false, accents: [], time: 0, stop() {}, tick() {},
            sample(o) {
              if (spoken) sampleVisemes(spoken, take.time - 0.6, o.visemes);
              else o.visemes.fill(0).fill(1, 0, 1);
              const on = !spoken || (take.time > 0.55 && take.time < seconds - 0.55);
              o.level = spoken && on ? 0.8 : 0;
              o.activity = on ? 1 : 0;
              mouth.visemes.set(o.visemes);
            },
          }
        : null;
      stage.lookAt({ x: 0, y: 0, distance: 1.1 });
      advance(1);
      stage.lookAt({ x, y, distance: 1.1 });
      take.time = 0;
    },
    frame(n) {
      const { acting, seconds, spoken } = take;
      const t = n / fps;
      const now = (at) => Math.round(at * fps) === n;
      for (const at of acting.blinks ?? []) if (now(at)) face.blink();
      for (const at of acting.beats ?? []) if (now(at)) { body.beat(1); face.accent(1); }
      for (const [at, k] of acting.nods ?? []) if (now(at)) body.nod(k);
      if (acting.gesture && n === 4) stage.gesture(acting.gesture);
      if (acting.breath && now(acting.breath)) body.inhale();
      if (acting.look && now(seconds * 0.55)) stage.lookAt({ x: 0, y: 0, distance: 1.1 });
      take.time = t;
      face.nextBlink = Infinity;
      stage.step(1 / fps);
      const live = pose();
      const held = new Map(live.w);
      if (spoken) {
        // El modelo casi no redondea en la u, y una persona sí.
        const round = mouth.visemes[14] ?? 0;
        live.w.set('mouthPucker', Math.min(1, (live.w.get('mouthPucker') ?? 0) + 0.55 * round));
        live.w.set('mouthFunnel', Math.min(1, (live.w.get('mouthFunnel') ?? 0) + 0.3 * round));
        live.w.set('jawOpen', Math.min(1, (live.w.get('jawOpen') ?? 0) + 0.1 * round));
      } else {
        // Los labios quedan juntos: solo sonríen o se aprietan.
        for (const k of live.w.keys()) if (/^viseme|^jaw|^mouth(?!Smile|Press|Frown|Left)/.test(k)) live.w.set(k, 0);
      }
      const e = smooth(0, 0.55, t) * smooth(0, 0.55, seconds - 1 / fps - t);
      // En «boca» casi no se mueve nada más que la boca.
      setPose(neutral, live, spoken ? 0.12 * e : e, e);
      compose(take.drift);
      const points = local.map(project).map(([x, y]) => {
        const { zoom, dx, dy } = take.drift;
        return [+((x - W / 2) * zoom + W / 2 + dx).toFixed(2), +((y - H / 2) * zoom + H / 2 + dy).toFixed(2)];
      });
      const image = sheet.toDataURL('image/jpeg', 0.96);
      // El escenario sigue desde donde iba, no desde lo que se dibujó.
      live.w = held;
      setPose(live, live, 0, 0);
      return { image, points };
    },
  };
}
