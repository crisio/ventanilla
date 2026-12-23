import { afterEach, expect, it, vi } from 'vitest';
import { run } from './azar.ts';

/**
 * Días de tienda al azar: dos tótems, dos asesores, y de todo: cortes de red y de luz, recargas,
 * reinicios del servidor y del puente, terminales que no se apagan cuando se les pide, base caída y
 * secretos cambiados. Al final, lo que cobró el banco y lo que dice el sistema tienen que coincidir.
 *
 * La misma semilla da siempre lo mismo, con la máquina ocupada o no.
 *
 * Tres límites conocidos, todos del lado seguro:
 *   - El primer cobro de un puente recién instalado, si la orden se perdió, espera a una persona.
 *   - Tras un reinicio a medias, "vencido" puede quedar anotado como "cancelado". No hubo cobro.
 *   - Tras un reinicio justo al anotar la tarjeta, puede quedar para revisar un cobro que no se hizo.
 *
 * Para explorar más:  DESDE=1000 HASTA=1500 npx vitest run test/cobros/azar
 */
const from = Number(process.env.DESDE ?? 1);
const to = Number(process.env.HASTA ?? 60);
const KNOWN = [/^I3 .*\(nunca se encendió\)$/, /^I7 \S+ hub=vencido D1=cancelado$/];

afterEach(() => vi.useRealTimers());

it(`semillas ${from} a ${to}`, { timeout: 30 * 60_000 }, async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const failed: string[] = [];
  for (let seed = from; seed <= to; seed++) {
    const { bad: all, log } = await run(seed);
    const bad = all.filter((x) => !KNOWN.some((k) => k.test(x)));
    if (bad.length) failed.push(`semilla ${seed}: ${bad.join('; ')}\n${process.env.TRAZA ? log.join('\n') : ''}`);
  }
  expect(failed.join('\n')).toBe('');
});

it('con el equipo sano, apagar un lector nunca deja dudas', { timeout: 60_000 }, async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const sane = { power: false, secret: false, d1: false, crash: false, review: false, bridge: false, reload: false, cut: false, deaf: false };
  const doubts: string[] = [];
  let off = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const { log, w } = await run(seed, sane);
    off += w.d.all("SELECT id FROM payments WHERE state IN ('cancelado', 'vencido')").length;
    // Con la tarjeta puesta y el banco callado, la duda sí toca.
    for (const { id } of w.d.all("SELECT subject AS id FROM audit WHERE action = 'cobro.incierto'")) if (!log.some((l) => l.endsWith(`TARJETA en ${id}`))) doubts.push(`semilla ${seed}: ${id}`);
  }
  expect(off).toBeGreaterThan(20);
  expect(doubts).toEqual([]);
});
