import { describe, expect, it } from 'vitest';
import { understand, type Understanding } from '../src/index.ts';

/**
 * Lo que de verdad se oye frente a una ventanilla en Honduras, dicho en el momento en que
 * se diría. Van sin signos cuando el reconocedor no los pone. La regla que manda: ante la
 * duda no se enciende el lector.
 */
type Want = Understanding['intent'] | `${Understanding['intent']} ${string}`;
const says = (step: string, want: Want, phrases: string[]) =>
  it.each(phrases)(`${step} → ${want}: "%s"`, (said) => {
    const u = understand(said, step);
    expect([u.intent, ...(want.includes(' ') ? [u.digits] : [])].join(' ')).toBe(want);
  });

const ACCEPTS = [
  'sí', 'Sí.', 'sí, señorita', 'Sí, señorita, por favor', 'claro que sí', 'dale', 'dale pues', 'sí mi amor', 'claro, mi amor', 'va', 'vaya pues', 'bueno', 'ok', 'está bien',
  'sí, quiero pagar', 'quiero pagar', 'quiero pagar de una vez', 'de una vez', 'sí, de una vez señorita', 'con tarjeta', 'sí, con tarjeta de débito', 'fíjese que sí', 'pues sí', 'cómo no',
  'sí, cóbreme', 'hágale pues', 'por favor', 'simón', 'paguémoslo', 'sí, quiero cancelar la factura', 'quiero cancelar el recibo', 'voy a cancelar la factura', 'encienda el lector', 'sí, lo pago ahorita',
];

describe('aceptar el cobro: solo un sí claro', () => {
  says('ofrecer_pago', 'si', ACCEPTS);
  // Habló de pagar, pero no dijo que sí: se le pregunta otra vez, con el monto.
  says('ofrecer_pago', 'pagar', [
    'cancelar', 'quiero cancelar', 'quiero cancelar el servicio', 'quiero cancelar la cuenta', 'ahorita lo pago', 'hoy pago', 'se puede pagar con tarjeta', 'puedo pagar aquí', 'si pago', 'si le pago aquí', 'si yo lo pago hoy', 'si se puede pagar con tarjeta', 'la tarjeta', 'el pago', 'exacto', 'cabal', '¿pagar?', '¿con tarjeta?', '¿aceptan tarjeta?', '¿puedo pagar con tarjeta?', 'sí, soy yo', 'bueno, gracias', 'ya pago', 'el pago lo hace mi hijo', 'eso',
  ]);
});

describe('no aceptar el cobro', () => {
  says('ofrecer_pago', 'no', [
    'no', 'No, señorita', 'no gracias', 'claro que no', 'no quiero pagar', 'todavía no', 'aún no', 'ahorita no', 'ahorita no, señorita', 'bueno, pero ahorita no', 'mejor pago mañana', 'pago mañana', 'mañana vengo', 'mejor otro día',
    'no tengo pisto', 'No tengo pisto para pagar', 'no ando dinero', 'no me alcanza', 'no me han pagado', 'fíjese que no puedo pagar', 'cancélelo', 'cancele eso', 'no, es que mi esposo no me ha dado', 'para nada', 'hasta la quincena', 'nel', 'pago el viernes', 'no, déjelo así',
  ]);
  says('ofrecer_pago', 'reclamo', [
    'ya pagué', 'Yo ya pagué eso en el banco', 'ya cancelé', 'fíjese que ya cancelé', 'eso ya está pagado', 'ya está cancelado ese recibo', 'lo pagué ayer', 'mi hija pagó', 'pagué la semana pasada en el banco', 'eso no lo debo', 'yo no debo nada', 'señorita, ese recibo ya lo cancelé', 'me están cobrando de más', 'está malo ese recibo', 'ya lo pagamos',
  ]);
  says('ofrecer_pago', 'sin_tarjeta', ['no tengo tarjeta', 'No, no tengo tarjeta', 'no ando tarjeta', 'ahorita no ando la tarjeta', 'quiero pagar pero no traje la tarjeta', '¿Puedo pagar en efectivo?', 'solo ando efectivo', 'la tarjeta no la ando', 'se me olvidó la tarjeta en la casa']);
  says('ofrecer_pago', 'saldo', ['¿cuánto debo?', '¿cuánto es?', 'cuánto es', 'sí pero ¿cuánto es?']);
  says('ofrecer_pago', 'meses', ['¿De qué mes es esa factura?', '¿cuántos meses son?', 'de qué mes es', '¿qué meses debo?', '¿cuál mes?']);
  says('ofrecer_pago', 'abono', ['solo quiero pagar un mes', 'le abono mil', 'solo ando mil lempiras', 'puedo pagar la mitad', 'un mes nada más', 'el de noviembre nada más', 'uno nada más']);
  says('ofrecer_pago', 'pagar', ['son mil doscientos', 'no soy Ramón, soy la hija']);
  says('ofrecer_pago', 'espere', ['espere', 'espéreme tantito', 'un momento', 'déjeme pensar', 'permítame, estoy buscando la tarjeta']);
  says('ofrecer_pago', 'pregunta', ['Eso es mucho', 'está muy caro', '¿y si no pago qué pasa?', 'me lo explica']);
});

