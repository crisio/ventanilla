import { digitsFromSpeech, megasFromSpeech, normalize, saysMoney } from './numbers.ts';

/** Lo que puede reconocer cualquiera de los dos: las reglas de aquí o el modelo de lenguaje. */
export type Intent =
  | 'persona' | 'pagar' | 'sin_servicio' | 'saldo' | 'horario' | 'que_me_llamen'
  | 'si' | 'no' | 'repetir' | 'gracias' | 'adios' | 'saludo' | 'detener' | 'dato' | 'pregunta' | 'nada';

/** Lo que solo reconocen las reglas de aquí. */
export type RuleIntent =
  /** "Me equivoqué", "ese no soy yo", "quiero pagar otra cuenta". */
  | 'otra_cuenta'
  /** "Ya pagué", "ya cancelé en el banco", "eso no lo debo". */
  | 'reclamo'
  /** "No tengo tarjeta", "¿reciben efectivo?". */
  | 'sin_tarjeta'
  /** "No me sé el código", "no sé leer", "no entiendo", "ayúdeme". */
  | 'ayuda'
  /** "Espere", "un momento". */
  | 'espere'
  /** "Solo quiero pagar un mes", "le abono mil": Lucía cobra todo junto, un asesor no. */
  | 'abono'
  /** "¿Y mi recibo?", ya con el pago hecho. */
  | 'recibo'
  /** "No ando celular", frente al código del recibo. */
  | 'sin_celular'
  /** "¿De qué mes es?" */
  | 'meses'
  /** "¿Usted es de verdad?" */
  | 'quien_es';

export interface Understanding {
  intent: Intent | RuleIntent;
  /** Dígitos dictados, si los hay. */
  digits?: string;
  /** Respuesta libre del modelo de lenguaje a una pregunta general. */
  answer?: string;
}

/*
 * Todo se compara sin tildes, sin signos y con la ñ como n: para `\b` la ñ corta la
 * palabra, y "no señal" se leería "no se".
 */
const clean = (s: string): string => normalize(s).replace(/ñ/g, 'n');
const words = (s: string): Set<string> => new Set(s.split(/\s+/));

/* ─────────────── lo que es trato y no mensaje ───────────────
 * "Señorita, fíjese que sí" vale lo mismo que "sí". */

const TREAT = /\b(senoritas?|seno|senora|senor|joven|muchach[oa]|licenciad[oa]|mi amor|amorcito|mi reina|mi corazon|corazoncito|mi cielo|mamita|mamacita|mij[oa]|mijit[oa]|preciosa|amig[oa]|lucia|hombre|mujer|sabe que|verdad que|viera( que)?|fij(ese|ate)( que)?|mir[ea]( que)?|oig(a|ame)|oye|la verdad( es)?( que)?|le cuento que|es que|puchica|ay dios( mio)?|dios mio|disculp(e|eme)|perdone|pues|eh+|em+|ah|ay)\b/g;
const HELLO = /^(hola|alo|buen[oa]s( (dias|tardes|noches))?|buen dia|que tal( esta)?|como esta)\b/;

function plain(full: string): string {
  let t = full.replace(TREAT, ' ').replace(/\s+/g, ' ').trim();
  for (let was = ''; was !== t; ) {
    was = t;
    t = t.replace(HELLO, '').replace(/^este (?=(si|no|quiero|yo|vengo)\b)|^nada mas (?=(vengo|quiero|queria|quisiera|una|era|para)\b)/, '').trim();
  }
  return t
    // Frases hechas que se leen mal palabra por palabra.
    .replace(/\b(claro|por supuesto|desde luego|seguro) que si\b|\bpor supuesto\b|\bdesde luego\b|\bcon (mucho )?gusto\b|\bde acuerdo\b|^(si )?como no$|\bde una vez\b|\bde un solo\b/g, 'dale')
    .replace(/\b(ahorita|ahora) (mismo|si)\b/g, 'ahora');
}

/* ─────────────── sí y no: cuenta la frase entera, no la primera palabra ─────────────── */

