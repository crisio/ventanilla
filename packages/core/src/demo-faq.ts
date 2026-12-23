import { DEMO_COMPANY, DEMO_OFFICES, DEMO_PLANS } from './demo-data.ts';
import { megasFromSpeech, normalize } from './numbers.ts';
import { speakSchedule } from './schedule.ts';
import type { Understanding } from './understand.ts';

/**
 * Preguntas generales en la demostración, donde no hay un modelo de lenguaje que las conteste.
 * Todo sale de `knowledge`: lo que ahí no está no se inventa, se dice dónde preguntarlo.
 */
type Rule = [RegExp, string | ((t: string) => string)];

/* ─────────────── planes ─────────────── */

const PLANS = `Hay cuatro planes: ${new Intl.ListFormat('es').format(DEMO_PLANS.map((p, i) => `${p.megas}${i === 0 ? ' Mbps' : ''} a ${p.price}`))} al mes, con impuestos incluidos.`;
const PLAN_NAMES = [/\b(pareja|esencial)\b/, /\bfamiliar favorito\b/, /\bhogar total\b/, /\bgamer\b/];

/** El plan que nombró, por sus megas o por su nombre. Si esa velocidad no existe, van todos. */
function plan(t: string, megas: number | null): string {
  const p = DEMO_PLANS.find((x, i) => (megas === null ? PLAN_NAMES[i]!.test(t) : x.megas === megas));
  if (!p) return PLANS;
  const next = /\bcambi/.test(t) ? ' Para cambiarse, lo ve con un asesor.'
    : /\b(quiero|quisiera|interesa|contrat\w*)\b/.test(t) && !/\bcuanto\b/.test(t) ? ' Se contrata en cualquier oficina, donde el primer mes es gratis, o en asi.hn.' : '';
  return `El de ${p.megas} Mbps se llama ${p.name} y cuesta ${p.price} al mes, con impuestos incluidos.${next}`;
}

/* ─────────────── oficinas ─────────────── */

/** Dónde hay oficina, como lo dice la gente. Sula no es San Pedro Sula. */
const TOWNS: [RegExp, string][] = [
  [/\b(san pedro|sps|los alamos|galerias)\b/, 'San Pedro Sula'],
  [/\bsanta rosa\b/, 'Santa Rosa de Copán'],
  [/\bruinas\b/, 'Copán Ruinas'],
  [/\bchamelecon\b/, 'Chamelecón'],
  [/\btegu(cigalpa|s|z)\b/, 'Tegucigalpa'],
  [/\bcholuteca\b/, 'Choluteca'],
  [/\bsan marcos\b/, 'San Marcos'],
  [/\bpinalejo\b/, 'Pinalejo'],
  [/\bsula\b/, 'Sula'],
  [/\bazacualpa\b/, 'Azacualpa'],
  [/\bsanta barbara\b/, 'Santa Bárbara'],
  [/\bcofradia\b/, 'Cofradía'],
  [/\b(la esperanza|intibuca)\b/, 'La Esperanza'],
];
/** Otros lugares por los que es fácil que pregunten. "Gracias", a secas, no es un lugar. */
const ELSEWHERE = ['La Ceiba', 'Comayagua', 'El Progreso', 'Danlí', 'Juticalpa', 'Siguatepeque', 'Tela', 'Puerto Cortés', 'Choloma', 'Villanueva', 'La Lima', 'Tocoa', 'Trujillo', 'Roatán', 'Ocotepeque', 'Gracias', 'Marcala', 'Yoro', 'La Paz', 'Nacaome', 'Olanchito', 'Catacamas', 'Quimistán', 'La Entrada']
  .map((name): [RegExp, string] => [new RegExp(`\\b(en|de|a|para) ${normalize(name)}\\b`), name]);

const placeIn = (list: [RegExp, string][], t: string): string | undefined => list.find(([rx]) => rx.test(t))?.[1];

function office(t: string): string {
  const open = `${speakSchedule(DEMO_COMPANY.schedule)}.${/\b(donde|direccion|quedan?|como llego)\b/.test(t) ? ' La dirección está en asi.hn.' : ''}`;
  const town = placeIn(TOWNS, t);
  if (town === 'San Pedro Sula') return `En San Pedro Sula hay dos oficinas: Los Álamos y Mall Galerías. Abren ${open}`;
  if (town) return `En ${town} hay oficina. Abre ${open}`;
  if (/\bcopan\b/.test(t)) return `En Copán hay dos oficinas: Santa Rosa de Copán y Copán Ruinas. Abren ${open}`;
  const none = placeIn(ELSEWHERE, t);
  return none ? `En ${none} no hay oficina. Hay en ${DEMO_OFFICES}.` : `Hay 14 oficinas: ${DEMO_OFFICES}.`;
}

