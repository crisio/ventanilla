import { describe, expect, it } from 'vitest';
import { aloud, DEMO_COMPANY, DEMO_OFFICES } from '../src/index.ts';
import { answerDemo } from '../src/demo-faq.ts';
import { understand } from '../src/understand.ts';

const answer = (q: string): string => answerDemo(q)?.answer ?? '';
const HOURS = 'de lunes a sábado, de ocho de la mañana a cinco de la tarde.';

const CASES: [string, string][] = [
  ['¿Cuánto cuesta el de 500 megas?', 'El de 500 Mbps se llama Familiar Favorito y cuesta L 999.99 al mes, con impuestos incluidos.'],
  ['¿cuánto sale el de doscientos cincuenta?', 'El de 250 Mbps se llama Pareja Esencial y cuesta L 799.99 al mes, con impuestos incluidos.'],
  ['¿cuánto cuesta el Hogar Total Premium?', 'El de 900 Mbps se llama Hogar Total Premium y cuesta L 1,199.99 al mes, con impuestos incluidos.'],
  ['quiero contratar el de mil megas', 'El de 1000 Mbps se llama Gamer Elite y cuesta L 2,999.99 al mes, con impuestos incluidos. Se contrata en cualquier oficina, donde el primer mes es gratis, o en asi.hn.'],
  ['¿tienen de 100 megas?', 'Hay cuatro planes: 250 Mbps a L 799.99, 500 a L 999.99, 900 a L 1,199.99 y 1000 a L 2,999.99 al mes, con impuestos incluidos.'],
  ['¿Tienen WhatsApp?', 'El WhatsApp de ayuda es el 9910-9900. El de ventas es el 3270-2550.'],
  ['deme el guasap', 'El WhatsApp de ayuda es el 9910-9900. El de ventas es el 3270-2550.'],
  ['¿cuál es el teléfono de ventas?', 'Atención al cliente es el 2544-0601. Ventas es el 3270-2550.'],
  ['¿Dónde están?', `Hay 14 oficinas: ${DEMO_OFFICES}.`],
  ['¿tienen oficina en Choluteca?', `En Choluteca hay oficina. Abre ${HOURS}`],
  ['¿dónde queda la de Santa Rosa?', `En Santa Rosa de Copán hay oficina. Abre ${HOURS} La dirección está en asi.hn.`],
  ['¿hay oficina en San Pedro Sula?', `En San Pedro Sula hay dos oficinas: Los Álamos y Mall Galerías. Abren ${HOURS}`],
  ['¿tienen oficina en Copán?', `En Copán hay dos oficinas: Santa Rosa de Copán y Copán Ruinas. Abren ${HOURS}`],
  ['¿tienen oficina en La Ceiba?', `En La Ceiba no hay oficina. Hay en ${DEMO_OFFICES}.`],
  ['¿dónde hay oficinas? gracias', `Hay 14 oficinas: ${DEMO_OFFICES}.`],
  ['¿cuánto cuesta la IP pública?', 'La IP pública se agrega a su plan por L 125 al mes.'],
  ['¿el primer mes es gratis?', 'El primer mes es gratis si contrata en una oficina.'],
  ['¿tienen FireStick?', 'El FireStick se agrega a su plan por L 125 al mes.'],
  ['¿tienen Disney?', 'Disney+ Standard se agrega a su plan por L 319 al mes, y Disney+ Premium, por L 469.'],
  ['¿hay cobertura en mi colonia?', 'Depende de su dirección. Se la revisan en cualquier oficina, o la consulta en asi.hn.'],
  ['¿hay cobertura en Pinalejo?', 'Depende de su dirección. Se la revisan en la oficina de Pinalejo, o la consulta en asi.hn.'],
  // El precio de la instalación no está publicado: no se inventa ninguno.
  ['¿cuánto cuesta la instalación?', 'El precio de la instalación no lo tengo. Se lo dicen en ventas, al 3270-2550, o en cualquier oficina.'],
  ['¿la instalación es gratis?', 'El precio de la instalación no lo tengo. Se lo dicen en ventas, al 3270-2550, o en cualquier oficina.'],
  ['¿cuánto tarda la instalación?', 'Con cobertura confirmada, la instalación se hace en menos de 24 horas.'],
];

describe('preguntas generales en la demostración', () => {
  it.each(CASES)('%s', (q, want) => expect(answer(q)).toBe(want));

  it('cada oficina de la lista tiene su respuesta', () => {
    const towns = DEMO_OFFICES.replace(/.* en (?=San Pedro)/, '').split(/, | y /);
    expect(towns).toHaveLength(13); // en San Pedro Sula hay dos
    for (const t of towns) expect(answer(`¿tienen oficina en ${t}?`)).toMatch(new RegExp(`^En ${t} hay `));
  });

  it('ninguna cifra que no esté en lo que ASI publica, y siempre cabe en la voz', () => {
    const known = DEMO_COMPANY.knowledge.match(/\d[\d.,-]*\d|\d/g)!;
    for (const [q, a] of CASES) {
      for (const n of a.match(/\d[\d.,-]*\d|\d/g) ?? []) expect([q, known.includes(n)]).toEqual([q, true]);
      expect(aloud(a).length).toBeLessThan(600);
    }
  });

  it('lo que no sabe, no lo contesta', () => {
    for (const q of ['soy de Gracias', 'muchas gracias', 'no tengo whatsapp', 'eso es mucho', '¿dónde queda el baño?']) expect(answerDemo(q)).toBeNull();
  });

  it('nombrar un lugar no es preguntar por la oficina', () => {
    for (const q of ['mi hijo vive en Tegucigalpa', 'me cobraron en Santa Rosa y no me conectan']) expect(answerDemo(q)).toBeNull();
    for (const q of ['vivo en Santa Rosa', 'la de Santa Rosa', 'señorita, la de Santa Rosa']) expect(answer(q)).toMatch(/^En Santa Rosa de Copán hay oficina/);
  });
});

