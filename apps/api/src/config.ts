import { DEMO_COMPANY, type CompanyConfig } from '@ventanilla/core';
import { readCompany } from './company.ts';

/** Todo lo que se ajusta sin tocar la lógica. */

/** Modelos de Workers AI. Si Cloudflare retira uno, se cambia aquí y en ninguna otra parte. */
export const MODELS = {
  tts: '@cf/deepgram/aura-2-es',
  /** Voz femenina latinoamericana. La que viene por defecto en el modelo es masculina. */
  ttsSpeaker: 'selena',
  stt: '@cf/deepgram/nova-3',
  /** Sin idioma explícito, nova-3 transcribe como inglés. */
  sttLanguage: 'es-419',
  sttFallback: '@cf/openai/whisper-large-v3-turbo',
  llm: '@cf/google/gemma-4-26b-a4b-it',
} as const;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const LIFE = {
  operatorSession: 12 * HOUR,
  /** Un equipo recordado: se alarga al usarse, así que en la práctica no vence. Abandonado más de un año, sí. */
  rememberedSession: 400 * DAY,
  /** Lo que tiene que pasar para volver a alargarla: como mucho una escritura al día por equipo. */
  renewEvery: DAY,
  /** Un enlace de una sola vez que nadie abrió. */
  link: 7 * DAY,
  ticket: 30_000,
  /** Lo que una consola sigue conectada sin volver a comprobar su sesión. */
  liveCheck: 12 * HOUR,
  pairing: 15 * MIN,
  /** Más que cualquier llamada, para que las credenciales de TURN no venzan a la mitad. */
  turnSeconds: 4 * 60 * 60,
  interpretMs: 4_000,
  /** El tótem espera 9 segundos por audio: escuchar y todos los relevos tienen que caber ahí. */
  sttMs: 8_200,
  /** Lo normal es que conteste antes de 2 segundos. */
  sttGapMs: 2_200,
  ttsMs: 8_000,
  turnMs: 3_000,
  /** Mandar un SMS o comprobar su código. */
  smsMs: 10_000,
  /** Comprobar la llave de Higgsfield o preguntar por un pedido. */
  higgsfieldMs: 10_000,
  /** Hacerle un pedido. Más largo: si no se espera la respuesta, no se sabe si cobró. */
  orderMs: 25_000,
  /** Cada cuánto se le pregunta por el mismo pedido. */
  followUpMs: 4_000,
  /** Bajar una imagen que entregó. */
  downloadMs: 45_000,
  /** Lo que tarda en darse por perdido un pedido: si Higgsfield dice que todavía lo está haciendo, y si no contesta. */
  lostMs: HOUR,
  silentMs: 24 * HOUR,
  /** Lo que le sirve a Higgsfield la dirección de un retrato o de la base. */
  linkMs: 24 * HOUR,
  /** Lo que una llamada espera a la bóveda: con D1 lenta sale con la del despliegue o con STUN. */
  vaultMs: 2_000,
  /** Días que se guardan las visitas y los pendientes ya resueltos. */
  visitDays: 365,
  /** La bitácora dura más: es con lo que se aclara un reclamo. */
  auditDays: 730,
};

/** Equipos recordados por persona. Al sumar otro se olvida el que lleva más días sin usarse: el uso se anota una vez al día. */
export const MAX_DEVICES = 20;

export const LOGIN = {
  windowMs: 15 * MIN,
  /** Claves equivocadas antes de cerrar la puerta, por usuario y dirección. */
  perPlace: 5,
  /** Y por usuario desde cualquier parte: más alto, para que nadie bloquee a un asesor a propósito. */
  perUser: 25,
};