function coverage(t: string): string {
  const town = placeIn(TOWNS, t);
  return town ? `En ${town} hay oficina: ahí le revisan si el servicio llega a su dirección. También se revisa en asi.hn.`
    : 'Depende de su dirección. Se la revisan en cualquier oficina, o la consulta en asi.hn.';
}

/* ─────────────── lo demás ─────────────── */

const install = (t: string): string =>
  !/\b(tarda|demora|dura|tiempo|horas|dias)\b/.test(t) && /cuest|cuanto|costo|precio|vale|gratis|cobra|pag/.test(t)
    ? 'El precio de la instalación no lo tengo. Se lo dicen en ventas, al 3270-2550, o en cualquier oficina.'
    : 'Con cobertura confirmada, la instalación se hace en menos de 24 horas.';

/** Gana la primera que coincida. Si nombró un plan, se le contesta por ese antes de pasar a lo general. */
const ABOUT: Rule[] = [
  [/robot|maquina|persona real|eres real|es usted real|inteligencia/, 'Soy una asistente virtual, no una persona. Si prefiere, le busco a alguien de verdad.'],
  [/(?<!\bno (tengo|uso|ando) )\b(whats ?app?|(g?u|w)as+ap)\b/, 'El WhatsApp de ayuda es el 9910-9900. El de ventas es el 3270-2550.'],
  [/\btelefonos?\b|\bnumeros? (de|para) (?!cliente|cuenta|factura|recibo)|\ba que numero\b|\bllamar(les|los)?\b/, 'Atención al cliente es el 2544-0601. Ventas es el 3270-2550.'],
  [/\bip\b/, 'La IP pública se agrega a su plan por L 125 al mes.'],
  [/\bfire ?sti/, 'El FireStick se agrega a su plan por L 125 al mes.'],
  [/disney/, 'Disney+ Standard se agrega a su plan por L 319 al mes, y Disney+ Premium, por L 469.'],
  [/instal|cuanto tarda/, install],
  [/(?<!total )\bpremium\b|\bpaquetes?\b/, 'ASI TV Premium cuesta L 60 al mes, y Premium Plus, L 40. Los dos juntos, L 79.99.'],
  [/canal|television|\btv\b|tele\b|futbol/, 'Todos los planes traen la app ASI TV con más de 115 canales. Con los paquetes adicionales llega hasta 253.'],
  [/primer mes|primera mensualidad|gratis|promocion|oferta/, 'El primer mes es gratis si contrata en una oficina.'],
  [/cobertura|\b(hay|tienen|dan) (servicio|internet|senal|fibra) en\b|^(?!.*\b(tecnicos?|recibos?|facturas?)\b).*\bllegan?( asi| ustedes| el (servicio|internet))? (a|hasta)\b/, coverage],
  [/oficina|sucursal|tienda|agencia|\bdonde (estan|quedan|hay|atienden)\b|ubicad|\b(tienen|hay|estan|atienden) en\b/, office],
  [/garantia/, 'Todos los planes tienen garantía de 30 días.'],
];
const GENERAL: Rule[] = [
  [/\b(que|cuales|cuantos) planes\b|precio|velocidad|\bmegas?\b/, PLANS],
  [/contrat|requisito|nuevo servicio|\bpon(er|en|gan)(me)? (el )?internet\b/, 'Puede contratar en cualquier oficina, donde el primer mes es gratis, o en asi.hn.'],
  [/\bplan|cuesta|\bvale\b/, PLANS],
  [/vence|fecha de pago|cuando (tengo que )?pag/, 'La fecha se la dice un asesor. Si el servicio se suspende por falta de pago, se reactiva solo al pagar.'],
];

export function answerDemo(text: string): Understanding | null {
  const t = normalize(text);
  const reply = (rules: Rule[]): string | undefined => {
    const a = rules.find(([rx]) => rx.test(t))?.[1];
    return typeof a === 'function' ? a(t) : a;
  };
  const megas = megasFromSpeech(text);
  const named = megas !== null || PLAN_NAMES.some((rx) => rx.test(t));
  // Al final, quien contestó solo el lugar: "la de Choluteca".
  const answer = reply(ABOUT) ?? (named ? plan(t, megas) : reply(GENERAL)) ?? (placeIn(TOWNS, t) ? office(t) : undefined);
  return answer === undefined ? null : { intent: 'pregunta', answer };
}
