import { describe, expect, it } from 'vitest';
import { aloud, digitsFromSpeech, formatMoney, megasFromSpeech, speakMoney, spellDigits, toWords, understand } from '../src/index.ts';

describe('códigos dictados', () => {
  it.each([
    ['uno cero cero dos', '1002'],
    ['es el uno, cero, cero, dos', '1002'],
    ['mil dos', '1002'],
    ['diez cero dos', '1002'],
    ['mil cero dos', '1002'],
    ['dos mil cero cuarenta y cinco', '2045'],
    ['1002', '1002'],
    ['mi código es 10 02', '1002'],
    ['uno doble cero dos', '1002'],
    ['dos mil cuarenta y cinco', '2045'],
    ['veinte cuarenta y cinco', '2045'],
    ['treinta y tres diez', '3310'],
    ['cuatro mil ciento veintisiete', '4127'],
    ['cuarenta y uno veinte y siete', '4127'],
    ['tengo una factura', ''],
    ['nueve nueve ocho siete seis cinco cuatro tres', '99876543'],
  ])('%s → %s', (said, want) => {
    expect(digitsFromSpeech(said)).toBe(want);
  });
});

describe('los megas de un plan no son un código', () => {
  it.each([
    ['¿cuánto cuesta el de 500 megas?', 500, ''],
    ['¿cuánto cuesta el de quinientos megas?', 500, ''],
    ['quiero el plan de mil megas', 1000, ''],
    ['el de 1,000 megas', 1000, ''],
    ['doscientos cincuenta megas', 250, ''],
    ['250Mbps', 250, ''],
    ['un giga', 1000, ''],
    ['¿y el de novecientos?', 900, ''],
    ['el plan 500', 500, ''],
    // Lo demás que diga sigue contando.
    ['es el mil dos, tengo quinientos megas', 500, '1002'],
    ['mi código es 1002 y tengo el de 500 megas', 500, '1002'],
    ['mi código es 1000', null, '1000'],
    ['es el mil', null, '1000'],
    ['es el de mil dos', null, '1002'],
    ['el plan mil dos', null, '1002'],
    ['el recibo de mil quinientos lempiras', null, '1500'],
    ['el de mil quinientos lempiras', null, '1500'],
  ])('%s → %s megas y "%s"', (said, megas, digits) => {
    expect([megasFromSpeech(said), digitsFromSpeech(said)]).toEqual([megas, digits]);
  });
});

describe('dinero', () => {
  it('se escribe y se pronuncia bien', () => {
    expect(formatMoney(89900)).toBe('L 899.00');
    expect(formatMoney(123456789)).toBe('L 1,234,567.89');
    expect(speakMoney(89900)).toBe('ochocientos noventa y nueve lempiras');
    expect(speakMoney(100)).toBe('un lempira');
    expect(speakMoney(2100)).toBe('veintiún lempiras');
    expect(speakMoney(119950)).toBe('mil ciento noventa y nueve lempiras con cincuenta centavos');
  });
  it('lee en voz alta las siglas, los precios y la velocidad', () => {
    expect(aloud('El de 500 Mbps vale L 999.99 en asi.hn. Soy de ASI Network.')).toBe('El de 500 megas vale novecientos noventa y nueve lempiras con noventa y nueve centavos en así punto hache ene. Soy de Así Network.');
    expect(aloud('«Listo», son L 1,200 o L 60.')).toBe('Listo, son mil doscientos lempiras o sesenta lempiras.');
    expect(aloud('El WhatsApp de ayuda es el 9910-9900.')).toBe('El WhatsApp de ayuda es el nueve, nueve, uno, cero. nueve, nueve, cero, cero.');
    expect(aloud('Disney+ Premium y la IP pública')).toBe('Disney plus Premium y la i pe pública');
    expect(toWords(31_000)).toBe('treinta y un mil');
    expect(spellDigits('1002')).toBe('uno, cero, cero, dos');
  });
});

describe('intenciones', () => {
  it.each([
    ['No, yo quiero hablar con una persona', 'inicio', 'persona'],
    ['quiero hablar con alguien de verdad', 'inicio', 'persona'],
    ['no quiero hablar con una persona', 'inicio', 'no'],
    ['quiero pagar el internet', 'inicio', 'pagar'],
    ['vengo a cancelar el recibo', 'inicio', 'pagar'],
    ['quiero cancelar mi factura', 'inicio', 'pagar'],
    ['se me cortó el internet', 'inicio', 'sin_servicio'],
    ['no tengo internet en la casa', 'inicio', 'sin_servicio'],
    ['me cortaron el servicio', 'inicio', 'sin_servicio'],
    ['el wifi no agarra', 'inicio', 'sin_servicio'],
    ['¿cuánto debo?', 'inicio', 'saldo'],
    ['sí, quiero pagar', 'ofrecer_pago', 'si'],
    ['sí por favor', 'ofrecer_pago', 'si'],
    ['no, ahorita no', 'ofrecer_pago', 'no'],
    ['no quiero pagar', 'ofrecer_pago', 'no'],
    ['cancelar', 'cobrando', 'detener'],
    ['ya no quiero', 'cobrando', 'detener'],
    ['no gracias, eso es todo', 'algo_mas', 'adios'],
    ['no', 'algo_mas', 'no'],
    ['gracias', 'algo_mas', 'gracias'],
    ['¿a qué hora abren?', 'inicio', 'horario'],
    ['que me llamen mañana', 'inicio', 'que_me_llamen'],
    ['no le entendí', 'ofrecer_pago', 'repetir'],
    ['buenas tardes', 'inicio', 'saludo'],
    ['¿qué planes tienen?', 'inicio', 'pregunta'],
    ['no me sé el código', 'pedir_codigo', 'ayuda'],
  ])('"%s" en %s → %s', (said, step, want) => {
    expect(understand(said, step).intent).toBe(want);
  });
  it('saca el código aunque venga con la petición', () => {
    expect(understand('quiero pagar, mi código es mil dos', 'inicio')).toEqual({ intent: 'pagar', digits: '1002' });
    expect(understand('uno cero cero dos', 'pedir_codigo')).toEqual({ intent: 'dato', digits: '1002' });
  });
});