describe('no es esa cuenta', () => {
  says('ofrecer_pago', 'otra_cuenta', [
    'me equivoqué', 'Me equivoqué de código', 'ay, disculpe, me equivoqué', 'ese no soy yo', 'no soy yo', 'esa no es mi cuenta', 'Ese recibo no es mío', 'yo no soy Ramón', 'yo no me llamo así', 'quiero pagar otra cuenta', 'es otra persona', 'marqué mal', 'no es mi recibo', 'ese no es',
  ]);
  says('algo_mas', 'otra_cuenta', ['quiero pagar otro recibo', 'también quiero pagar otra cuenta']);
  says('ofrecer_pago', 'dato 2045', ['me equivoqué, es el dos mil cuarenta y cinco', 'es el 2045', 'dos cero cuatro cinco']);
  says('ofrecer_pago', 'pagar 2045', ['quiero pagar, mi código es 2045']);
});

describe('con el lector encendido', () => {
  says('cobrando', 'detener', [
    'no', 'No, gracias', 'no quiero', 'ya no', 'ya no quiero', 'espere', 'espérese', 'pérese', 'No tengo tarjeta', 'no ando tarjeta', 'ya pagué', 'ya cancelé', 'cancele', 'cancele eso', 'cancélelo', 'cancelar', 'no, cancelar', 'señorita, cancele eso por favor', 'apáguelo', 'Deténgalo', 'quítelo', 'pare', 'ahorita no', 'mejor mañana', 'no tengo pisto', 'no puedo pagar', 'quiero regresar', 'mejor que me llamen', 'no sé si pagar', 'eso es todo', 'no quiero hablar con nadie',
  ]);
  says('cobrando', 'otra_cuenta', ['Espere, me equivoqué', 'me equivoqué', 'esa no es mi cuenta', 'no soy yo']);
  // Está intentando pagar: apagarle el lector sería peor.
  says('cobrando', 'ayuda', ['no sé cómo se hace', 'no puedo', 'no pasa', 'no me la agarra', 'no la lee', 'no encuentro la tarjeta', 'espere que busco la tarjeta', 'déjeme sacar la tarjeta', 'no entiendo']);
  says('cobrando', 'pregunta', ['sí', '¿cuánto es?', 'aquí está', '¿la meto aquí?', 'voy a cancelar la factura', 'ayúdeme', '¿y luego?', 'un momentito', 'ya la puse']);
  says('cobrando', 'persona', ['quiero hablar con una persona', 'no, páseme a un asesor', 'llame a la señorita']);
});

describe('dar el código', () => {
  says('pedir_codigo', 'dato 1002', ['mil dos', 'uno cero cero dos', 'diez cero dos', 'Señorita, es el mil dos', 'es el uno, cero, cero, dos, mi amor', 'mil cero dos', '1,002', 'uno doble cero dos', 'fíjese que es el diez cero dos', 'no, es el mil dos']);
  says('pedir_codigo', 'dato 4127', ['cuarenta y uno veintisiete', 'cuatro mil ciento veintisiete', 'cuatro uno dos siete', 'cuarenta y uno veinte y siete']);
  says('pedir_codigo', 'ayuda', [
    'No me sé el código', 'no me lo sé', 'no me acuerdo', 'no traje el recibo', 'no tengo el recibo', 'no me llegó el recibo', 'no ando el recibo', 'se me olvidó el código', 'no sé cuál es', '¿dónde sale el código?', '¿cuál código?', 'no veo bien', 'No sé leer', 'no entiendo', 'ayúdeme',
  ]);
  says('pedir_codigo', 'no', ['no', 'no gracias', 'ya no', 'mejor no', 'cancelar', 'cancélelo']);
  says('pedir_codigo', 'espere', ['espéreme, lo ando buscando', 'permítame un momento']);
  says('pedir_telefono', 'dato 99876543', ['noventa y nueve ochenta y siete sesenta y cinco cuarenta y tres', 'nueve nueve ocho siete seis cinco cuatro tres', 'es el 9987-6543, señorita']);
  says('pedir_telefono', 'no', ['mejor no', 'no me sé el número', 'no tengo teléfono', 'no quiero que me llamen']);
});