const SURE = words('si sii siii sip simon dale hagale hagalo hagamoslo afirmativo acepto adelante proceda');
const OKAY = words('claro va vaya ok oka okay okey perfecto listo bueno');
const PAYS = words('pagar pagarlo pagarla pagarlos pagarlas pago paguemos paguemoslo cobre cobreme cobrelo cobremelo encienda enciendalo prenda prendalo tarjeta');
/** Acompañan a un sí sin cambiarlo. No van "ya", "pero", "mes", "uno" ni "solo": esas cambian el sentido. */
const PAYS_ALSO = words(
  'correcto exacto cabal seguro aja eso yo nosotros lo la los las el mi mis a al en por con de del que para ahora ahorita hoy aqui todo toda completo completa junto quiero quisiera deseo queremos voy vamos vengo venimos puede podemos hacer le se me ' +
  'recibo recibos factura facturas cuenta mensualidad internet servicio deuda saldo credito debito visa mastercard cobrar cancelar cancelarlo cancelarla cancelo cancelemos pagamos cancelamos lector aparato entonces gracias favor muy amable reactiven reactivar',
);
const YES_ALSO = words('correcto exacto cabal seguro aja eso gracias muy amable quiero por favor yo');
const NO = words('no nel nombe negativo nada nunca tampoco despues luego manana dejelo dejela dejalo dejemoslo');
const NO_ALSO = words(
  'gracias muchas muy amable todavia aun ahorita ahora hoy mejor para por el la lo los momento rato otro dia mas tarde quiero quisiera voy a pagar pagarlo pagarla pago vengo vuelvo regreso que claro yo eso esto esta asi bien ya le me ' +
  'necesito ocupo interesa gusta hace falta reporte reportar reportarla reportarlo llamen favor',
);
/** Toda la frase está hecha de estas palabras, y al menos una decide. */
const made = (t: string, decide: Set<string>[], also: Set<string>): boolean => {
  const w = t.split(' ');
  const decides = (x: string) => decide.some((d) => d.has(x));
  return w.some(decides) && w.every((x) => decides(x) || also.has(x));
};

/** "Cancelar la factura" es pagarla. "Cancelar" a secas, o "cancelar el servicio", puede ser lo contrario. */
const PAY_CANCEL = /\bcancel(ar|arle|o|amos|emos)\b.*\b(recibos?|facturas?|mes(es)?|mensualidad(es)?|deuda|saldo|pendientes?|cuota|lo que debo)\b/;
/** Sin un "sí" delante, esto suena a pregunta ("se puede pagar aquí") o a más tarde ("ahorita lo pago"). */
const HEDGE = /\b(puede|podemos|aqui|que)\b|\b(hoy|ahorita)\b.*\bpago\b|\bpago\b.*\b(hoy|ahorita)\b|(?<!\bhacer )\b(el|mi|un|del) pago\b|(?<!\bcon )\b(la|mi) tarjeta\b/;

/**
 * ¿Aceptó que se encienda el lector? `duda` es que habló de pagar sin que quede claro,
 * o que lo preguntó: se le vuelve a preguntar. Un sí de más es lo único que no se vale.
 */
function accepts(t: string, raw: string): 'si' | 'duda' | null {
  const asks = raw.includes('?');
  if (/^(por favor|esta bien|asi es)$/.test(t)) return asks ? 'duda' : 'si';
  // "Sí, soy yo" contesta otra cosa.
  if (/^(si )?(ese |esa )?soy yo$/.test(t)) return 'duda';
  const w = t.split(' ');
  if (!w.every((x) => SURE.has(x) || OKAY.has(x) || PAYS.has(x) || PAYS_ALSO.has(x))) return null;
  // "Si pago…", sin tilde ni coma, es el comienzo de una pregunta.
  if (asks || /^\W*si ((yo|nosotros|le|se|me|lo|la) )*(pago|pagamos|puede|podemos|cancelo|cancelamos)\b/i.test(raw)) return 'duda';
  if (w.some((x) => SURE.has(x))) return 'si';
  if (HEDGE.test(t)) return 'duda';
  if (w.some((x) => PAYS.has(x)) || PAY_CANCEL.test(t)) return 'si';
  // "Bueno, gracias" es más despedida que permiso.
  return w.some((x) => OKAY.has(x)) && !w.includes('gracias') ? 'si' : 'duda';
}

