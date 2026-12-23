/** Todo lo que recibe el Worker. Los nombres coinciden con wrangler.jsonc. */
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('./index.ts');
  }
  interface Env {
    HUB: DurableObjectNamespace<import('./hub-do.ts').HubDO>;
    DB: D1Database;
    /** No existe en las pruebas ni sin conexión: todo lo que la usa tiene plan B. */
    AI?: Ai;
    RL_ACCESO: RateLimit;
    RL_TOKEN: RateLimit;
    RL_VOZ: RateLimit;

    ALLOWED_ORIGINS?: string;
    PAYMENTS_MODE?: string;
    COMPANY?: unknown;

    AUTH_PEPPER?: string;
    SETUP_TOKEN?: string;
    /** Opcionales: la llave de TURN se escribe en la consola y queda en la bóveda (src/vault.ts). */
    TURN_KEY_ID?: string;
    TURN_KEY_API_TOKEN?: string;
  }
}
interface Env extends Cloudflare.Env {}
