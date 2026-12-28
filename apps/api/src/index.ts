import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cleanUp, createKiosk, listKiosks, listOperators, pending, receipt, recodeKiosk, removeKiosk, resolvePending, rotateBridge } from './admin.ts';
import { closeDevices, createOperator, hubOf, identify, install, isInstalled, isLastDoor, login, loginByLink, logout, newLink, pair, readOperator, removeOperator, type AppCaller, type Caller, type Operator } from './auth.ts';
import { askPin, enter, home, leave, restart } from './clientes.ts';
import { allowedOrigins, companyOf, DEMO_EAR, isSimulated, SIZE } from './config.ts';
import { dropHiggsfield, higgsfieldStatus, saveHiggsfield, testHiggsfield } from './higgsfield.ts';
import { dropSms, saveSms, smsStatus, testSms } from './sms.ts';
import type { Who } from './hub-do.ts';
import { ApiError, bad, clientIp, errorResponse, forbidden, line, notFound, readJson, throttle, unauthorized } from './http.ts';
import { activePack, createHuman, listHumans, packFile, publish, removeHuman, useHuman } from './humans.ts';
import { dropTurn, saveTurn, testTurn, turnStatus } from './ice.ts';
import { baseImage, choosePortrait, isSigned, orderPhotos, orderPortraits, ownPortrait, portraitImage, project, rawPhoto, rejectPhoto, savePhoto } from './photos.ts';
import { listen, purseOf, speak } from './voice.ts';

export { HubDO } from './hub-do.ts';

type Talker = Exclude<Caller, { kind: 'asesor' }>;
type App = { Bindings: Env };
type Ctx = Context<App>;

const app = new Hono<App>();

/* ───────── puerta de entrada ───────── */

/**
 * El WebSocket va antes que todo lo demás porque su respuesta no admite encabezados
 * nuevos. CORS no lo protege: el origen se revisa aquí, a mano.
 */
app.get('/api/ws', async (c) => {
  const origin = c.req.header('origin')?.toLowerCase();
  if (!origin || !allowedOrigins(c.env).includes(origin)) throw new ApiError(403, 'origen_no_permitido', 'Esta página no puede conectarse al sistema.');
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new ApiError(426, 'solo_websocket', 'Esta dirección es solo para conexiones WebSocket.');
  await throttle(c.env.RL_TOKEN, `ws:${clientIp(c.req.raw)}`);
  return hubOf(c.env).fetch(c.req.raw);
});

const SAFE: Record<string, string> = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  vary: 'Origin',
};

app.use('*', async (c, next) => {
  const origin = c.req.header('origin');
  const allowed = !!origin && allowedOrigins(c.env).includes(origin.toLowerCase());
  // Sin Origin no es un navegador en otra página (curl, una prueba): decide la ficha.
  if (origin && !allowed) c.res = errorResponse(new ApiError(403, 'origen_no_permitido', 'Esta página no puede usar el sistema.'));
  else if (c.req.method === 'OPTIONS') c.res = new Response(null, { status: 204 });
  else await next();

  // Solo los archivos de un rostro dicen cuánto se pueden guardar. Lo demás, nada.
  for (const [k, v] of Object.entries(SAFE)) if (k !== 'cache-control' || !c.res.headers.has(k)) c.res.headers.set(k, v);
  if (!allowed) return;
  c.res.headers.set('access-control-allow-origin', origin);
  c.res.headers.set('access-control-expose-headers', 'retry-after');
  if (c.req.method === 'OPTIONS') {
    c.res.headers.set('access-control-allow-methods', 'GET, POST, DELETE');
    c.res.headers.set('access-control-allow-headers', 'authorization, content-type');
    c.res.headers.set('access-control-max-age', '7200');
  }
});