/* ─────────────── lo que se dice en cualquier momento ─────────────── */

const PERSON = new RegExp(
  '\\b(persona|humano|humana|alguien|gente|asesor(a|es|as)?|operador(a|es)?|agente|ejecutiv[oa]|encargad[oa]|gerente|representante|supervisora?)\\b|\\b(uno|una) de verdad\\b|\\bde carne y hueso\\b|\\bcomuni(que|ca)(me|nos)?\\b' +
  // "Señorita" solo pide una persona cuando se pide a la señorita.
  '|\\b(con|llam(e|en|eme|enme) a|pas(e|en)me (a|con)|busqu(e|en)(me)? a|que venga|donde esta) (la |el |una? |otr[oa] |algun[oa]? )?(senorita|muchach[oa]|joven|senora?|licenciad[oa])\\b',
);
/** Quejarse de la máquina es pedir una persona. */
const NOT_MACHINE = /\bno\b.*\b(maquinas?|robots?|computadoras?|nadie)\b|\b(maquinas?|robots?)\b.*\bno\b/;
const NO_PERSON = /\bno (quiero|necesito|ocupo|hace falta)( hablar| platicar)?( con| a)?( una?| ningun[oa]?)? ?(personas?|asesora?|agente|humano|nadie)\b/;
const CALL_ME = /(?<!\bno )(?<!\bno quiero que )(\b(me|que) llam(en|e|an|aran)\b|\bllam(en|e)(me|nos)\b)|\bllamarme\b|\bme (puede|pueden|podrian?) llamar\b|\bdevuelvan? la llamada\b|\bme (marquen|hablen) (al|por) (telefono|celular)\b/;

const OTHER_ACCOUNT = /\bme equivoque\b|\bmarque mal\b|\b(puse|di|dije) mal\b|\b(codigo|numero) (equivocado|malo|incorrecto)\b|\bno (soy|somos) (yo|es[ea]|nosotros)\b|\bno soy (?!cliente)[a-z]+$|\bno me llamo\b|\bno es (mi|nuestr[oa]) (cuenta|codigo|numero|recibo|factura|nombre|casa)\b|\bno es (mi[oa]|la mia|el mio|nuestr[oa]|de nosotros|ese|esa)\b|\b(ese|esa) no es$|\b(es|son|sale|de|para) (de |para )?(otra persona|alguien mas|otro senor|otra senora)\b|\botr[oa] (cuenta|codigo|recibo|cliente|nombre)\b|\bcambi(ar|e|eme) (de|la|el) (cuenta|codigo)\b/;

const CLAIM = /\bya (\w+ ){0,3}?(pague|cancele|abone|deposite|transferi|pagamos|cancelamos|pagad[oa]s?|cancelad[oa]s?|pagaron|cancelaron)\b|\b(pague|cancele|abone|deposite|transferi|pagamos|cancelamos|pagaron|cancelaron|pagado|cancelado|hice el pago)\b.*\b(ayer|antier|anteayer|anoche|esta manana|la semana pasada|el mes pasado|la quincena pasada|hace|el (lunes|martes|miercoles|jueves|viernes|sabado|domingo)|en el banco|en la agencia|por transferencia|en linea|por la app)\b|\bno (le |les |lo |la |los )?debo\b|\b(cobr(an|ando|aron)|cobro) (de mas|doble|dos veces|mal)\b|\bme (estan )?cobr(an|ando|aron) (mas|tanto)\b|\bcobro (esta )?(malo|equivocado)\b|\besta (mal|malo|equivocad[oa]) (el|ese|la|esa|mi) (cobro|recibo|factura|saldo|cuenta)\b/;
/** La tilde distingue "pagué" de "pague". No todos los reconocedores la escriben; si viene, vale. */
const CLAIM_ACCENT = /(^|[^a-zñáéíóú])(pagué|cancelé|aboné|deposité|pagó|canceló)(?![a-zñáéíóú])/i;
const NOT_PAID = /\bno (lo |la |le |les )?(he|hemos|ha|han|habia|pague|cancele|pagamos|cancelamos)\b/;

