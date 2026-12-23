import { describe, expect, it } from 'vitest';
import { aloud, DEMO_COMPANY, DEMO_OFFICES } from '../src/index.ts';
import { answerDemo } from '../src/demo-faq.ts';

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
  ['¿hay cobertura en Pinalejo?', 'En Pinalejo hay oficina: ahí le revisan si el servicio llega a su dirección. También se revisa en asi.hn.'],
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
    for (const q of ['soy de Gracias', 'muchas gracias', 'no tengo whatsapp', '¿cuándo llega el técnico a mi casa?', 'eso es mucho']) expect(answerDemo(q)).toBeNull();
  });
});
