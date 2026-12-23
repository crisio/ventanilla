import worker from '../src/index.ts';
export { HubDO } from '../src/index.ts';

/**
 * El mismo Worker, con Higgsfield reemplazado por un programa de este equipo. Solo lo enciende
 * `apps/web/e2e/rostro.mjs`: el despliegue publica `src/index.ts`, que no sabe que esto existe.
 */
const HOSTS = /^https:\/\/(api|cdn)\.higgsfield\.ai\//;
const outside = globalThis.fetch;
let stand = '';
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!HOSTS.test(url)) return outside(input, init);
  return outside(url.replace(HOSTS, `${stand}/$1/`), init);
};

export default {
  ...worker,
  fetch(req, env, ctx) {
    stand = (env as unknown as { HIGGSFIELD_DE_ENSAYO: string }).HIGGSFIELD_DE_ENSAYO;
    if (!stand) throw new Error('Falta HIGGSFIELD_DE_ENSAYO');
    return worker.fetch(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
