import { digitsFromSpeech, normalize } from './numbers.ts';

export type Intent =
  | 'persona' | 'pagar' | 'sin_servicio' | 'saldo' | 'horario' | 'que_me_llamen'
  | 'si' | 'no' | 'repetir' | 'gracias' | 'adios' | 'saludo' | 'detener' | 'dato' | 'pregunta' | 'nada';

export interface Understanding {
  intent: Intent;
  /** Dígitos dictados, si los hay. */
  digits?: string;
  /** Respuesta libre del modelo de lenguaje a una pregunta general. */
  answer?: string;
}

const RX: [Intent, RegExp][] = [
  // "No, yo quiero hablar con una persona" lleva un "no" al inicio: esto va primero.
  ['persona', /\b(persona|humano|humana|alguien|asesora?|operadora?|agente|ejecutiv[oa]|señorita|muchach[oa]|encargad[oa]|gerente|representante)\b|\bde verdad\b|\bcomuni(que|ca)me\b/],
  ['que_me_llamen', /\b(me|que) llam(en|e|an)\b|\bllamen?me\b|\bdevuelvan? la llamada\b/],
  ['sin_servicio', /\b(no (tengo|hay|me sirve|sirve|funciona|agarra|me agarra|me llega|llega|carga))\b.*\b(internet|señal|servicio|wifi|guayfay|router|red|linea)\b|\b(internet|servicio|wifi|señal|router|linea)\b.*\b(no (sirve|funciona|agarra|llega|carga)|caid[oa]|se cayo|se fue|lent[oa]|cortad[oa]|cortaron|fall(a|ando|o))\b|\b(me|se me|nos) (cortaron|corto|quitaron|suspendieron|cayo|fue)\b|\breconect|\breactiv/],
  ['saldo', /\b(cuanto (debo|es|tengo que|sale|seria|me toca)|mi saldo|saldo|estado de cuenta|que debo|debo algo)\b/],
  // En Honduras "cancelar el recibo" es pagarlo.
  ['pagar', /\b(pag(ar|o|ue|arlo|arla|amos|uemos|are|arle)|cancelar(lo|la)? (mi|el|la|un|una|este|esta|lo|de|del) ?(internet|recibo|factura|cuenta|mes|mensualidad|saldo|que debo|servicio)?|abon(ar|o)|mensualidad|recibo|factura|tarjeta)\b/],
  ['horario', /\b(horario|a que hora|que hora (abren|cierran)|cuando abren|hasta que hora|abren (el|los))\b/],
  ['repetir', /\b(repit[ae]|repetir|otra vez|no (le )?(oi|escuche|entendi|oigo)|como dijo|mande|perdon)\b/],
  ['adios', /\b(adios|hasta luego|nos vemos|que le vaya bien|eso es todo|es todo|nada mas|ya estuvo|ya no necesito)\b/],
  ['gracias', /\b(gracias|muy amable|dios (la|le|lo) bendiga)\b/],
];

const YES = /^(si|sii+|claro|dale|va|vaya|ok|okay|okey|correcto|exacto|eso|esta bien|de acuerdo|por favor|hagale|hagamoslo|perfecto|bueno|cabal|simon|afirmativo|listo|ese soy yo|soy yo|asi es)\b/;
const NO = /^(no|nel|negativo|todavia no|ahorita no|despues|mejor no|para nada|nada)\b/;
const STOP = /^(no )?(cancelar|cancele|cancelalo|detener|pare|parar|ya no|dejelo|dejalo|mejor no|no quiero)\b|\bya no quiero\b/;
const HELLO = /^(hola|buen[oa]s|buen dia|que tal|alo|disculpe)\b/;

/**
 * Entiende lo que casi siempre se dice frente a una ventanilla. Es determinista a
 * propósito: el dinero no depende de lo que se le ocurra a un modelo de lenguaje.
 */
export function understand(raw: string, step: string): Understanding {
  const t = normalize(raw);
  if (!t) return { intent: 'nada' };
  const digits = digitsFromSpeech(raw);
  const paying = step === 'cobrando';

  if (paying && STOP.test(t)) return { intent: 'detener' };
  if (/\bno (quiero|necesito|ocupo)( hablar con)?( a)?( una| un| ningun[oa]?)? (persona|asesora?|agente|humano)\b/.test(t)) return { intent: 'no' };

  const wantsDigits = step === 'pedir_codigo' || step === 'pedir_telefono';
  const hit = RX.find(([, rx]) => rx.test(t))?.[0];
  if (hit === 'persona') return { intent: 'persona' };
  if (wantsDigits && digits.length >= 3) return { intent: 'dato', digits };

  const no = NO.test(t);
  if (hit === 'pagar' && (no || /\bno (quiero|puedo|voy a)\b/.test(t)) && !/\bno (tengo|se)\b/.test(t)) return { intent: 'no' };
  if (YES.test(t) && (step === 'ofrecer_pago' || step === 'algo_mas' || step === 'ofrecer_llamada' || step === 'confirmar_falla')) return { intent: 'si' };
  if (hit) return digits.length >= 3 && (hit === 'pagar' || hit === 'saldo' || hit === 'sin_servicio') ? { intent: hit, digits } : { intent: hit };
  if (YES.test(t)) return { intent: 'si' };
  if (no) return { intent: 'no' };
  if (/^cancelar\b/.test(t)) return { intent: 'pagar' };
  if (digits.length >= 3) return { intent: 'dato', digits };
  if (HELLO.test(t)) return { intent: 'saludo' };
  return { intent: 'pregunta' };
}
