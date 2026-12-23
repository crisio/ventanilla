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
  /** El tótem espera 9 segundos por audio: los dos intentos de escuchar juntos tienen que caber ahí. */
  sttMs: 5_000,
  sttFallbackMs: 3_000,
  ttsMs: 8_000,
  turnMs: 3_000,
  /** Comprobar la llave de Higgsfield o preguntar por una toma. */
  higgsfieldMs: 10_000,
  /** Hacerle un pedido. Más largo: si no se espera la respuesta, no se sabe si cobró. */
  orderMs: 25_000,
  /** Cada cuánto se le pregunta por la misma toma. */
  followUpMs: 4_000,
  /** Bajar los retratos que entregó. */
  portraitsMs: 45_000,
  /** Lo que tarda en darse por perdida una toma que Higgsfield no termina. */
  takeMs: 24 * HOUR,
  /** Lo que espera la siguiente parte de un archivo a medio subir. */
  uploadMs: 15 * MIN,
  /** Lo que le sirve a Higgsfield la dirección de un retrato. */
  portraitLinkMs: 24 * HOUR,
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

export const SIZE = {
  json: 8 * 1024,
  audio: 2 * 1024 * 1024,
  speech: 600,
  /** Un mensaje de WebSocket: una oferta SDP llega hasta 64 KB. */
  frame: 128 * 1024,
  /** Audio que vale la pena guardar en D1 (el límite por fila es 2 MB). */
  cachedAudio: 1024 * 1024,
  /** Una parte de un archivo. En base64 crece un tercio y sigue cabiendo en una fila de D1 (2 MB). */
  part: 1024 * 1024,
  /** El retrato que trae una persona, y el más grande que se acepta de Higgsfield. */
  ownPortrait: 1.5 * 1024 * 1024,
  portrait: 10 * 1024 * 1024,
  /** Una toma como la entrega Higgsfield. No se guarda: pasa hacia el navegador del supervisor. */
  take: 80 * 1024 * 1024,
  /** El JSON que describe un rostro: casi todo son las posiciones de la cabeza. */
  pack: 1024 * 1024,
};

/** Rostros realistas (src/humans.ts y src/filming.ts). Filmar uno completo cuesta unos 6 dólares, una sola vez. */
export const FACE = {
  /** Cuántos hay guardados a la vez, y retratos en cada uno. */
  max: 8,
  portraits: 24,
  /** Un archivo llega hasta en 12 partes: 12 MB. Lo publicado, hasta 60. */
  fileParts: 12,
  packBytes: 60 * 1024 * 1024,
  /** Lo publicado más lo que se está preparando para reemplazarlo. */
  storedBytes: 140 * 1024 * 1024,
  /** Techo de lo pedido a Higgsfield, en centavos: por rostro, y por día entre todos. */
  centsEach: 30_00,
  centsDay: 40_00,
};

/**
 * Techo diario por tótem, muy por encima de un día lleno. Solo cuenta el audio nuevo: lo
 * repetido sale de la caché. Son unos 2 dólares al día de voz y medio de escucha.
 */
export const DAILY = {
  spokenChars: 60_000,
  heardBytes: 200 * 1024 * 1024,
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
