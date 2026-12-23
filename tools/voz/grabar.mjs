/**
 * Graba lo que Lucía dice en la demostración, con la misma voz del tótem de verdad.
 *
 * La demo corre sin servidor, y la voz del navegador suena distinta en cada equipo
 * (en un iPhone puede no sonar). Con estas grabaciones se oye igual en todos.
 *
 *   node --experimental-transform-types tools/voz/grabar.mjs                 cuenta qué falta por grabar; no gasta nada
 *   VOZ_API=https://… VOZ_TOKEN=vt_… node --experimental-transform-types tools/voz/grabar.mjs --grabar
 *
 * VOZ_TOKEN es el de un tótem vinculado. Si cambia una frase de Lucía, esa se vuelve
 * a grabar y la que ya nadie dice se borra. Lo que no esté grabado lo dice el navegador.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withoutDigits } from '../../apps/web/src/totem/sin-numeros.ts';
import { DEMO_COMPANY, emptyState, freshDemoStore, Hub, LIMITS, MemoryData, spellDigits } from '../../packages/core/src/index.ts';

const OUT = resolve(import.meta.dirname, '../../apps/web/public/voz/lucia');
const INDEX = join(OUT, 'indice.json');
/** Las mismas horas de la demo: un martes a mediodía y a las 8:15 de la noche. */
const CLOCKS = [Date.UTC(2026, 11, 22, 18, 20), Date.UTC(2026, 11, 23, 2, 15)];
const KIOSK = { id: 'k', name: 'Tótem', place: 'Oficina' };
/** Nombran a un cliente: aunque sea inventado, el servidor no guarda esas frases. */
const NAMED = /^\p{Lu}\p{Ll}+, (ya encontré|está al día|su cuenta)/u;
const DESK = { id: 'a', name: 'Daniel Reyes', title: 'Asesor' };
const SAMPLES = ['1002', '2045', '4127', '3310'];
/** También un código que no existe. */
const CODES = [...SAMPLES, '9999'];
/** Con más pasos ya no aparece ninguna frase nueva. */
const DEPTH = Number(process.env.PASOS ?? 9);

/** Una visita que se puede copiar y seguir por otro camino. */
async function visit(from, action) {
  let { n, now } = from;
  const out = [];
  const data = new MemoryData(structuredClone(from.store));
  const state = structuredClone(from.state);
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => now, id: () => `i${++n}`, persist: () => undefined, wakeAt: () => undefined, ice: async () => [], simulated: true,
    send: (to, m) => out.push([to, m]),
  }, state);
  const kiosk = (m) => hub.receive(`totem:${KIOSK.id}`, 'ck', m);
  const desk = (m) => hub.receive(`asesor:${DESK.id}`, 'ca', m);
  const wait = (ms) => {
    now += ms;
    return hub.tick();
  };
  await action({ hub, kiosk, desk, wait });
  const says = out.filter(([, m]) => m.t === 'avatar').map(([, m]) => m.say);
  const pay = out.filter(([to, m]) => to.startsWith('totem') && m.t === 'cobro').at(-1)?.[1].payment ?? from.pay;
  return { n, now, store: data.store, state: hub.state ?? state, says, say: says.at(-1) ?? from.say, pay };
}

const session = (v) => Object.values(v.state.sessions)[0];

/** Todo lo que puede hacer quien solo toca la pantalla. */
function options(v) {
  const s = session(v);
  if (!s) return [];
  const list = [];
  const tap = (id, value) => list.push([id + (value ?? ''), ({ kiosk }) => kiosk(value === undefined ? { t: 'toca', id } : { t: 'toca', id, value })]);
  if (s.mode === 'llamada') return [['colgar', ({ desk }) => desk({ t: 'colgar' })]];
  if (v.pay?.state === 'esperando_tarjeta') {
    const done = (outcome) => async ({ kiosk }) => {
      await kiosk({ t: 'pago_avance', paymentId: v.pay.id });
      await kiosk({ t: 'pago_resultado', paymentId: v.pay.id, outcome });
    };
    return [
      ['aprueba', done({ approved: true, authCode: '1', last4: '4242', brand: 'VISA' })],
      ['rechaza', done({ approved: false, reason: 'El banco no aprobó la tarjeta' })],
      ['cancela', ({ kiosk }) => kiosk({ t: 'pago_cancelar', paymentId: v.pay.id })],
      ['vence', ({ wait }) => wait(LIMITS.paymentMs + 1)],
    ];
  }
  for (const c of v.say?.choices ?? []) tap(c.id);
  if (v.say?.view.kind === 'teclado' && v.say.view.what === 'codigo') for (const c of CODES) tap('codigo', c);
  if (v.say?.view.kind === 'teclado' && v.say.view.what === 'telefono') tap('telefono', '98765432');
  if (v.say?.view.kind === 'cuenta') tap('otra_cuenta');
  if (s.mode === 'espera') {
    list.push(['atiende', ({ desk }) => desk({ t: 'atender', sessionId: s.id })]);
    list.push(['espera más', ({ wait }) => wait(LIMITS.nudgeMs + 1)]);
    list.push(['no espera', ({ kiosk }) => kiosk({ t: 'cancelar_espera' })]);
  } else list.push(['calla', ({ kiosk }) => kiosk({ t: 'silencio' })]);
  return list;
}

