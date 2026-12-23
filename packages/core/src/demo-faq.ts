import { DEMO_COMPANY, DEMO_OFFICES, DEMO_PLANS } from './demo-data.ts';
import { megasFromSpeech, normalize } from './numbers.ts';
import { speakSchedule } from './schedule.ts';
import { WHEN_PAY, WHERE_PAY, type Understanding } from './understand.ts';

/**
 * Preguntas generales en la demostración, donde no hay un modelo de lenguaje que las conteste.
 * Todo sale de `knowledge`: lo que ahí no está no se inventa, se dice dónde preguntarlo.
 */
type Rule = [RegExp, string | ((t: string) => string)];

/** Lo que se vende y ASI no publica. */
const SALES = 'Ese dato no lo tengo. Se lo dan en ventas, al 3270-2550.';
/** Lo que es del servicio que ya tiene. */
const SUPPORT = 'Para eso, llame a atención al cliente, al 2544-0601.';
const DUE = 'La fecha se la dice un asesor. Si el servicio se suspende por falta de pago, se reactiva solo al pagar.';

/* ─────────────── planes ─────────────── */

const PLANS = `Hay cuatro planes: ${new Intl.ListFormat('es').format(DEMO_PLANS.map((p, i) => `${p.megas}${i === 0 ? ' Mbps' : ''} a ${p.price}`))} al mes, con impuestos incluidos.`;
/** También el más barato y el más rápido, que son el primero y el último. */
const PLAN_NAMES = [/\b(pareja|esencial|mas (barat|economic)[oa]s?)\b/, /\bfamiliar favorito\b/, /\bhogar total\b/, /\b(gamer|mas (rapid|veloz|car)[oa]?s?)\b/];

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

/** Solo dijo el lugar: "la de Choluteca", "vivo en Santa Rosa". Si dijo algo más, no preguntó por la oficina. */
const JUST = new Set('y en la el a de para por aqui soy somos vivo vivimos estoy vengo oficina esta sula copan cortes señorita gracias'.split(' '));
const onlyPlace = (t: string): boolean => TOWNS.some(([rx]) => rx.test(t) && t.replace(rx, '').split(' ').every((w) => w === '' || JUST.has(w)));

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
  const where = !town ? 'cualquier oficina' : town === 'San Pedro Sula' ? 'las oficinas de San Pedro Sula' : `la oficina de ${town}`;
  return `Depende de su dirección. Se la revisan en ${where}, o la consulta en asi.hn.`;
}

/* ─────────────── lo demás ─────────────── */

const install = (t: string): string =>
  !/\b(tardan?|demoran?|dura|tiempo|horas|dias)\b/.test(t) && /cuest|cuanto|costo|precio|vale|gratis|cobra|pag/.test(t)
    ? 'El precio de la instalación no lo tengo. Se lo dicen en ventas, al 3270-2550, o en cualquier oficina.'
    : 'Con cobertura confirmada, la instalación se hace en menos de 24 horas.';