const NO_CARD = /\bno (tengo|tenemos|ando|andamos|traigo|traje|cargo|uso|manejo)( \w+){0,2} tarjetas?\b|\bsin tarjeta\b|\btarjetas?\b.*\bno (la |las )?(tengo|ando|traigo|traje|uso)\b|\b(olvido|quedo|perdi)\b.*\btarjeta\b|\b(efectivo|billetes?)\b/;
const NO_MONEY = /\bno (tengo|ando|traigo|traje|hay)( \w+){0,2} (pisto|dinero|plata|reales|como pagar|con que pagar)\b|\bno (me|nos) (alcanza|ajusta|han pagado)\b|\bando sin (pisto|dinero|plata)\b|\bno puedo pagar\b/;
const LATER = /\b(ahorita|ahora|hoy|todavia|aun|mejor) no\b|\bpara nada\b|\bmanana\b|(?<!\by )\b(despues|luego)\b|\bmas tarde\b|\bal rato\b|\botr[oa] (dia|rato|semana)\b|\bla proxima semana\b|\b(vengo|vuelvo|regreso|pago) el (lunes|martes|miercoles|jueves|viernes|sabado)\b|\bquincena\b|\bcuando me paguen\b/;

/** No sabe el código o no puede leerlo: no es que no quiera. */
const NO_CODE = /\bno (me lo se|me se|lo se|se cual|se donde|me acuerdo|lo recuerdo|recuerdo|lo tengo|lo ando|lo traje|lo encuentro|lo veo|lo hallo)\b|\bno (tengo|ando|traigo|traje|encuentro|hallo|veo|se|me (llego|ha llegado))( aqui| ahorita| a mano)?( el| la| mi| ese| ningun)? (codigo|recibo|numero|factura|papel)\b|\b(olvid[oe]|perdi|perdio)\b.*\b(codigo|recibo|numero|factura|papel)\b|\bse me olvido$|\b(donde|como) (esta|sale|viene|aparece|encuentro|veo|busco) (el|ese|mi) (codigo|numero)\b|\b(cual|que) (es mi )?(codigo|numero)\b|^(y )?(donde|cual) (es|esta|sale|viene|aparece)( eso)?$/;
const HELP = /\bno (le |lo |la )?(se|entiendo|puedo|veo|miro|distingo)\b|\bayud(a|eme|enme|ame|arme)\b|\bauxilio\b/;
const WAIT = /\b(esper(e|eme|ese|ate|enme)|per(ese|ate|eme|e)|aguard(e|eme)|aguante|un (momento|momentito|ratito|minuto|segundo)|momentito|dejeme (ver|buscar|pensar|sacar)|(estoy|ando) buscando|permitame)\b/;

