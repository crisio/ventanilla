import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin, Rolldown } from 'vite';

/** Las que se instalan o se abren desde un teléfono: quedan listas para abrir sin red desde la primera visita. */
const PAGES = ['demo', 'totem', 'pagar', 'recibo'];
/** Lo pesado se guarda cuando alguien lo usa, no de entrada. */
const LIGHT = 120_000;

const print = (x: string | Uint8Array) => createHash('sha256').update(x).digest('hex').slice(0, 10);

function publicFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.endsWith('.txt') || f.name === 'og.png') continue;
    const at = join(f.parentPath, f.name);
    out[relative(dir, at).replaceAll('\\', '/')] = print(readFileSync(at));
  }
  return out;
}

/** Lo que necesita una página para abrir: lo que importa, lo que carga después si pesa poco, sus estilos y sus letras. */
function needs(bundle: Rolldown.OutputBundle, page: string): string[] {
  const seen = new Set<string>();
  const add = (name: string, later: boolean) => {
    const c = bundle[name];
    if (!c || seen.has(name) || (later && c.type === 'chunk' && c.code.length > LIGHT)) return;
    seen.add(name);
    if (c.type !== 'chunk') return;
    c.viteMetadata?.importedCss.forEach((f) => {
      seen.add(f);
      const css = bundle[f];
      if (css?.type === 'asset') for (const [, font] of String(css.source).matchAll(/assets\/([\w.-]+\.woff2)/g)) seen.add(`assets/${font}`);
    });
    c.imports.forEach((i) => add(i, later));
    c.dynamicImports.forEach((i) => add(i, true));
  };
  for (const c of Object.values(bundle)) if (c.type === 'chunk' && c.isEntry && c.facadeModuleId?.replaceAll('\\', '/').endsWith(`/${page}/index.html`)) add(c.fileName, false);
  if (!seen.size) throw new Error(`Falta la página ${page}/ en vite.config.ts.`);
  return [...seen];
}

/** Publica `sw.js` con la lista de lo que trae esta versión. */
export function offline(root: string): Plugin {
  let base = '/';
  return {
    name: 'ventanilla-sin-red',
    apply: 'build',
    configResolved: (c) => void (base = c.base),
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = publicFiles(join(root, 'public'));
        const assets = Object.keys(bundle).filter((f) => f.startsWith('assets/')).sort();
        const shell = [...new Set([...PAGES.map((p) => `${p}/`), ...PAGES.flatMap((p) => needs(bundle, p)), 'humanos/lucia/sonrisa.webp'])];
        const data = { base, version: print(JSON.stringify([assets, files])), shell, assets, files };
        const source = readFileSync(join(root, 'src/pwa/sw.js'), 'utf8').replace('__DATOS__', () => JSON.stringify(data));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  };
}