describe('dice cuánto anda, no su código', () => {
  const cash = ['Solo ando mil lempiras', 'ando 500 lempiras', 'ando mil pesos', 'traigo L 1,000', 'tengo 1000 lps', 'debo mil quinientos lempiras'];
  for (const step of ['inicio', 'pedir_codigo', 'algo_mas']) says(step, 'pagar', cash);
  says('ofrecer_pago', 'abono', ['Solo ando mil lempiras', 'le abono 1002 lempiras']);
  says('ofrecer_pago', 'pagar', ['mil lempiras', 'ando 500 lempiras', 'son 1000 L', 'sí, pago los mil lempiras']);
  says('ofrecer_pago', 'no', ['no ando mil lempiras']);
  // Un monto no es media parte de un teléfono, ni se pregunta por un plan con un código.
  says('pedir_telefono', 'pregunta', ['ando mil lempiras']);
  says('inicio', 'pregunta', ['¿tienen un plan de mil lempiras?', 'tengo el plan de mil lempiras']);
  // Con las dos cosas en la misma frase, el código es el que manda.
  for (const step of ['inicio', 'pedir_codigo', 'ofrecer_pago']) says(step, 'dato 1002', ['es el 1002, ando 500 lempiras', 'es el mil dos, ando quinientos lempiras', 'solo ando mil lempiras, es el mil dos']);
  says('ofrecer_pago', 'dato 2045', ['no, es el 2045, ando 500 lempiras']);
  says('pedir_codigo', 'dato 1002', ['es el 1003, no, perdón, el 1002, ando 1,500 lempiras']);
  says('inicio', 'pagar 1002', ['quiero pagar mil lempiras, mi código es mil dos']);
  says('inicio', 'sin_servicio 1002', ['no tengo internet, es el 1002, ando 500 lempiras']);
});

describe('decir a qué viene', () => {
  says('inicio', 'pagar', ['Buenas tardes señorita, vengo a pagar el recibo', 'vengo a cancelar', 'quiero cancelar la factura', 'vengo a cancelar el internet', 'fíjese que vengo a pagar', 'nada más vengo a pagar', 'quiero hacer un pago', 'es que no he pagado este mes', '¿me ayuda a pagar?', 'vengo a dejar el pago']);
  says('inicio', 'sin_servicio', [
    'Señorita, no tengo internet', 'me cortaron', 'me cortaron el internet', 'no me cae el internet', 'se me fue la señal', 'se me fue el internet', 'el wifi no agarra', 'anda bien lento el internet', 'está malo el internet', 'estoy sin internet', 'el router tiene una luz roja', 'no me llega la señal', 'no hay señal', '¿cuándo me lo reconectan?', 'me lo quitaron',
  ]);
  says('inicio', 'saldo', ['¿cuánto debo?', 'cuánto le debo', 'quiero saber mi saldo', 'nada más quería saber cuánto debo', 'no sé cuánto debo']);
  says('inicio', 'reclamo', ['ya pagué y sigo sin internet', 'ya cancelé y no me han conectado', 'fíjese que pagué ayer y nada']);
  says('inicio', 'saludo', ['buenas', 'Buenas tardes, señorita', 'señorita', 'hola Lucía', 'disculpe', 'buenos días, ¿cómo está?']);
  says('inicio', 'persona', ['No, yo quiero hablar con una persona', 'No quiero hablar con una máquina', '¿No hay nadie aquí?', 'páseme a la señorita', 'quiero hablar con la muchacha', 'con un asesor por favor', 'comuníqueme con alguien', 'no me gusta hablar con robots']);
  says('inicio', 'que_me_llamen', ['que me llamen', 'mejor llámenme', '¿me pueden llamar?', 'que me llamen mañana']);
  says('inicio', 'horario', ['¿a qué hora abren?', '¿a qué hora vienen los asesores?', '¿a qué hora hay alguien?']);
  says('inicio', 'pregunta', ['¿qué planes tienen?', '¿cuánto es el plan de 60 megas?', 'soy de Gracias']);
  says('inicio', 'quien_es', ['¿usted es un robot?', '¿usted es de verdad?', '¿es una grabación?', 'usted es una persona']);
  says('inicio', 'persona', ['quiero cancelar el contrato', 'ya no quiero el servicio', 'deme de baja', 'quiero darme de baja']);
  says('inicio', 'no', ['no quiero hablar con una persona', 'no ocupo a nadie']);
});