const NET = '(internet|senal|servicio|wifi|guayfay|guaifai|router|modem|red|linea|cable|cajita)';
const DEAD = '(sirve|funciona|agarra|llega|carga|cae|da|entra|conecta|abre|jala|levanta|prende)';
const OUTAGE = new RegExp(
  `\\bno (tengo|tenemos|hay|(me |nos |se )?${DEAD})\\b.*\\b${NET}\\b|\\bsin ${NET}\\b|\\breconect|\\breactiv|\\bno (me )?carga nada\\b|\\bluz (esta |en )*roja\\b` +
  `|\\b${NET}\\b.*\\b(no (me |nos |se )?${DEAD}|(se|nos|me) (cayo|fue|va|arruino)|caid[oa]|lent[oa]|pesim[oa]|mal[oa]|roj[oa]|cortad[oa]|suspendid[oa]|cortaron|fall(a|as|ando|o))\\b` +
  `|\\b(me|nos) (lo |la )?(cortaron|corto|quitaron|suspendieron|desconectaron)\\b|\\b(cayo|fue|cortaron|corto|quitaron|suspendieron|arruino|caid[oa]|lent[oa]|pesim[oa]|mal[oa]|suspendid[oa]|fall(a|ando))\\b.*\\b${NET}\\b` +
  // "El de 500 megas está bien lento", "solo me llegan veinte megas".
  '|\\bmegas?\\b.*\\b(esta|anda|va|sigue)( \\w+){0,2} lent[oa]\\b|\\b(no|solo|apenas) (me )?(llegan?|dan)\\b.*\\bmegas?\\b|\\bme (llegan|dan) (solo|apenas)\\b.*\\bmegas?\\b',
);
const BALANCE = /\bcuant[oa]s? (le |les |se )?(debo|debemos|es|son|tengo que|hay que|sale|seria|pago|me toca|me sale)\b|^(y )?cuanto$|\b(mi saldo|saldo|estado de cuenta|que debo|debo algo|por cuanto|(que plan|cuantos megas) tengo|(cual es|como se llama) mi plan)\b/;
// En Honduras "cancelar el recibo" es pagarlo.
const PAY = /\b(pag(ar|o|ue|arlo|arla|arlos|arle|ado|amos|uemos|uemoslo|are)|cancel(ar|arlo|arla|arle|ado)|abon(ar|o)|mensualidad|recibos?|facturas?|tarjetas?)\b/;
/** De los feriados no se sabe: no se contesta con el horario de siempre. */
const HOURS = /^(?!.*\b(feriados?|navidad|semana santa|ano nuevo|de (diciembre|enero))\b).*\b(horarios?|a que hora|que hora (abren|cierran)|cuando abren|hasta que hora|(abren|atienden|trabajan|cierran) (el|los|hoy|manana|sabados?|domingos?|de noche)|estan? abiert[oa]s?)\b/;
const AGAIN = /\b(repit[ae]|repetir|repitame|otra vez|de nuevo|no (le |la |se )?(oi|escuche|escucho|entendi|oigo|oye)|como (dijo|dice)|que dijo|mande|perdon|mas (despacio|fuerte|recio))\b/;
// "El de noviembre nada más" escoge una factura; "nada más", a secas, se despide.
const LEAVE = /\b(adios|hasta (luego|manana)|nos vemos|que le vaya bien|que este bien|es todo|seria todo|solo eso|ya estuvo|ya no necesito|me voy(?! a)|con permiso)\b|^((no|ya|eso|asi|gracias|y) )*nada mas( gracias| por ahora| por hoy)?$/;

const MONTH = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)';
const PART = new RegExp(
  `\\babon(o|ar|arle|e)\\b|\\b(la mitad|una parte)\\b|\\b(solo|solamente|nada mas|unicamente)\\b.*\\b(un[oa]?|${MONTH}|ando|tengo|traigo|lempiras)\\b|\\b(un[oa]?|${MONTH})( mes)? (nada mas|solamente)\\b|\\bun mes\\b.*\\bpagar\\b`,
);
/** Dice cuánta plata es, no un código, aunque no diga lempiras: "son mil doscientos". */
const MONEY = /\b(son|eran|fueron|serian)\b/;
/** "Solo ando mil lempiras", "debo quinientos lempiras": viene por su recibo. */
const HAS_CASH = /(?<!\bno )\b(ando|traigo|tengo|debo)\b/;
const RECEIPT = /\b(recibo|comprobante|factura)\b/;
const WHICH = /\b(que|cuantos) mes(es)?\b|\b(cual|cuales) (mes(es)?|facturas?)\b/;
const SELF = /\b(usted|vos|esto|estoy hablando|hablo|ud)\b.*\b(de verdad|real|persona|gente|robot|maquina|grabacion|grabada|computadora|humana?)\b|^es (una? )?(grabacion|maquina|robot|computadora|grabada)$/;
const WANTS = /\b(quiero|quisiera|necesito|ocupo|pas(e|en)me|comuni\w*|no)\b/;
/** En Honduras "cancelar el servicio" suele ser pagarlo; el contrato, no. Darse de baja lo ve una persona. */
const QUIT = /\b(cancelar|quitar|terminar|anular|romper) (el |mi |ese |este )?contrato\b|\b(de|la) baja\b|\bya no (quiero|queremos|voy a querer) (el |este |su |mas )?(servicio|internet|contrato|cable)\b/;
const NO_PHONE = /\bno (tengo|ando|traigo|traje|uso|se usar)\b.*\b(celular|telefono|camara|cel)\b/;
const KIN = /\bsoy (la |el |su )?(hij[oa]|espos[oa]|niet[oa]|mama|papa|herman[oa]|mujer|marido|nuera|yerno|sobrin[oa]|vecin[oa])\b/;
// "Vivo en Gracias" es un lugar, no una cortesía.
const THANKS = /(?<!\b(?:de|en|a|desde|hasta) )\bgracias\b|\bmuy amable\b|\bdios (la|le|lo) bendiga\b/;