/** La app del cliente (src/clientes.ts). */
export const APP = {
  /** Lo que mide y dura el código que llega al teléfono, y cuántas veces se puede escribir mal. */
  digits: 6,
  pinMs: 10 * MIN,
  tries: 5,
  /** Códigos que se pueden pedir por hora: para un cliente desde un lugar, para él desde cualquiera, y desde un lugar para quien sea. */
  windowMs: HOUR,
  perPlaceAndCustomer: 6,
  perCustomer: 12,
  perPlace: 30,
  /**
   * SMS al día entre todos los clientes. Es el techo de lo que puede gastar quien pida códigos por molestar:
   * a unos 38 centavos de dólar cada uno, 38 dólares. Súbalo si un día normal se acerca.
   */
  smsPerDay: 100,
  /** Teléfonos recordados por cuenta. */
  phones: 5,
};

export const SIZE = {
  json: 8 * 1024,
  audio: 2 * 1024 * 1024,
  speech: 600,
  /** Un mensaje de WebSocket: una oferta SDP llega hasta 64 KB. */
  frame: 128 * 1024,
  /** Audio que vale la pena guardar en D1 (el límite por fila es 2 MB). */
  cachedAudio: 1024 * 1024,
  /** Un archivo de un rostro, o una parte de un retrato. En base64 crece un tercio y sigue cabiendo en una fila de D1 (2 MB). */
  part: 1024 * 1024,
  /** Una foto con sus datos, en una sola petición. */
  photo: (1024 + 128) * 1024,
  /** El retrato que trae una persona. */
  ownPortrait: 1.5 * 1024 * 1024,
  /** Una imagen como la entrega Higgsfield. */
  image: 8 * 1024 * 1024,
  /** El JSON que describe un rostro: casi todo son los puntos de la cara. */
  pack: 1024 * 1024,
};

/** Rostros realistas (src/humans.ts y src/photos.ts). */
export const FACE = {
  /** Cuántos hay guardados a la vez, y retratos en cada uno. */
  max: 8,
  portraits: 24,
  /** Lo que baja un tótem. */
  packBytes: 8 * 1024 * 1024,
  /** Lo publicado más lo que se está preparando para reemplazarlo. */
  storedBytes: 60 * 1024 * 1024,
  /** Techo de lo pedido a Higgsfield, en centavos: por rostro, y por día entre todos. */
  centsEach: 5_00,
  centsDay: 10_00,
};

/**
 * Techo diario por tótem, muy por encima de un día lleno. Solo cuenta el audio nuevo: lo
 * repetido sale de la caché. Son unos 2 dólares al día de voz y medio de escucha.
 */
export const DAILY = {
  spokenChars: 60_000,
  heardBytes: 200 * 1024 * 1024,
};
/** En la app entra cualquiera que tenga una cuenta: poco por cliente, y entre todos lo mismo que un tótem. */
export const DAILY_APP = {
  who: 'app',
  each: { spokenChars: 8_000, heardBytes: 20 * 1024 * 1024 },
  all: DAILY,
};

/**
 * La demostración pública también escucha, y ahí nadie se ha identificado: lo que se gasta es poco
 * y entre todos. 60 MB son 31 minutos de voz al día, unos 17 centavos de dólar. Después, se toca la pantalla.
 */
export const DEMO_EAR = {
  who: 'demostracion',
  /** La frase más larga que corta el teléfono dura 14 segundos. */
  bytes: 480 * 1024,
  dailyBytes: 60 * 1024 * 1024,
};

export const allowedOrigins = (env: Env): string[] =>
  (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);

/** Solo "simulado" simula. Un valor mal escrito exige firma: es preferible no cobrar a aprobar de mentira. */
export const isSimulated = (env: Env): boolean => env.PAYMENTS_MODE === 'simulado';

/** Empresa configurada en COMPANY (objeto o texto JSON). `problems` dice qué se ignoró, para el supervisor. */
export function companyOf(env: Env): { company: CompanyConfig; problems: string[] } {
  const { given, wrong } = readCompany(env.COMPANY);
  const problems = wrong.map((w) => (w === 'COMPANY' ? 'COMPANY no es JSON válido; se usan los datos de demostración.' : `${w} no es válido; se usa el de demostración.`));
  if (given.name === undefined && problems.length === 0) problems.push('Falta COMPANY: se usan el nombre, el horario y los planes de la empresa de demostración.');
  return { company: { ...DEMO_COMPANY, ...given }, problems };
}
