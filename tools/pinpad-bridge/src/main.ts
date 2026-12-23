import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createConfig, readConfig, saveSecret, type Config } from './config.ts';
import { sign } from './firma.ts';
import { Ledger, ledgerPath } from './libro.ts';
import { Bridge, PROTOCOL } from './puente.ts';
import type { TerminalAdapter } from './terminal.ts';
import { BankTerminal } from './terminales/banco.ts';
import { SimulatedTerminal } from './terminales/simulada.ts';
import { listen, type Socket } from './ws.ts';

const USO = `Puente del pinpad

  node puente.mjs iniciar --origen https://totem.ejemplo.hn [--puerto 47611]
      Crea puente.json con claves nuevas.
  node puente.mjs secreto
      Pega el secreto de este tótem que entregó el servidor. Después, reinicie el puente.
  node puente.mjs
      Enciende el puente.
  node puente.mjs estado
      Muestra los últimos cobros y los que falta confirmar.
  node puente.mjs resolver <cobro> --aprobado --autorizacion 123456 [--ultimos4 1234]
  node puente.mjs resolver <cobro> --rechazado
      Cierra a mano un cobro incierto, con el reporte del banco a la vista y el puente apagado.

  --config otro/puente.json para usar otro archivo.`;

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string', default: 'puente.json' }, origen: { type: 'string', multiple: true }, puerto: { type: 'string' },
    aprobado: { type: 'boolean' }, rechazado: { type: 'boolean' }, autorizacion: { type: 'string' }, ultimos4: { type: 'string' }, ayuda: { type: 'boolean' },
  },
});
const file = resolve(v.config);
const log = (line: string) => console.log(`${new Date().toISOString()}  ${line}`);

try {
  if (v.ayuda) console.log(USO);
  else if (positionals[0] === undefined) await run(readConfig(file));
  else if (positionals[0] === 'iniciar') init();
  else if (positionals[0] === 'secreto') await secret();
  else if (positionals[0] === 'estado') show(readConfig(file));
  else if (positionals[0] === 'resolver') await settleByHand(readConfig(file), positionals[1]);
  else throw new Error(`No conozco "${positionals[0]}".\n\n${USO}`);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  console.error(err.code === 'EADDRINUSE' ? 'Ese puerto ya está ocupado: probablemente el puente ya está encendido.' : err.message);
  process.exitCode = 1;
}

function data(c: Config): string {
  return resolve(file, '..', c.datos);
}

function init(): void {
  const c = createConfig(file, v.origen ?? [], v.puerto === undefined ? undefined : Number(v.puerto));
  console.log(`Listo: ${file}

En la pantalla de instalación del tótem escriba:
  Puerto: ${c.puerto}
  Clave:  ${c.token}

Empieza con la terminal simulada. Para cobros reales falta el secreto de este tótem: node puente.mjs secreto`);
}

/** Se lee de la entrada, no de la línea de comandos: así no queda en el historial. */
async function secret(): Promise<void> {
  if (process.stdin.isTTY) console.log('Pegue el secreto y presione Enter:');
  const lines = createInterface({ input: process.stdin });
  let typed = '';
  for await (const l of lines) {
    typed = l;
    break;
  }
  lines.close();
  saveSecret(file, typed);
  console.log('Guardado. Reinicie el puente para que empiece a usarlo.');
}

async function run(c: Config): Promise<void> {
  let bridge: Bridge | null = null;
  // El puerto hace de candado: dos puentes sobre el mismo cuaderno cobrarían dos veces.
  const server = await listen({
    port: c.puerto, origins: c.origenes, protocol: PROTOCOL,
    onSocket: (s: Socket) => (bridge ? bridge.attach(s) : s.close(1013, 'Encendiendo')),
  });
  const ledger = new Ledger(ledgerPath(data(c)));
  const terminal: TerminalAdapter = c.terminal === 'banco' ? new BankTerminal() : new SimulatedTerminal({
    file: join(data(c), 'banco-simulado.json'), input: process.stdin, log,
    ...(c.simulada?.tarjetaMs === undefined ? {} : { cardMs: c.simulada.tarjetaMs }),
    ...(c.simulada?.bancoMs === undefined ? {} : { bankMs: c.simulada.bancoMs }),
  });
  bridge = new Bridge({ token: c.token, secret: c.secreto, ledger, terminal, maxCents: c.montoMaximo, allowSimulatedForReal: c.simularCobrosReales === true, log });
  log(`Escuchando en ws://127.0.0.1:${c.puerto} para ${c.origenes.join(', ')}`);
  if (terminal.simulated) log('TERMINAL SIMULADA: ningún cobro mueve dinero.');
  if (terminal.simulated && c.simularCobrosReales) log('CUIDADO: "simularCobrosReales" está activo. Este puente firma aprobados falsos; quítelo antes de atender clientes.');
  await bridge.start();

  const off = () => {
    void bridge?.stop().then(() => {
      server.close();
      process.exit(0);
    });
  };
  process.once('SIGINT', off);
  process.once('SIGTERM', off);
}

function show(c: Config): void {
  const all = [...new Ledger(ledgerPath(data(c))).entries.values()].slice(-20);
  if (all.length === 0) return console.log('Todavía no hay cobros.');
  for (const e of all) {
    const what = e.phase === 'final' ? (e.outcome?.approved ? `aprobado ${e.outcome.authCode ?? ''}${e.delivered ? '' : ' (el hub no lo ha confirmado)'}` : 'rechazado') : e.phase.replace('_', ' ');
    console.log(`${new Date(e.createdAt).toISOString()}  ${e.id}  L ${(e.amountCents / 100).toFixed(2)}  ${what}`);
  }
}

async function settleByHand(c: Config, id: string | undefined): Promise<void> {
  const server = await listen({ port: c.puerto, origins: [], protocol: PROTOCOL, onSocket: (s) => s.close(1013) });
  try {
    const ledger = new Ledger(ledgerPath(data(c)));
    const e = id ? ledger.get(id) : undefined;
    if (!e || (e.phase !== 'incierto' && e.phase !== 'con_tarjeta')) throw new Error('Ese cobro no está incierto. Vea la lista con: node puente.mjs estado');
    if (v.aprobado === v.rechazado) throw new Error('Diga si fue --aprobado o --rechazado.');
    if (v.aprobado && !/^\w{4,24}$/.test(v.autorizacion ?? '')) throw new Error('Falta el código de autorización del banco: --autorizacion 123456');
    if (v.ultimos4 !== undefined && !/^\d{4}$/.test(v.ultimos4)) throw new Error('--ultimos4 son exactamente 4 dígitos.');
    const o = v.aprobado
      ? { approved: true, authCode: v.autorizacion!, ...(v.ultimos4 ? { last4: v.ultimos4 } : {}) }
      : { approved: false, ...(v.ultimos4 ? { last4: v.ultimos4 } : {}) };
    ledger.save({ ...e, phase: 'final', updatedAt: Date.now(), outcome: { ...o, signature: sign(c.secreto, e, o) } });
    console.log(`Cobro ${e.id} cerrado como ${o.approved ? 'aprobado' : 'rechazado'}. Encienda el puente: el tótem lo entrega solo.`);
  } finally {
    server.close();
  }
}
