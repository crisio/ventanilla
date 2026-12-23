import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export interface Config {
  puerto: number;
  /** Sitios que pueden usar el lector: "https://totem.ejemplo.hn". */
  origenes: string[];
  /** Se copia en la pantalla de instalación del tótem. */
  token: string;
  /** Firma los resultados. Lo entrega el servidor, uno por tótem; la página nunca lo ve. */
  secreto: string;
  terminal: 'simulada' | 'banco';
  /** Tope por cobro, en centavos. */
  montoMaximo: number;
  /** Carpeta del cuaderno de cobros, relativa a este archivo. */
  datos: string;
  /** Solo pruebas: acepta cobros de un hub en modo real con la terminal simulada. */
  simularCobrosReales?: boolean;
  /** Solo pruebas: tiempos de la terminal simulada. */
  simulada?: { tarjetaMs?: number; bancoMs?: number };
}

export function createConfig(file: string, origins: string[], port = 47611): Config {
  if (existsSync(file)) throw new Error(`Ya existe ${file}. Si quiere claves nuevas, guárdelo aparte primero.`);
  const c: Config = {
    puerto: port, origenes: origins.map(origin), token: randomBytes(16).toString('hex'), secreto: randomBytes(32).toString('hex'),
    terminal: 'simulada', montoMaximo: 2_000_000, datos: 'datos',
  };
  if (c.origenes.length === 0) throw new Error('Falta el sitio del tótem: --origen https://totem.ejemplo.hn');
  writeFileSync(file, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
  return c;
}

/** Pone el secreto que entregó el servidor. `iniciar` deja uno al azar que solo sirve para probar. */
export function saveSecret(file: string, raw: string): void {
  const secreto = raw.trim();
  if (!/^[0-9a-f]{64}$/.test(secreto)) throw new Error('Ese secreto no está completo: son 64 letras y números, tal como los mostró el servidor.');
  readConfig(file);
  const c = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  // Se escribe aparte y se cambia de golpe: un corte de luz no deja el archivo a medias.
  writeFileSync(`${file}.nuevo`, `${JSON.stringify({ ...c, secreto }, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.nuevo`, file);
}

export function readConfig(file: string): Config {
  if (!existsSync(file)) throw new Error(`No existe ${file}. Créelo con: node puente.mjs iniciar --origen https://totem.ejemplo.hn`);
  const c = JSON.parse(readFileSync(file, 'utf8')) as Partial<Config>;
  const bad = (what: string) => new Error(`${file}: ${what}`);
  if (!Number.isInteger(c.puerto) || c.puerto! < 1024 || c.puerto! > 65_535) throw bad('"puerto" debe ser un número entre 1024 y 65535.');
  if (!Array.isArray(c.origenes) || c.origenes.length === 0) throw bad('"origenes" debe tener al menos un sitio.');
  if (typeof c.token !== 'string' || c.token.length < 32) throw bad('"token" debe tener al menos 32 caracteres.');
  if (typeof c.secreto !== 'string' || c.secreto.length < 64) throw bad('"secreto" debe tener al menos 64 caracteres.');
  if (c.terminal !== 'simulada' && c.terminal !== 'banco') throw bad('"terminal" debe ser "simulada" o "banco".');
  if (!Number.isSafeInteger(c.montoMaximo) || c.montoMaximo! <= 0) throw bad('"montoMaximo" debe ser un número de centavos mayor que cero.');
  return { ...(c as Config), origenes: c.origenes.map(origin), datos: c.datos ?? 'datos' };
}

function origin(o: string): string {
  const u = URL.canParse(o) ? new URL(o) : null;
  const local = u && (/(^|\.)localhost$/.test(u.hostname) || u.hostname === '127.0.0.1');
  if (!u || !(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error(`"${o}" no sirve como origen: use https:// (http:// solo para localhost).`);
  return u.origin;
}
