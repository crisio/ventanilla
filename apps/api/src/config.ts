import { DEMO_COMPANY, type CompanyConfig, type Schedule } from '@ventanilla/core';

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

export const LIFE = {
  operatorSession: 12 * HOUR,
  ticket: 30_000,
  pairing: 15 * MIN,
  /** Más que cualquier llamada, para que las credenciales de TURN no venzan a la mitad. */
  turnSeconds: 4 * 60 * 60,
  interpretMs: 4_000,
  /** El tótem espera 9 segundos por audio: los dos intentos de escuchar juntos tienen que caber ahí. */
  sttMs: 5_000,
  sttFallbackMs: 3_000,
  ttsMs: 8_000,
  turnMs: 3_000,
  /** Días que se guardan las visitas y los pendientes ya resueltos. */
  visitDays: 365,
  /** La bitácora dura más: es con lo que se aclara un reclamo. */
  auditDays: 730,
};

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

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : undefined);

function schedule(v: unknown): Schedule | null {
  if (!isObj(v) || typeof v.timeZone !== 'string' || !Array.isArray(v.days) || v.days.length !== 7) return null;
  try {
    new Intl.DateTimeFormat('es', { timeZone: v.timeZone });
  } catch {
    return null;
  }
  const minute = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 24 * 60;
  const days: Schedule['days'] = [];
  for (const d of v.days as unknown[]) {
    if (d === null) days.push(null);
    else if (isObj(d) && minute(d.open) && minute(d.close) && d.open < d.close) days.push({ open: d.open, close: d.close });
    else return null;
  }
  return { timeZone: v.timeZone, days };
}

/** Empresa configurada en COMPANY (objeto o texto JSON). `problems` dice qué se ignoró, para el supervisor. */
export function companyOf(env: Env): { company: CompanyConfig; problems: string[] } {
  const problems: string[] = [];
  let raw = env.COMPANY;
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      raw = JSON.parse(raw);
    } catch {
      problems.push('COMPANY no es JSON válido; se usan los datos de demostración.');
    }
  }
  const o = isObj(raw) ? raw : {};
  const pick = <T>(key: string, value: T | null | undefined, fallback: T): T => {
    if (value !== null && value !== undefined) return value;
    if (o[key] !== undefined) problems.push(`COMPANY.${key} no es válido; se usa el de demostración.`);
    return fallback;
  };
  const company: CompanyConfig = {
    name: pick('name', text(o.name, 60), DEMO_COMPANY.name),
    assistantName: pick('assistantName', text(o.assistantName, 30), DEMO_COMPANY.assistantName),
    schedule: pick('schedule', schedule(o.schedule), DEMO_COMPANY.schedule),
    knowledge: pick('knowledge', text(o.knowledge, 8_000), DEMO_COMPANY.knowledge),
  };
  if (o.name === undefined && problems.length === 0) problems.push('Falta COMPANY: se usan el nombre, el horario y los planes de la empresa de demostración.');
  return { company, problems };
}
