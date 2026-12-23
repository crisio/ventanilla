import type { CompanyConfig, Schedule } from '@ventanilla/core';

/**
 * Lee COMPANY. La usa el Worker y también `scripts/desplegar.sh`, con Node y sin compilar, para no
 * publicar una empresa mal escrita: por eso aquí solo se importan tipos.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (max: number) => (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : null);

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

const READ: { [K in keyof CompanyConfig]: (v: unknown) => CompanyConfig[K] | null } = {
  name: text(60), assistantName: text(30), schedule, knowledge: text(8_000),
};

/** `given`: lo que vino bien. `wrong`: lo que vino mal, por su nombre ("COMPANY" si no se pudo leer nada). */
export function readCompany(raw: unknown): { given: Partial<CompanyConfig>; wrong: string[] } {
  let o = raw;
  if (typeof raw === 'string') {
    try {
      o = raw.trim() === '' ? {} : JSON.parse(raw);
    } catch {
      o = null;
    }
  }
  if (!isObj(o)) return { given: {}, wrong: raw === undefined ? [] : ['COMPANY'] };
  const given: Partial<CompanyConfig> = {};
  const wrong: string[] = [];
  for (const [key, read] of Object.entries(READ)) {
    if (o[key] === undefined) continue;
    const value = read(o[key]);
    if (value === null) wrong.push(`COMPANY.${key}`);
    else Object.assign(given, { [key]: value });
  }
  return { given, wrong };
}