/** Pregunta por algo que se vende, no por su cuenta: "¿cuánto es el de 500 megas?", "¿cuánto sale la IP pública?". */
const SHOP = /\b(plan|planes|megas?|mbps|gigas?|instal\w*|ip|fire ?stick|disney|netflix|premium|canales|cable|primer mes|traslado|reconexion|descuento|tercera edad|router|modem|decodificador|repetidor|tecnico|(telefono|linea) fij[oa])\b/;
/** Pregunta dónde o cómo más se paga: no está pidiendo pagar aquí. */
export const WHERE_PAY = /\bdonde\b.*\b(pagar|pago)\b|\b(pagar|pagos)\b.*\b(banco|en linea|por internet|app|aplicacion|oficinas?|agencias?|tigo|transferencia|con el (telefono|celular))\b/;
/** Pregunta para cuándo es, qué pasa si no paga o cuándo le vuelve. */
export const WHEN_PAY = /\b(cuando|que dia|cuantos dias)\b.*\b(pagar|pago|venc\w+|cort(an|ar))\b|\bfecha de pago\b|\bvence\b|\bsi no pago\b|\bsi pago\b.*\b(cuando|tarda)\b|\btarda\b.*\bsi pago\b/;
const MY_DEBT = /\b(deb(o|emos)|saldo|estado de cuenta|(que plan|cuantos megas) tengo|(cual es|como se llama) mi plan)\b/;
/** El número de la empresa, no el suyo: "¿qué número de WhatsApp tienen?", "¿a qué número llamo?". */
const CONTACT = /\b(whats ?app?|(g?u|w)as+ap)\b|\ba que numero\b|\bnumero (de|para) (ventas|ayuda|atencion|llamar(los|les)?)\b/;

const RX: [Intent, RegExp][] = [['sin_servicio', OUTAGE], ['saldo', BALANCE], ['horario', HOURS], ['pagar', PAY], ['repetir', AGAIN], ['adios', LEAVE], ['gracias', THANKS]];

/* ─────────────── con el lector encendido ─────────────── */

/** Está peleando con la tarjeta o buscándola: quiere pagar, no detenerse. */
const TRYING = /\bno (se(?! si\b)|puedo(?! (hoy|ahorita|ahora)\b)|entiendo|veo|miro|encuentro|hace nada|me deja|(me )?(la |lo )?(quiere )?(pasa|pasar|agarra|agarrar|lee|leer|funciona|sirve|entra|entrar|prende|jala|acepta|aceptar)|(le |la )?(oi|oigo|escuche|escucho|entendi)|hay problema|se preocupe|tenga pena)\b|\b(busc(ar|o|ando)|sacar|sacando|saco)\b/;
const STOP = /^(no|nel|nombe|alto)\b|(?<!\b(o|por que) )\bno$|\b(yo|eso|hoy|ahorita|ahora) no\b|\b(nada|nunca|jamas|ni loco|olvid(elo|ese)|cierre(lo)?|apaga(lo)?)\b|\b(ya no|no quiero|mejor no|basta|esper(e|eme|ese|ate)|per(ese|ate|eme)|aguard(e|eme)|aguante|arrepenti|apag(ue|uelo|uela|ar|uen)|deten(ga|galo|gan|er|gase)|par(e|elo|en|ar)|quit(e|elo|ela|ar)|dej(e|elo|ela|alo|emoslo)|regres(ar|e|ese)|volver|atras|salir|cancel(ar|e|elo|ela|en|alo|arlo|arla|emos))\b/;