const upTo = (maxSize: number, message: string): MiddlewareHandler => bodyLimit({ maxSize, onError: () => { throw new ApiError(413, 'muy_grande', message); } });
const audioLimit = upTo(SIZE.audio, 'El audio es muy largo. Hable en frases más cortas.');
const jsonLimit = upTo(SIZE.json, 'La solicitud es muy grande.');
/** Las rutas que reciben más que una solicitud normal. */
const LIMITS: [RegExp, MiddlewareHandler][] = [
  [/^\/api\/voz\/escuchar$/, audioLimit],
  [/^\/api\/demo\/escuchar$/, upTo(DEMO_EAR.bytes, 'El audio es muy largo. Hable en frases más cortas.')],
  [/^\/api\/humanos\/[^/]+\/fotos\/[^/]+$/, upTo(SIZE.photo, 'Cada foto puede pesar hasta 1 MB.')],
  [/^\/api\/humanos\/[^/]+\/retrato\/propio$/, upTo(SIZE.ownPortrait, 'El retrato puede pesar hasta 1.5 MB.')],
  [/^\/api\/humanos\/[^/]+\/publicar$/, upTo(SIZE.pack, 'El rostro trae demasiados datos.')],
];
app.use('/api/*', (c, next) => (LIMITS.find(([path]) => path.test(c.req.path))?.[1] ?? jsonLimit)(c, next));

app.onError((e) => errorResponse(e));
app.notFound(() => errorResponse(notFound('Esa dirección no existe.')));

async function caller(c: Ctx): Promise<Caller> {
  const who = await identify(c.env, c.req.raw);
  if (!who) throw unauthorized();
  return who;
}
async function operator(c: Ctx): Promise<Operator> {
  const who = await caller(c);
  if (who.kind !== 'asesor') throw forbidden();
  return who;
}
async function supervisor(c: Ctx): Promise<Operator> {
  const who = await operator(c);
  if (who.role !== 'supervisor') throw forbidden('Solo un supervisor puede hacer esto.');
  return who;
}
/** Quien habla con Lucía: un tótem, o un cliente con la app. */
async function talker(c: Ctx): Promise<Talker> {
  const who = await caller(c);
  if (who.kind === 'asesor') throw forbidden('Esto solo lo usa un tótem.');
  return who;
}
async function phone(c: Ctx): Promise<AppCaller> {
  const who = await caller(c);
  if (who.kind !== 'app') throw forbidden('Esto solo lo usa la app.');
  return who;
}
const param = (c: Ctx, name: string): string => {
  const v = c.req.param(name) ?? '';
  if (!/^[\w-]{1,64}$/.test(v)) throw notFound('No encontramos lo que busca.');
  return v;
};

/* ───────── estado, instalación y sesión ───────── */

app.get('/api/estado', async (c) => {
  const { company, problems } = companyOf(c.env);
  const base = {
    ok: !!c.env.AUTH_PEPPER, installed: await isInstalled(c.env),
    company: { name: company.name, assistantName: company.assistantName }, simulated: isSimulated(c.env),
  };
  const who = c.req.header('authorization') ? await identify(c.env, c.req.raw) : null;
  if (who?.kind !== 'asesor' || who.role !== 'supervisor') return c.json(base);

  const avisos = [...problems];
  const turn = (await turnStatus(c.env)).source !== 'ninguna';
  if (!turn) avisos.push('Sin TURN: en redes muy cerradas la videollamada puede no conectar. Ponga la llave en Administrar, Llaves.');
  if ((await smsStatus(c.env)).source === 'ninguna') avisos.push('Sin Twilio: a la app solo entran los clientes de prueba. Ponga la llave en Administrar, Llaves.');
  if (!c.env.AI) avisos.push('Sin Workers AI: la asistente solo entiende frases comunes y usa la voz del navegador.');
  if (!isSimulated(c.env)) {
    for (const k of await listKiosks(c.env)) if (!k.bridge) avisos.push(`${k.name} todavía no tiene secreto de puente: sus cobros no se van a aprobar.`);
  }
  return c.json({ ...base, diagnostico: { turn: turn ? 'cloudflare' : 'solo_stun', pagos: isSimulated(c.env) ? 'simulado' : 'puente', ia: !!c.env.AI, avisos } });
});

