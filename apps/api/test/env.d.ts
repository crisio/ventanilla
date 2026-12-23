declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}
declare module '*.sql?raw' {
  const text: string;
  export default text;
}
declare module '*.md?raw' {
  const text: string;
  export default text;
}
/** Solo lo que usa la prueba del puente, para no traer los tipos de Node a un Worker. */
declare module 'node:crypto' {
  interface Hmac { update(text: string): Hmac; digest(encoding: 'hex'): string }
  export function createHmac(algorithm: 'sha256', secret: string): Hmac;
}
