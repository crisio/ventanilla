/** Encender y apagar los programas que necesitan las pruebas con servidor. */
import { spawn } from 'node:child_process';

export const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
/** Lo que esta prueba encendió y tiene que apagar. */
export const alive = new Set();
/** Enciende un programa y espera a que diga que está listo. */
export function start(cmd, args, cwd, ready) {
  const p = spawn(cmd, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  alive.add(p);
  let log = '';
  p.log = () => log;
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => bad(new Error(`${args[1] ?? cmd} no arrancó:\n${log.slice(-1500)}`)), 40_000);
    const on = (d) => {
      log += d;
      if (ready.test(log)) {
        clearTimeout(timer);
        ok(p);
      }
    };
    p.stdout.on('data', on);
    p.stderr.on('data', on);
    p.on('exit', () => alive.delete(p));
  });
}
export const stop = (p, signal = 'SIGTERM') =>
  new Promise((done) => {
    if (!alive.has(p)) return done();
    p.once('exit', done);
    process.kill(-p.pid, signal);
  });