const limitDoor = (c: Ctx, door: string): Promise<void> => throttle(c.env.RL_ACCESO, `${door}:${clientIp(c.req.raw)}`);

app.post('/api/instalacion', async (c) => {
  await limitDoor(c, 'instalar');
  return c.json(await install(c.env, await readJson(c.req.raw)));
});
app.post('/api/sesion', async (c) => {
  await limitDoor(c, 'entrar');
  return c.json(await login(c.env, c.req.raw, await readJson(c.req.raw)));
});
app.post('/api/sesion/enlace', async (c) => {
  await limitDoor(c, 'entrar');
  return c.json(await loginByLink(c.env, await readJson(c.req.raw)));
});
app.get('/api/sesion', async (c) => {
  const who = await operator(c);
  const last = await isLastDoor(c.env, who);
  return c.json({ operator: who.operator, role: who.role, expiresAt: who.expiresAt, remembered: who.remembered, ...(last ? { last } : {}) });
});
app.delete('/api/sesion', async (c) => {
  await logout(c.env, await operator(c), c.req.query('aun') === '1');
  return c.json({ ok: true });
});

/* ───────── tótems ───────── */

app.post('/api/totems/vincular', async (c) => {
  await limitDoor(c, 'vincular');
  return c.json(await pair(c.env, await readJson(c.req.raw)));
});
app.get('/api/totems', async (c) => {
  await supervisor(c);
  return c.json({ totems: await listKiosks(c.env) });
});
app.post('/api/totems', async (c) => {
  const who = await supervisor(c);
  const f = await readJson(c.req.raw);
  return c.json(await createKiosk(c.env, who.operator.id, line(f.name, 'el nombre del tótem', 60), line(f.place, 'el lugar', 80)), 201);
});
app.post('/api/totems/:id/codigo', async (c) => {
  const who = await supervisor(c);
  return c.json(await recodeKiosk(c.env, who.operator.id, param(c, 'id')));
});
app.post('/api/totems/:id/puente', async (c) => {
  const who = await supervisor(c);
  return c.json({ secret: await rotateBridge(c.env, who.operator.id, param(c, 'id')) });
});
app.delete('/api/totems/:id', async (c) => {
  const who = await supervisor(c);
  await removeKiosk(c.env, who.operator.id, param(c, 'id'), c.req.query('forzar') === '1');
  return c.json({ ok: true });
});

/* ───────── la app del cliente ───────── */

app.post('/api/app/codigo', async (c) => {
  await limitDoor(c, 'app');
  return c.json(await askPin(c.env, c.req.raw, await readJson(c.req.raw)));
});
app.post('/api/app/entrar', async (c) => {
  await limitDoor(c, 'app');
  return c.json(await enter(c.env, await readJson(c.req.raw)));
});
app.get('/api/app/cuenta', async (c) => {
  const who = await phone(c);
  await throttle(c.env.RL_TOKEN, `cuenta:${who.kiosk.id}`);
  return c.json(await home(c.env, who));
});
app.get('/api/app/recibos/:paymentId', async (c) => {
  const who = await phone(c);
  await throttle(c.env.RL_TOKEN, `recibo:${who.kiosk.id}`);
  return c.json(await receipt(c.env, c.req.param('paymentId'), { customer: who.code }));
});
app.delete('/api/app/sesion', async (c) => {
  await leave(c.env, await phone(c));
  return c.json({ ok: true });
});
app.post('/api/app/reiniciar', async (c) => {
  const who = await phone(c);
  await throttle(c.env.RL_ACCESO, `reiniciar:${who.code}`);
  await restart(c.env, who);
  return c.json({ ok: true });
});

/* ───────── asesores ───────── */

const noOperator = (): ApiError => notFound('Esa persona ya no está en la lista.');