describe('preguntar por lo que se vende', () => {
  const plans = [250, 500, 900, 1000].flatMap((n) => [`¿Cuánto cuesta el de ${n} megas?`, `¿cuánto sale el de ${n} mbps?`, `cuánto es el de ${n} megas`, `quiero el plan de ${n} megas`])
    .concat(['doscientos cincuenta', 'quinientos', 'novecientos', 'mil'].flatMap((n) => [`¿cuánto cuesta el de ${n} megas?`, `cuánto sale el de ${n}`, `quiero el plan de ${n} megas`, `¿y el de ${n}?`]));
  for (const step of ['inicio', 'pedir_codigo', 'ofrecer_pago', 'algo_mas']) says(step, 'pregunta', plans);
  for (const step of ['inicio', 'pedir_codigo']) {
    says(step, 'pregunta', ['¿Tienen WhatsApp?', '¿qué número de WhatsApp tienen?', '¿a qué número puedo llamar?', '¿dónde están?', '¿tienen oficina en Gracias?', '¿cuánto sale la IP pública?', '¿el primer mes es gratis?', '¿cuánto es el primer mes?', '¿tienen FireStick?', '¿hay cobertura en mi colonia?', '¿cuánto sale la instalación?', '¿cuánto sale instalar?']);
    says(step, 'dato 1000', ['mi código es 1000', 'mi código es mil', 'es el mil', '1000', 'uno cero cero cero']);
  }
  says('inicio', 'pagar', ['quiero pagar el plan de mil megas', 'quiero pagar, tengo el de 500 megas']);
  says('inicio', 'saldo', ['¿cuánto debo? tengo el de 500 megas', '¿cuánto debo de mi plan?']);
  says('inicio', 'sin_servicio', ['el de 500 megas está bien lento', 'solo me llegan veinte megas', 'tengo el de 500 megas y no tengo internet']);
  says('pedir_codigo', 'ayuda', ['¿cuál es mi código?', '¿cuál es mi número de cliente?']);
});

describe('terminar', () => {
  says('algo_mas', 'no', ['no', 'no, señorita', 'no, así está bien', 'nada', 'no, ya no']);
  says('algo_mas', 'adios', ['no gracias, eso es todo', 'nada más', 'nada más, gracias', 'ya me voy', 'eso sería todo, mi amor']);
  says('algo_mas', 'gracias', ['gracias', 'gracias señorita', 'muchas gracias, muy amable']);
  // Ninguna de estas es una despedida.
  says('algo_mas', 'ayuda', ['No entiendo', 'No sé leer', 'no sé']);
  says('algo_mas', 'pregunta', ['No, quiero otra cosa']);
  says('algo_mas', 'espere', ['no, espere', 'espere']);
  says('algo_mas', 'pagar', ['sí, quiero pagar', 'ah, y quiero pagar el recibo de mi mamá']);
  says('confirmar_falla', 'si', ['sí', 'Sí señorita', 'sí, repórtela por favor', 'sí, es que no tengo internet', 'claro, que venga el técnico', 'por favor']);
  says('confirmar_falla', 'no', ['no', 'no, señorita', 'no, ya volvió', 'no, déjelo']);
  says('ofrecer_llamada', 'si', ['sí', 'sí, señorita', 'está bien']);
  says('ofrecer_llamada', 'no', ['atiéndame usted', 'con usted']);
});

it('ninguna frase de rechazo o de duda enciende el lector, en ninguna forma de escribirla', () => {
  const never = [
    'ya pagué', 'ya pague', 'YA PAGUÉ', 'no tengo tarjeta', 'claro que no', 'no quiero pagar', 'todavía no', 'ahorita no', 'espere', '¿cuánto debo?', 'cuanto debo', 'sí pero no', 'sí, pero mañana', 'si pudiera', 'sí debo pero no tengo', 'si pago mañana', 'sí ya pagué',
    '¿sí?', 'si ya cancele', 'bueno no', 'claro que ya pagué', 'está bien caro', 'sí, me equivoqué', 'sí, quiero hablar con una persona', 'sí soy yo', 'quiero pagar otra cuenta', 'sí pero en efectivo', 'dale vuelta', 'sí, cancélelo', 'no sí', 'si no pago qué pasa', 'como no tengo dinero', 'sí, solo un mes',
  ];
  // Y cualquier sí deja de serlo con una de estas palabras.
  for (const a of ACCEPTS) never.push(`no ${a}`, `${a} mañana`, `ya no, ${a}`, `${a}, pero no tengo tarjeta`, `¿${a}?`, `${a} si me rebaja`, `mejor otro día ${a}`);
  for (const x of never) expect([x, understand(x, 'ofrecer_pago').intent]).not.toEqual([x, 'si']);
});
