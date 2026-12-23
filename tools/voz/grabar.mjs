/**
 * Graba lo que Lucía dice en la demostración, con la misma voz del tótem de verdad.
 *
 * Son dos listas: lo que se oye tocando la pantalla (`indice.json`, que el tótem baja al encender) y
 * lo que además se oye hablándole (`hablado.json`, que se baja frase por frase cuando hace falta).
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
import { answerDemo } from '../../packages/core/src/demo-faq.ts';
import { withoutDigits } from '../../apps/web/src/totem/sin-numeros.ts';
import { DEMO_COMPANY, emptyState, freshDemoStore, Hub, LIMITS, MemoryData, spellDigits } from '../../packages/core/src/index.ts';

const OUT = resolve(import.meta.dirname, '../../apps/web/public/voz/lucia');
const INDEX = join(OUT, 'indice.json');
const SPOKEN = join(OUT, 'hablado.json');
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

/** Lo que la gente dice en cualquier momento. Con esto se llega a casi todo lo que Lucía contesta sobre la cuenta. */
const TALK = [
  'hola', 'quiero hablar con una persona', 'quiero pagar', 'cuánto debo', 'no tengo internet', 'sí, por favor', 'no, gracias', 'gracias', 'eso es todo, adiós', 'repítame, por favor', 'a qué hora abren',
  'ya pagué', 'yo no debo nada', 'no me sé mi código', 'esa no es mi cuenta', 'solo quiero pagar un mes', 'mejor lo dejo para después', 'espéreme un momento', 'no le escucho bien', 'que me llamen',
  'la capital de Francia es París', 'mil dos', 'dos mil cuarenta y cinco', 'cuarenta y uno veintisiete', 'tres mil trescientos diez', 'aceptan efectivo', 'es usted un robot',
];
/** Y lo que preguntan de la empresa: una por cada respuesta de `demo-faq.ts`, y una por cada oficina. */
const ASK = [
  '¿es una persona real?', '¿cómo se llama usted?', '¿qué empresa es esta?', '¿la cámara me graba?', '¿hay fallas hoy?', '¿dónde puedo pagar?', '¿cuándo tengo que pagar?', '¿tienen planes para negocios?', '¿cuánto cuesta la reconexión?',
  'cambiar la clave del wifi', '¿tienen WhatsApp?', '¿cuál es el teléfono?', '¿cuánto cuesta la IP pública?', '¿tienen FireStick?', '¿tienen Disney?', '¿cuánto cuesta la instalación?', '¿cuánto tarda la instalación?',
  '¿cuánto cuesta el paquete premium?', '¿qué canales tienen?', '¿tienen aplicación?', '¿cuál es la página?', '¿el primer mes es gratis?', '¿tienen cobertura?', '¿dónde hay oficinas?', '¿tienen garantía?', '¿qué son los megas?',
  'quiero cambiar de plan', '¿qué planes tienen?', '¿qué requisitos piden?', 'quiero contratar', '¿es fibra óptica?',
  '¿cuánto cuesta el de 250 megas?', '¿cuánto cuesta el de 500 megas?', '¿cuánto cuesta el de 900 megas?', '¿cuánto cuesta el de 1000 megas?',
  ...['San Pedro Sula', 'Chamelecón', 'Santa Rosa', 'Tegucigalpa', 'Choluteca', 'San Marcos', 'Pinalejo', 'Sula', 'Azacualpa', 'Santa Bárbara', 'Cofradía', 'Copán Ruinas', 'La Esperanza', 'La Ceiba', 'El Progreso'].map((t) => `¿tienen oficina en ${t}?`),
];

/** Una visita que se puede copiar y seguir por otro camino. */
async function visit(from, action) {
  let { n, now } = from;
  const out = [];
  const data = new MemoryData(structuredClone(from.store));
  const state = structuredClone(from.state);
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => now, id: () => `i${++n}`, persist: () => undefined, wakeAt: () => undefined, ice: async () => [], simulated: true, interpret: async (text) => answerDemo(text),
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

/** Todo lo que puede hacer quien solo toca la pantalla; con `talk`, también lo que puede decir. */
function options(v, talk) {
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
  // En «inicio» cabe cualquier pregunta; la respuesta es la misma en los demás pasos.
  if (talk) for (const text of s.assistant.step === 'inicio' ? [...TALK, ...ASK] : TALK) list.push([text, ({ kiosk }) => kiosk({ t: 'dice', text })]);
  return list;
}

/** Frase → a cuántos pasos de la bienvenida se oye por primera vez. */
export async function phrases(depth = DEPTH, talk = false) {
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
        if (at < depth) for (const [, go] of options(v, talk)) next.push(await visit(v, go));
      }
      edge = next;
    }
  }
  return found;
}

const fileOf = (text) => `${createHash('sha256').update(text).digest('hex').slice(0, 12)}.mp3`;
const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {});
const index = { ...read(SPOKEN), ...read(INDEX) };
const inOrder = (m) => [...m].sort((a, b) => a[1] - b[1]).map(([text]) => text);
const touched = inOrder(await phrases());
// Hablando se llega a todo en pocos pasos; con más, solo se repiten.
const spoken = inOrder(await phrases(Number(process.env.PASOS_HABLADOS ?? 3), true)).filter((t) => !touched.includes(t));
const all = [...touched, ...spoken];
const missing = all.filter((t) => !index[t] || !existsSync(join(OUT, index[t])));
const letters = (l) => l.reduce((n, t) => n + t.length, 0);
console.log(`${touched.length} frases tocando y ${spoken.length} más hablando (${letters(all)} letras). Faltan ${missing.length} (${letters(missing)} letras).`);
if (process.argv.includes('--lista')) for (const t of missing) console.log(`· ${t}`);

if (process.argv.includes('--grabar')) {
  const { VOZ_API, VOZ_TOKEN } = process.env;
  if (!VOZ_API || !VOZ_TOKEN) throw new Error('Faltan VOZ_API y VOZ_TOKEN.');
  mkdirSync(OUT, { recursive: true });
  const kept = Object.fromEntries(all.filter((t) => !missing.includes(t)).map((t) => [t, index[t]]));
  // En el orden en que se oyen: así también las va bajando el tótem.
  const write = (file, list) => writeFileSync(file, `${JSON.stringify(Object.fromEntries(list.filter((t) => kept[t]).map((t) => [t, kept[t]])), null, 1)}\n`);
  const save = () => {
    write(INDEX, touched);
    write(SPOKEN, spoken);
  };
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