app.get('/api/asesores', async (c) => {
  await supervisor(c);
  return c.json({ asesores: await listOperators(c.env) });
});
app.post('/api/asesores', async (c) => {
  const who = await supervisor(c);
  const f = await readJson(c.req.raw);
  if (f.role !== 'asesor' && f.role !== 'supervisor') throw bad('Escoja si la persona es asesor o supervisor.');
  return c.json({ operator: await createOperator(c.env, who, readOperator(f, true), f.role) }, 201);
});
app.delete('/api/asesores/:id', async (c) => {
  const who = await supervisor(c);
  const id = param(c, 'id');
  // Así siempre queda al menos un supervisor: el que está dando la baja.
  if (id === who.operator.id) throw new ApiError(409, 'es_usted', 'No puede darse de baja a sí mismo. Pídaselo a otro supervisor.');
  if (!(await removeOperator(c.env, who, id))) throw noOperator();
  return c.json({ ok: true });
});
app.post('/api/asesores/:id/enlace', async (c) => {
  const who = await supervisor(c);
  await throttle(c.env.RL_ACCESO, `enlace:${who.operator.id}`);
  const link = await newLink(c.env, who, param(c, 'id'), (await readJson(c.req.raw)).always === true);
  if (!link) throw noOperator();
  return c.json(link, 201);
});
app.delete('/api/asesores/:id/equipos', async (c) => {
  const closed = await closeDevices(c.env, await supervisor(c), param(c, 'id'));
  if (closed === null) throw noOperator();
  return c.json({ closed });
});

/* ───────── bóveda ───────── */

app.get('/api/boveda', async (c) => {
  await supervisor(c);
  const [turn, sms, higgsfield] = await Promise.all([turnStatus(c.env), smsStatus(c.env), higgsfieldStatus(c.env)]);
  return c.json({ turn, sms, higgsfield });
});
app.post('/api/boveda/turn', async (c) => {
  const who = await supervisor(c);
  await limitDoor(c, 'boveda');
  return c.json({ turn: await saveTurn(c.env, who.operator.id, await readJson(c.req.raw)) });
});
app.post('/api/boveda/turn/probar', async (c) => {
  await supervisor(c);
  await limitDoor(c, 'boveda');
  await testTurn(c.env);
  return c.json({ ok: true });
});
app.delete('/api/boveda/turn', async (c) => {
  const who = await supervisor(c);
  return c.json({ turn: await dropTurn(c.env, who.operator.id) });
});

app.post('/api/boveda/sms', async (c) => {
  const who = await supervisor(c);
  await limitDoor(c, 'boveda');
  return c.json({ sms: await saveSms(c.env, who.operator.id, await readJson(c.req.raw)) });
});
app.post('/api/boveda/sms/probar', async (c) => {
  await supervisor(c);
  await limitDoor(c, 'boveda');
  await testSms(c.env, await readJson(c.req.raw));
  return c.json({ ok: true });
});
app.delete('/api/boveda/sms', async (c) => {
  const who = await supervisor(c);
  return c.json({ sms: await dropSms(c.env, who.operator.id) });
});

app.post('/api/boveda/higgsfield', async (c) => {
  const who = await supervisor(c);
  await limitDoor(c, 'boveda');
  return c.json({ higgsfield: await saveHiggsfield(c.env, who.operator.id, await readJson(c.req.raw)) });
});
app.post('/api/boveda/higgsfield/probar', async (c) => {
  await supervisor(c);
  await limitDoor(c, 'boveda');
  await testHiggsfield(c.env);
  return c.json({ ok: true });
});
app.delete('/api/boveda/higgsfield', async (c) => {
  const who = await supervisor(c);
  return c.json({ higgsfield: await dropHiggsfield(c.env, who.operator.id) });
});

/* ───────── rostros ───────── */

/** Freno para lo que gasta en Higgsfield. El techo en dinero lo lleva `photos.ts`. */
const limitOrders = (c: Ctx, who: Operator): Promise<void> => throttle(c.env.RL_ACCESO, `rostros:${who.operator.id}`);
/** Si la página se cierra, Cloudflare corta el trabajo a la mitad; un pedido pagado tiene que quedar anotado. */
function toTheEnd<T>(c: Ctx, job: Promise<T>): Promise<T> {
  c.executionCtx.waitUntil(job.catch(() => undefined));
  return job;
}
const portraitNumber = (c: Ctx): number => (/^\d{1,3}$/.test(c.req.param('n') ?? '') ? Number(c.req.param('n')) : 0);