/** Frase → a cuántos pasos de la bienvenida se oye por primera vez. */
export async function phrases(depth = DEPTH) {
  const found = new Map();
  for (const now of CLOCKS) {
    const day = now === CLOCKS[0];
    const first = await visit({ n: 0, now, store: freshDemoStore(), state: emptyState() }, async ({ hub, kiosk, desk }) => {
      await hub.connectKiosk(KIOSK, 'ck');
      if (day) {
        await hub.connectOperator(DESK, 'ca');
        await desk({ t: 'disponible', on: true });
      }
      await kiosk({ t: 'hola' });
    });
    const seen = new Set();
    let edge = [first];
    for (let at = 0; at <= depth && edge.length; at++) {
      const next = [];
      for (const v of edge) {
        for (const { speech } of v.says) {
          // El código de los clientes de ejemplo sí se repite en voz alta; el de cualquier otro número, no.
          const text = SAMPLES.some((c) => speech.startsWith(`${spellDigits(c)}.`)) ? speech : withoutDigits(speech);
          if (!found.has(text)) found.set(text, at);
        }
        const s = session(v);
        const key = JSON.stringify([s?.mode, s?.assistant, v.pay?.state, v.store.customers.map((c) => [c.status, c.invoices.map((i) => i.status)])]);
        if (seen.has(key)) continue;
        seen.add(key);
        if (at < depth) for (const [, go] of options(v)) next.push(await visit(v, go));
      }
      edge = next;
    }
  }
  return found;
}

const fileOf = (text) => `${createHash('sha256').update(text).digest('hex').slice(0, 12)}.mp3`;
const index = existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : {};
const all = [...(await phrases())].sort((a, b) => a[1] - b[1]).map(([text]) => text);
const missing = all.filter((t) => !index[t] || !existsSync(join(OUT, index[t])));
const letters = (l) => l.reduce((n, t) => n + t.length, 0);
console.log(`${all.length} frases (${letters(all)} letras). Faltan ${missing.length} (${letters(missing)} letras).`);
if (process.argv.includes('--lista')) for (const t of missing) console.log(`· ${t}`);

if (process.argv.includes('--grabar')) {
  const { VOZ_API, VOZ_TOKEN } = process.env;
  if (!VOZ_API || !VOZ_TOKEN) throw new Error('Faltan VOZ_API y VOZ_TOKEN.');
  mkdirSync(OUT, { recursive: true });
  const kept = Object.fromEntries(all.filter((t) => !missing.includes(t)).map((t) => [t, index[t]]));
  // En el orden en que se oyen: así también las va bajando el tótem.
  const save = () => writeFileSync(INDEX, `${JSON.stringify(Object.fromEntries(all.filter((t) => kept[t]).map((t) => [t, kept[t]])), null, 1)}\n`);
  const record = async (text) => {
    const r = await fetch(`${VOZ_API}/api/voz/decir`, {
      method: 'POST', headers: { authorization: `Bearer ${VOZ_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text, personal: NAMED.test(text) }),
    });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    kept[text] = fileOf(text);
    writeFileSync(join(OUT, kept[text]), Buffer.from(await r.arrayBuffer()));
    save();
  };
  // De tres en tres: rápido sin que el modelo de voz se queje.
  const queue = [...missing];
  const work = async () => {
    for (let text = queue.shift(); text; text = queue.shift()) await record(text);
  };
  for (const end of await Promise.allSettled([work(), work(), work()])) {
    if (end.status === 'fulfilled') continue;
    console.error(`Se detuvo: ${end.reason.message}`);
    process.exitCode = 1;
  }
  save();
  for (const old of Object.values(index)) if (!Object.values(kept).includes(old) && existsSync(join(OUT, old))) unlinkSync(join(OUT, old));
  console.log(`${Object.keys(kept).length} frases grabadas en ${OUT}`);
}