/** Lo que pregunta un cliente mayor, como lo dice. Primero lo ven las reglas: si no es una pregunta general, no llega a la demostración. */
const COMMON: [string, RegExp, string[]][] = [
  ['las fallas', /^No puedo ver las fallas/, ['¿Hay falla en Santa Rosa?', 'señorita, ¿hay falla en San Marcos?', 'hay averías en Choluteca']],
  ['lo que se pregunta en ventas', /^Ese dato no lo tengo\. Se lo dan en ventas, al 3270-2550\.$/, [
    '¿Tienen teléfono fijo?', '¿tienen teléfono para la casa?', '¿Cuánto cuesta el traslado?', 'quiero pasar el internet a otra casa', 'me voy a mudar',
    '¿Tienen planes para negocios?', 'quiero internet para mi pulpería', '¿cuánto cuesta el plan para empresas?', '¿hay descuento para la tercera edad?', '¿venden routers?', '¿trae Netflix?',
  ]],
  ['atención al cliente', /^Para eso, llame a atención al cliente, al 2544-0601\.$/, [
    '¿cuándo llega el técnico a mi casa?', 'se me olvidó la clave del wifi', 'quiero cambiar la contraseña', '¿van a abrir en Navidad?', '¿puedo adelantar un mes?', 'quiero poner una queja',
  ]],
  ['dónde se paga', /^Aquí mismo, con tarjeta/, ['disculpe, ¿dónde pago?', 'donde puedo pagar', '¿puedo pagar en el banco?', '¿se puede pagar con el teléfono?', '¿reciben pagos en la oficina?']],
  ['cuándo se paga', /^La fecha se la dice un asesor/, ['¿cuándo tengo que pagar?', '¿qué día vence mi factura?', '¿qué pasa si no pago?', '¿me van a cortar?', 'si pago ahorita, ¿cuándo me vuelve el internet?']],
  ['los planes', /^Hay cuatro planes/, ['¿cuánto cuesta?', '¿qué precios tienen?', '¿cuánto cuesta el internet?', '¿cuál me conviene?', 'quiero más megas']],
  ['el más barato', /^El de 250 Mbps/, ['¿cuál es el más barato?', '¿tienen algo más barato?']],
  ['cambiarse de plan', /^Para cambiarse, lo ve con un asesor/, ['quiero cambiar de plan', 'quiero bajar mi plan']],
  ['contratar', /^Puede contratar en cualquier oficina/, ['quiero poner internet en mi casa', 'quiero contratar internet']],
  ['los requisitos', /^Se contrata en cualquier oficina o en asi\.hn\. Los requisitos/, ['¿qué ocupo para poner internet?', '¿qué papeles piden?']],
  ['los canales', /^Todos los planes traen la app ASI TV/, ['¿qué canales traen?', '¿puedo ver las novelas?', '¿tienen cable?']],
  ['los teléfonos', /^Atención al cliente es el 2544-0601\. Ventas es el/, ['deme el número de teléfono', '¿a qué número llamo?', '¿tienen número de emergencia?']],
  ['si llega el servicio', /^Depende de su dirección/, ['¿llegan hasta mi aldea?', '¿hay internet en Ocotepeque?', '¿dan servicio en La Esperanza?']],
  ['las oficinas', /oficina/, ['¿dónde hay oficinas?', '¿cómo llego a la oficina de Choluteca?', '¿la oficina de Santa Rosa abre hoy?']],
  ['la cámara', /^La cámara solo nota/, ['¿me están grabando?', '¿para qué es la cámara?']],
  ['quién contesta',/^Me llamo Lucía/, ['¿cómo se llama usted?', '¿quién es usted?']],
];

describe('preguntas comunes de un cliente mayor', () => {
  it.each(COMMON)('%s', (_, want, questions) => {
    for (const q of questions) {
      expect([q, understand(q, 'inicio').intent]).toEqual([q, 'pregunta']);
      expect(answer(q), q).toMatch(want);
    }
  });

  it('ninguna cifra inventada', () => {
    const known = DEMO_COMPANY.knowledge.match(/\d[\d.,-]*\d|\d/g)!;
    for (const q of COMMON.flatMap(([, , questions]) => questions)) {
      for (const n of answer(q).match(/\d[\d.,-]*\d|\d/g) ?? []) expect([q, known.includes(n)]).toEqual([q, true]);
    }
  });

  it('lo de su cuenta no es una pregunta general', () => {
    const own: [string, string][] = [
      ['quiero pagar en la oficina', 'pagar'], ['¿puedo pagar dos meses?', 'pagar'], ['¿cuánto debo?', 'saldo'], ['¿qué plan tengo?', 'saldo'],
      ['¿por qué me cobraron tanto?', 'reclamo'], ['no hay internet en San Marcos', 'sin_servicio'], ['¿a qué hora cierran?', 'horario'], ['¿están abiertos hoy?', 'horario'],
    ];
    for (const [q, intent] of own) expect([q, understand(q, 'inicio').intent]).toEqual([q, intent]);
  });
});