/**
 * Entiende lo que casi siempre se dice frente a una ventanilla. Es determinista a
 * propósito: el dinero no depende de lo que se le ocurra a un modelo de lenguaje.
 */
export function understand(raw: string, step: string): Understanding {
  const full = clean(raw);
  if (!full) return { intent: 'nada' };
  const t = plain(full);
  // Solo saludó o la llamó: "buenas tardes, señorita".
  if (!t) return { intent: 'saludo' };
  const asked = raw.includes('?');
  const other = OTHER_ACCOUNT.test(t);
  const claims = (CLAIM.test(t) || CLAIM_ACCENT.test(raw)) && !NOT_PAID.test(t);
  const self = SELF.test(full) && !WANTS.test(full);
  const person = !other && !self && !HOURS.test(t) && (PERSON.test(full) || NOT_MACHINE.test(t));

  if (step === 'cobrando') {
    // Ante la duda se apaga: volver a encenderlo cuesta un toque.
    if (NO_PERSON.test(t)) return { intent: 'detener' };
    if (person) return { intent: 'persona' };
    if (other) return { intent: 'otra_cuenta' };
    if (claims || NO_CARD.test(t) || NO_MONEY.test(t) || CALL_ME.test(t)) return { intent: 'detener' };
    if (/\b(hoy|ahorita|ahora) no puedo\b/.test(t)) return { intent: 'detener' };
    if (TRYING.test(t)) return { intent: AGAIN.test(t) ? 'repetir' : 'ayuda' };
    // "Voy a cancelar la factura" es pagarla: para eso ya está encendido.
    if (STOP.test(PAY_CANCEL.test(t) ? t.replace(/\bcancel\w+/, '') : t) || LATER.test(t) || LEAVE.test(t)) return { intent: 'detener' };
    return { intent: AGAIN.test(t) ? 'repetir' : 'pregunta' };
  }

  if (NO_PERSON.test(t)) return { intent: 'no' };
  if (person) return { intent: 'persona' };
  if (self) return { intent: 'quien_es' };
  if (QUIT.test(t)) return { intent: 'persona' };
  const dialing = step === 'pedir_codigo' || step === 'pedir_telefono';
  const digits = dialing ? dictated(raw, step === 'pedir_codigo' ? 4 : 8) : digitsFromSpeech(raw);
  if (dialing && digits.length >= 3) return { intent: 'dato', digits };
  if (other) return digits.length === 4 ? { intent: 'dato', digits } : { intent: 'otra_cuenta' };
  if (CALL_ME.test(t)) return { intent: 'que_me_llamen' };
  if (claims) return { intent: 'reclamo' };
  if (NO_CARD.test(t)) return { intent: 'sin_tarjeta' };

  const paying = step === 'ofrecer_pago';
  const yesNo = paying || step === 'confirmar_falla' || step === 'ofrecer_llamada';
  if (paying && !asked && KIN.test(t) && !/\bno (quiero|puedo|voy)\b/.test(t)) return { intent: 'pagar' };
  const cash = saysMoney(raw);
  // "No, es el 2045, ando 500 lempiras": el código manda.
  if (paying && cash && digits.length === 4) return { intent: 'dato', digits };
  if (paying && PART.test(t) && !NO_MONEY.test(t)) return { intent: 'abono' };
  if (WHICH.test(t) && step !== 'inicio' && !dialing) return { intent: 'meses' };
  if (paying && ((MONEY.test(t) && digits.length === 4) || (cash && !/^no\b/.test(t)))) return { intent: 'pagar' };
  if (step === 'algo_mas' && NO_PHONE.test(t)) return { intent: 'sin_celular' };
  if (step === 'algo_mas' && RECEIPT.test(t) && !/\b(pag|cancel|abon)|\b(otr[oa]|mama|papa|debo)\b/.test(t)) return { intent: 'recibo' };
  if (paying) {
    const a = accepts(t, raw);
    if (a) return { intent: a === 'si' ? 'si' : 'pagar' };
    // "Cancélelo" aquí es dejarlo. "Cancelar", a secas, puede ser cualquiera de las dos: se pregunta.
    if (/\bcancel(e|elo|ela|en|alo)\b/.test(t)) return { intent: 'no' };
  }
  if (made(t, [NO], NO_ALSO) && !/\bnada mas\b/.test(t)) return { intent: 'no' };

  if (!paying && digits === '' && (WHERE_PAY.test(t) || WHEN_PAY.test(t)) && (asked || /^(y )?(en )?(donde|cuando|que (dia|pasa)|puedo|se puede)\b/.test(t))) return { intent: 'pregunta' };
  const found = RX.find(([, rx]) => rx.test(t))?.[0];
  const shopping = (SHOP.test(t) || megasFromSpeech(raw) !== null) && !MY_DEBT.test(t);
  const hit = shopping && (found === 'saldo' || (found === 'pagar' && /\bcuant[oa]\b|\bmensualidad\b/.test(t))) ? undefined : found;
  const about = hit === 'sin_servicio' || hit === 'saldo' || hit === 'horario';
  if (yesNo && !asked && !about && (LATER.test(t) || NO_MONEY.test(t))) return { intent: 'no' };
  if (!about && NO_CODE.test(t) && !CONTACT.test(t)) return { intent: step === 'pedir_telefono' ? 'no' : 'ayuda' };
  if (step === 'confirmar_falla' && /^(si|claro|dale|por favor)\b/.test(t) && hit !== 'pagar') return { intent: 'si' };
  if (hit && hit !== 'pagar' && hit !== 'gracias') return withCode(hit, digits);
  if (HELP.test(t) && (hit !== 'pagar' || /\bno\b/.test(t))) return { intent: 'ayuda' };
  if (WAIT.test(t)) return { intent: 'espere' };
  if (step === 'ofrecer_llamada' && /\b(usted|atiendame|sigamos)\b/.test(t)) return { intent: 'no' };
  // "No, es que…" ya contestó. "No, quiero…" está pidiendo otra cosa.
  if ((yesNo || step === 'pedir_telefono') && /^no\b/.test(t) && !/\b(quiero|quisiera|necesito|ocupo|busco|problema|se preocupe|tenga pena)\b/.test(t)) return { intent: 'no' };
  if ((dialing || step === 'confirmar_falla') && /^(mejor )?cancel(ar|e|elo|ela|alo)( eso| todo)?$/.test(t)) return { intent: 'no' };
  // Habló del recibo sin decir que sí: con un "no" de por medio lo ve el modelo; si no, se le pregunta de nuevo.
  if (paying && hit === 'pagar' && digits.length !== 4) return { intent: /\bno\b/.test(t) ? 'pregunta' : 'pagar' };
  if (hit) return withCode(hit, digits);
  if (made(t, [SURE, OKAY], YES_ALSO) || /^(por favor|esta bien|asi es|aja)$/.test(t) || (yesNo && !paying && /^(si|claro|dale|ok|okay)\b/.test(t) && !/\b(no|pero)\b/.test(t))) return { intent: 'si' };
  if (digits.length >= 3) return { intent: 'dato', digits };
  if (cash && !asked && !shopping && step !== 'pedir_telefono' && HAS_CASH.test(t)) return { intent: 'pagar' };
  return { intent: 'pregunta' };
}

/** Lo que dictó, ya con su corrección: "uno cero cero tres, no, perdón, uno cero cero dos". */
function dictated(raw: string, want: number): string {
  const all = digitsFromSpeech(raw);
  if (all.length <= want) return all;
  const last = digitsFromSpeech(raw.split(/\b(?:no|perd[oó]n|digo|dicho)\b/i).at(-1)!);
  if (last.length === want) return last;
  if (want === 8 && all.length === 11 && all.startsWith('504')) return all.slice(3);
  return all.length === want * 2 && all.slice(0, want) === all.slice(want) ? last.slice(0, want) : all;
}

const withCode = (intent: Intent, digits: string): Understanding =>
  digits.length >= 3 && (intent === 'pagar' || intent === 'saldo' || intent === 'sin_servicio') ? { intent, digits } : { intent };