app.get('/api/humanos', async (c) => {
  await supervisor(c);
  return c.json({ humanos: await listHumans(c.env) });
});
app.post('/api/humanos', async (c) => {
  const who = await supervisor(c);
  return c.json(await createHuman(c.env, who.operator.id, (await readJson(c.req.raw)).persona), 201);
});
app.get('/api/humanos/activo', async (c) => {
  await caller(c);
  return activePack(c.env, c.req.header('if-none-match'));
});
app.post('/api/humanos/usar-3d', async (c) => {
  const who = await supervisor(c);
  return c.json({ humanos: await useHuman(c.env, who.operator.id, null) });
});
app.get('/api/humanos/:id', async (c) => {
  await supervisor(c);
  return c.json(await toTheEnd(c, project(c.env, param(c, 'id'))));
});
app.delete('/api/humanos/:id', async (c) => {
  const who = await supervisor(c);
  await removeHuman(c.env, who.operator.id, param(c, 'id'));
  return c.json({ ok: true });
});
app.post('/api/humanos/:id/retratos', async (c) => {
  const who = await supervisor(c);
  await limitOrders(c, who);
  const { cents, seen } = await readJson(c.req.raw);
  return c.json(await toTheEnd(c, orderPortraits(c.env, who.operator.id, param(c, 'id'), cents, seen)));
});
/** Con firma entra Higgsfield, que no tiene sesión: solo a ese retrato y por un día. */
app.get('/api/humanos/:id/retratos/:n', async (c) => {
  const id = param(c, 'id');
  const n = portraitNumber(c);
  if (!(await isSigned(c.env, `${id}/retratos/${n}`, c.req.query('hasta'), c.req.query('firma')))) await supervisor(c);
  return portraitImage(c.env, id, n);
});
app.post('/api/humanos/:id/retrato', async (c) => {
  await supervisor(c);
  return c.json(await choosePortrait(c.env, param(c, 'id'), (await readJson(c.req.raw)).n));
});
app.post('/api/humanos/:id/retrato/propio', async (c) => {
  const who = await supervisor(c);
  await limitOrders(c, who);
  return c.json(await ownPortrait(c.env, param(c, 'id'), c.req.raw));
});
app.get('/api/humanos/:id/base', async (c) => {
  const id = param(c, 'id');
  if (!(await isSigned(c.env, `${id}/base`, c.req.query('hasta'), c.req.query('firma')))) throw forbidden('Esta dirección ya no sirve.');
  return baseImage(c.env, id);
});
app.post('/api/humanos/:id/fotos', async (c) => {
  const who = await supervisor(c);
  await limitOrders(c, who);
  const { photos, cents, seen } = await readJson(c.req.raw);
  return c.json(await toTheEnd(c, orderPhotos(c.env, who.operator.id, param(c, 'id'), photos, cents, seen, new URL(c.req.url).origin)));
});
app.get('/api/humanos/:id/fotos/:photo', async (c) => {
  await supervisor(c);
  return rawPhoto(c.env, param(c, 'id'), c.req.param('photo'));
});
app.post('/api/humanos/:id/fotos/:photo', async (c) => {
  await supervisor(c);
  const form = await c.req.raw.formData().catch(() => { throw bad('No se entendió la solicitud.'); });
  return c.json(await savePhoto(c.env, param(c, 'id'), c.req.param('photo'), form));
});
app.post('/api/humanos/:id/fotos/:photo/fallo', async (c) => {
  await supervisor(c);
  const { problem, at } = await readJson(c.req.raw);
  return c.json(await rejectPhoto(c.env, param(c, 'id'), c.req.param('photo'), problem, at));
});
app.get('/api/humanos/:id/archivos/:name', async (c) => {
  const who = await caller(c);
  return packFile(c.env, param(c, 'id'), c.req.param('name'), c.req.query('v'), who.kind === 'asesor' && who.role === 'supervisor', c.req.header('if-none-match'));
});
app.post('/api/humanos/:id/publicar', async (c) => {
  const who = await supervisor(c);
  const { pack, seen } = await readJson(c.req.raw);
  return c.json(await publish(c.env, who.operator.id, param(c, 'id'), pack, seen));
});
app.post('/api/humanos/:id/usar', async (c) => {
  const who = await supervisor(c);
  return c.json({ humanos: await useHuman(c.env, who.operator.id, param(c, 'id')) });
});

