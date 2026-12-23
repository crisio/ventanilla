import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** Las pruebas corren dentro de workerd, con D1 y Durable Objects locales. Nada sale a la red. */
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
          AUTH_PEPPER: 'pimienta-solo-para-pruebas',
          SETUP_TOKEN: 'instalacion-solo-para-pruebas',
          ALLOWED_ORIGINS: 'https://sitio.prueba, http://localhost:5173',
        },
      },
    })),
  ],
  test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'], testTimeout: 20_000 },
});