/** Gana la primera que coincida. Si nombró un plan, se le contesta por ese antes de pasar a lo general. */
const ABOUT: Rule[] = [
  [/robot|maquina|persona real|eres real|es usted real|inteligencia/, 'Soy una asistente virtual, no una persona. Si prefiere, le busco a alguien de verdad.'],
  [/\bcomo se llama( usted)?$|\bcual es su nombre\b|\bquien es usted\b/, `Me llamo ${DEMO_COMPANY.assistantName}. Soy la asistente virtual de ${DEMO_COMPANY.name}.`],
  [/\bque empresa es\b|\bson de (tigo|claro)\b|\bquienes son\b/, 'Esto es ASI Network, una empresa hondureña con más de 17 años de dar internet.'],
  // Lo mismo que dice la pantalla del tótem cuando no hay nadie.
  [/\bcamara\b|\bgraba(n|ndo)?\b/, 'La cámara solo nota que hay alguien enfrente. No graba ni reconoce a nadie.'],
  // Va antes que los lugares: "¿hay falla en Santa Rosa?" no pregunta por la oficina.
  [/\bfallas?\b|\baverias?\b|\bhay (algun |muchos )?(problemas?|inconvenientes?)\b|\barregl\w+|\breparando\b|\bmantenimiento\b|\b(caid|lent)[oa]s?\b|\bse (fue|cayo) (la|el)\b/, 'No puedo ver las fallas de cada lugar. Si no tiene internet, dígamelo y lo revisamos con su código, o llame al 2544-0601.'],
  [WHERE_PAY, 'Aquí mismo, con tarjeta de crédito o débito. También en línea, en la app ASI Connect o en cualquier oficina.'],
  [WHEN_PAY, DUE],
  // Lo que se vende y no está publicado.
  [/\bpara( \w+){0,2} (negocios?|empresas?|pulperias?|taller(es)?|hotel|escuela|iglesia|restaurante)\b|\bpara (mi |una? )?(oficinas?|tiendas?|local(es)?)\b|\b(mi|una?) (negocio|pulperia|empresa)\b/, SALES],
  [/\b(planes?|internet|servicio) (de )?(negocios?|empresas?|empresarial(es)?|comercial(es)?|corporativ[oa]s?|prepago)\b/, SALES],
  [/\b(telefonos?|lineas?|numeros?) (fij[oa]s?|(de|para) (la |mi )?casa)\b|\btelefonia\b|\b(celulares|recargas|camaras|alarmas|repetidor(es)?|decodificador(es)?|antenas?|satelital|netflix|hbo|youtube)\b|\bpuntos? adicional(es)?\b/, SALES],
  [/\btraslad|\bmud(ar(me|nos|se)?|anza|o|amos)\b|\bcambi\w* de (casa|direccion|domicilio)\b|\b(pas|llev)(ar|an|en)(me|lo)?\b.*\b(otra|nueva) (casa|direccion)\b/, SALES],
  [/\btercera edad\b|\b(jubilad|pensionad)[oa]s?\b|\b(suben?|subir|subio|aument\w+)\b.*\bprecios?\b|\b(facebook|instagram|correo)\b/, SALES],
  [/\bcuant[oa]s (aparatos|equipos|telefonos|celulares|televisores|teles|computadoras)\b/, SALES],
  [/\bcontrato\b.*\b(minimo|tiempo|meses|años?|dura|obligatorio)\b|\b(tiempo|dura|minimo|meses|años?)\b.*\bcontrato\b/, SALES],
  [/\b(router|modem)\b.*\b(cuestan?|vale|precio)\b|\b(cuesta|vale|precio|venden|comprar|otro)\b.*\b(routers?|modem|aparato)\b/, SALES],
  [/\breconexion\b/, 'El servicio se reactiva solo al registrar el pago. Si la reconexión tiene costo, se lo dicen en ventas, al 3270-2550.'],
  // Lo del servicio que ya tiene.
  [/^(?!.*\btarjeta\b).*\b(clave|contrase[nñ]a)\b|\b(router|modem|aparato|tecnicos?|titular|recargo|mora|multa)\b|\bcambi\w* (de |el )?nombre\b|\b(suspender|congelar|pausar|adelantar)\b/, SUPPORT],
  [/\bquej(as?|arme)\b|\breclamos?\b|\bdevuelv\w+\b|\b(empleos?|vacantes?|curriculum)\b|\b(hay|tienen|dan) trabajo\b|\b(feriados?|navidad|semana santa|año nuevo|de (diciembre|enero))\b/, SUPPORT],
  [/(?<!\bno (tengo|uso|ando) )\b(whats ?app?|(g?u|w)as+ap)\b/, 'El WhatsApp de ayuda es el 9910-9900. El de ventas es el 3270-2550.'],
  [/\btelefonos?\b|\bnumeros? (de|para) (?!cliente|cuenta|factura|recibo)|\ba que numero\b|\bllamar(les|los)?\b|\ba?donde llamo\b|\bnumero de emergencia\b|\bventas$/,'Atención al cliente es el 2544-0601. Ventas es el 3270-2550.'],
  [/\bip\b/, 'La IP pública se agrega a su plan por L 125 al mes.'],
  [/\bfire ?sti/, 'El FireStick se agrega a su plan por L 125 al mes.'],
  [/disney/, 'Disney+ Standard se agrega a su plan por L 319 al mes, y Disney+ Premium, por L 469.'],
  [/instal|cuanto tarda/, install],
  [/(?<!total )\bpremium\b|\bpaquetes?\b/, 'ASI TV Premium cuesta L 60 al mes, y Premium Plus, L 40. Los dos juntos, L 79.99.'],
  [/canal|television|\btv\b|tele\b|futbol|novelas|\b(tienen|cuesta|vale|dan) (el )?cable\b/, 'Todos los planes traen la app ASI TV con más de 115 canales. Con los paquetes adicionales llega hasta 253.'],
  [/\b(app|aplicacion)\b/, 'Hay dos: ASI Connect, para pagar, y ASI TV, para ver los canales.'],
  [/\bpagina\b/, 'La página es asi.hn.'],
  [/primer mes|primera mensualidad|gratis|promocion|oferta|descuento|rebaja/, 'El primer mes es gratis si contrata en una oficina.'],
  [/cobertura|\b(hay|tienen|dan|ponen) (servicio|internet|senal|fibra|wifi) (en|para el campo)\b|^(?!.*\b(tecnicos?|recibos?|facturas?)\b).*\bllegan?( asi| ustedes| el (servicio|internet))? (a|hasta)\b/, coverage],
  [/oficina|sucursal|tienda|agencia|\bdonde (estan|hay|atienden)\b|\bdonde (quedan?|esta la de)\b(?! (el|los) )|\bcomo llego\b|ubicad|\b(tienen|hay|estan|atienden) en\b/, office],
  [/garantia/, 'Todos los planes tienen garantía de 30 días.'],
];
const GENERAL: Rule[] = [
  [/\bque (son|es|significan?)\b.*\bmegas?\b/, 'Los megas son la velocidad del internet: con más megas, más rápido.'],
  [/\b(cambi\w*|subir\w*|bajar\w*)\b.*\bplan(es)?\b/, `Para cambiarse, lo ve con un asesor. ${PLANS}`],
  [/\b(que|cuales|cuantos) planes\b|velocidad|\bmegas?\b|\bme (conviene|recomienda)\b/, PLANS],
  [/requisito|\b(papeles|documentos|identidad|rtn)\b|\bque (necesito|ocupo|llevo|piden)\b/, 'Se contrata en cualquier oficina o en asi.hn. Los requisitos se los dan en ventas, al 3270-2550.'],
  // Los planes, solo si pregunta por ellos o no dice qué cosa. De otro precio no se contesta con el de los planes.
  [/\b(internet|wifi|servicio|mensualidad|mensual|al mes)\b.*\b(cuesta|vale|precio)\b|\b(cuesta|vale|precios?)\b.*\b(internet|wifi|servicio|mensualidad|mensual|al mes)\b|^(y )?(cuanto (cuesta|vale)|(que|cuales son los) precios?( tienen?| hay)?|precios?)( eso| esto)?$/, PLANS],
  [/contrat|nuevo servicio|\bpon(er|en|gan)(me)? (el )?internet\b/, 'Puede contratar en cualquier oficina, donde el primer mes es gratis, o en asi.hn.'],
  [/\bplan(es)?\b/, PLANS],
  [/\b(cuestan?|vale|precios?)\b/, SALES],
  [/\bfibra\b|\binalambrico\b/, 'Hay internet de fibra óptica y también inalámbrico. En cualquier oficina o en asi.hn le revisan su dirección.'],
  [/\bcort(an|ar)\b/, DUE],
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
  const answer = reply(ABOUT) ?? (named ? plan(t, megas) : reply(GENERAL)) ?? (onlyPlace(t) ? office(t) : undefined);
  return answer === undefined ? null : { intent: 'pregunta', answer };
}