/* ───────── pendientes ───────── */

app.get('/api/pendientes', async (c) => {
  await operator(c);
  return c.json(await pending(c.env));
});
app.post('/api/pendientes/:kind/:id/resolver', async (c) => {
  const kind = c.req.param('kind');
  const who = await operator(c);
  let charged = false;
  if (kind === 'cobros') {
    // Suponer la respuesta podría cobrar dos veces o regalar un mes: tiene que venir dicha.
    const f = await readJson(c.req.raw);
    if (typeof f.charged !== 'boolean') throw bad('Diga si el banco cobró o no.');
    charged = f.charged;
    // Dar por pagada una factura sin aprobación del lector es cosa de un supervisor.
    if (charged) await supervisor(c);
  }
  await resolvePending(c.env, who.operator.id, kind, param(c, 'id'), charged);
  return c.json({ ok: true });
});

/* ───────── conexión en vivo ───────── */

app.post('/api/ticket', async (c) => {
  const who = await caller(c);
  const id: Who = who.kind !== 'asesor' ? { role: 'totem', info: who.kiosk } : { role: 'asesor', info: who.operator, sid: who.sid, expiresAt: who.expiresAt, take: c.req.query('tomar') === '1' };
  await throttle(c.env.RL_TOKEN, `boleto:${id.role}:${id.info.id}`);
  const ticket = await hubOf(c.env).issueTicket(id);
  if (!ticket) throw new ApiError(409, 'en_llamada', 'Su cuenta está en una llamada en otro equipo.');
  return c.json({ ticket });
});

/* ───────── voz ───────── */

app.post('/api/voz/decir', async (c) => {
  const who = await talker(c);
  await throttle(c.env.RL_VOZ, `decir:${who.kiosk.id}`);
  const { text, personal } = await readJson(c.req.raw);
  return speak(c.env, c.executionCtx, purseOf(who), text, { personal: personal === true, keep: who.kind === 'totem' });
});
app.post('/api/voz/escuchar', async (c) => {
  const who = await talker(c);
  await throttle(c.env.RL_VOZ, `escuchar:${who.kiosk.id}`);
  return c.json({ text: await listen(c.env, purseOf(who), c.req.raw) });
});

/**
 * El oído de la demostración pública: no hay ficha que pedir, así que solo contesta a las páginas
 * del sitio, con un freno por dirección y un techo diario entre todos. Donde se cobra de verdad no existe.
 */
app.post('/api/demo/escuchar', async (c) => {
  if (!isSimulated(c.env)) throw notFound('Esa dirección no existe.');
  if (!c.req.header('origin')) throw forbidden('Esto solo lo usa la demostración.');
  await throttle(c.env.RL_VOZ, `demo:${clientIp(c.req.raw)}`);
  return c.json({ text: await listen(c.env, [{ who: DEMO_EAR.who, spokenChars: 0, heardBytes: DEMO_EAR.dailyBytes }], c.req.raw) });
});

/* ───────── recibos ───────── */

app.get('/api/recibos/:paymentId', async (c) => {
  await throttle(c.env.RL_TOKEN, `recibo:${clientIp(c.req.raw)}`);
  return c.json(await receipt(c.env, c.req.param('paymentId'), { key: c.req.query('k') ?? '' }));
});

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    await cleanUp(env);
  },
} satisfies ExportedHandler<Env>;
