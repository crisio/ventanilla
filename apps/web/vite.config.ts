import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';
import { offline } from './src/pwa/plugin.ts';

const root = import.meta.dirname;
const require = createRequire(import.meta.url);

/** El detector de rostros se sirve desde el propio sitio: nada sale a otra parte. */
function vision() {
  const from = join(dirname(require.resolve('@mediapipe/tasks-vision')), 'wasm');
  const to = resolve(root, 'public/vision');
  mkdirSync(to, { recursive: true });
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
    if (!existsSync(join(to, f))) copyFileSync(join(from, f), join(to, f));
  }
}

/**
 * GitHub Pages no permite cabeceras propias, así que la política va en cada página.
 * Solo se ejecuta código de este sitio y solo se habla con el Worker y con el
 * puente del pinpad, que vive en el mismo equipo.
 */
function csp(): Plugin {
  const api = process.env.VITE_API_URL ? new URL(process.env.VITE_API_URL) : null;
  const connect = ["'self'", 'ws://127.0.0.1:*'];
  if (api) connect.push(api.origin, api.origin.replace(/^http/, 'ws'));
  const policy = [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self' blob: mediastream:",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    `connect-src ${connect.join(' ')} blob: data:`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'ventanilla-csp',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'strict-origin-when-cross-origin' }, injectTo: 'head-prepend' },
    ],
  };
}

/**
 * MediaPipe manda estadísticas de uso a Google. Aquí la cámara no le cuenta nada a
 * nadie: el envío termina en una dirección vacía. Si una versión nueva cambia la
 * dirección, la compilación falla para que alguien lo revise.
 */
function quietVision(): Plugin {
  const log = 'https://odml.pa.googleapis.com/v1/log';
  return {
    name: 'ventanilla-sin-telemetria',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('tasks-vision/vision_bundle')) return;
      if (!code.includes(log)) this.error('MediaPipe cambió a dónde manda sus estadísticas: revise quietVision() en vite.config.ts.');
      return { code: code.replaceAll(log, 'data:,'), map: null };
    },
  };
}

/** Las redes sociales piden la dirección completa de la imagen. `VITE_SITE`: https://…/ventanilla/ */
function site(): Plugin {
  const url = process.env.VITE_SITE?.replace(/\/*$/, '/') ?? process.env.VITE_BASE ?? '/';
  return { name: 'ventanilla-sitio', transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%SITE%', url) } };
}

export default defineConfig(() => {
  vision();
  return {
    root,
    // GitHub Pages sin dominio propio vive en /ventanilla/; con dominio propio, en /.
    base: process.env.VITE_BASE ?? '/',
    plugins: [preact(), quietVision(), site(), csp(), offline(root)],
    // Sin esto, `vite dev` empaqueta MediaPipe por su cuenta y se salta el cambio de arriba.
    optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        // Si algo compartido cae dentro de una página, las otras la abrirían al cargarlo: el tótem terminaba en la consola.
        preserveEntrySignatures: 'strict' as const,
        input: {
          portada: resolve(root, 'index.html'),
          totem: resolve(root, 'totem/index.html'),
          asesor: resolve(root, 'asesor/index.html'),
          demo: resolve(root, 'demo/index.html'),
          recibo: resolve(root, 'recibo/index.html'),
          pagar: resolve(root, 'pagar/index.html'),
        },
      },
    },
    server: { host: '127.0.0.1', port: 5173 },
    // Los 5 s de siempre no alcanzan en una máquina ocupada: los recorridos de cobro son largos.
    test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'], testTimeout: 30_000 },
  };
});
