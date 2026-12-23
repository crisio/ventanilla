import { describe, expect, it, vi } from 'vitest';
import {
  advance, DEMO_COMPANY, emptyState, Hub, LIMITS, MAX_LOOKUPS, MemoryData, newAssistant, toPublic, DEMO_CUSTOMERS,
  type AssistantEvent, type AssistantState, type Ctx, type HubDeps, type Payment, type ToKiosk, type ToOperator,
} from '../src/index.ts';
import { answerDemo } from '../src/demo-faq.ts';

/** martes 22 dic 2026, 12:30 y 20:00 en Tegucigalpa */
const NOON = Date.UTC(2026, 11, 22, 18, 30);
const NIGHT = Date.UTC(2026, 11, 23, 2, 0);

/** Un tótem frente al hub de verdad. `agents`: cuántos asesores hay conectados. */
async function visit({ at = NIGHT, agents = 0, over = {} }: { at?: number; agents?: number; over?: Partial<HubDeps> } = {}) {
  const box = { now: at, n: 0, out: new Map<string, (ToKiosk | ToOperator)[]>() };
  const data = new MemoryData();
  const hub = new Hub({
    data, company: DEMO_COMPANY, now: () => box.now, id: () => `id${++box.n}`,
    send: (to, m) => { const l = box.out.get(to) ?? []; l.push(structuredClone(m)); box.out.set(to, l); },
    persist: () => undefined, wakeAt: () => undefined, ice: async () => [], simulated: true, ...over,
  }, emptyState());
  const all = (k = 'k1') => (box.out.get(`totem:${k}`) ?? []) as ToKiosk[];
  const say = (k = 'k1') => all(k).filter((m) => m.t === 'avatar').at(-1)!.say;
  const v = {
    box, data, hub, all, say,
    text: (k?: string) => say(k).text,
    buttons: (k?: string) => say(k).choices.map((c) => c.id),
    kiosk: (m: unknown, k = 'k1') => hub.receive(`totem:${k}`, `c-${k}`, m),
    op: (m: unknown, a = 'a1') => hub.receive(`asesor:${a}`, `c-${a}`, m),
    /** Lo dice en voz alta y devuelve lo que contesta Lucía. */
    hear: async (text: string, k = 'k1') => { await v.kiosk({ t: 'dice', text }, k); return say(k).text; },
    tap: async (id: string, value?: string, k = 'k1') => { await v.kiosk(value ? { t: 'toca', id, value } : { t: 'toca', id }, k); return say(k).text; },
    pay: (k?: string) => all(k).filter((m) => m.t === 'cobro').at(-1)?.payment,
    arrive: async (k = 'k1') => { await hub.connectKiosk({ id: k, name: k, place: 'Gracias' }, `c-${k}`); await v.kiosk({ t: 'presencia', present: true }, k); },
    result: (approved: boolean, paymentId = v.pay()!.id) => v.kiosk({ t: 'pago_resultado', paymentId, outcome: { approved } }),
  };
  for (let i = 1; i <= agents; i++) {
    await hub.connectOperator({ id: `a${i}`, name: `Asesor ${i}`, title: 'Asesor' }, `c-a${i}`);
    await v.op({ t: 'disponible', on: true }, `a${i}`);
  }
  await v.arrive();
  return v;
}
/** Hasta "¿Lo pagamos?", con la cuenta en pantalla. */
async function offered(code = '1002', o?: Parameters<typeof visit>[0]) {
  const v = await visit(o);
  await v.hear('quiero pagar');
  await v.tap('codigo', code);
  expect(v.say().view.kind).toBe('cuenta');
  return v;
}
async function readerOn(code = '1002', o?: Parameters<typeof visit>[0]) {
  const v = await offered(code, o);
  await v.hear('sí');
  expect(v.pay()!.state).toBe('esperando_tarjeta');
  return v;
}

describe('el lector solo se enciende con un sí', () => {
  it.each([
    'Yo ya pagué eso en el banco', 'No tengo tarjeta', 'No tengo pisto para pagar', 'Mejor pago mañana', '¿De qué mes es esa factura?', 'Ese recibo no es mío', 'Eso no lo debo', 'Eso es mucho',
    'Bueno, pero ahorita no', 'quiero pagar otra cuenta', 'claro que no', 'todavía no', 'espere', '¿cuánto debo?', 'no quiero pagar', '¿Puedo pagar en efectivo?', '¿Aceptan tarjeta?', 'cancelar', 'cancélelo', 'quiero hablar con una persona',
  ])('"%s" no lo enciende, y Lucía contesta', async (said) => {
    const v = await offered();
    const before = v.all().filter((m) => m.t === 'avatar').length;
    await v.hear(said);
    expect(v.pay()).toBeUndefined();
    expect(v.all().filter((m) => m.t === 'avatar').length).toBeGreaterThan(before);
    // Desde cualquier respuesta se llega a una persona o a una llamada.
    expect(v.buttons().some((b) => b === 'que_me_llamen' || b === 'no')).toBe(true);
  });

  it.each(['Sí, señorita', 'quiero pagar', 'con tarjeta', 'sí, quiero cancelar la factura', 'dale pues'])('"%s" sí lo enciende', async (said) => {
    const v = await offered();
    expect(await v.hear(said)).toContain('ya encendí el lector por L 999.99');
    expect(v.pay()).toMatchObject({ amountCents: 99999, state: 'esperando_tarjeta' });
  });

  it('si no queda claro, pregunta con el monto; y ahí el sí vale', async () => {
    const v = await offered();
    expect(await v.hear('quiero cancelar')).toBe('¿Enciendo el lector para pagar L 999.99? Dígame «sí», o «ahora no».');
    expect(v.say().speech).toContain('novecientos noventa y nueve lempiras con noventa y nueve centavos');
    await v.hear('sí');
    expect(v.pay()!.state).toBe('esperando_tarjeta');
  });

  it('un "sí" contesta la última pregunta, no la de antes', async () => {
    // Lo que contesta el modelo de lenguaje también puede ser un ofrecimiento
    let answer = 'También hay un plan de 100 megas. ¿Le interesa?';
    let v = await offered('1002', { over: { interpret: async () => ({ intent: 'pregunta', answer }) } });
    await v.hear('¿y hay más rápido?');
    expect(await v.hear('ah, sí')).toContain('¿Enciendo el lector');
    answer = 'Soy una asistente virtual. Si prefiere, le busco a alguien de verdad.';
    await v.hear('¿usted es un robot?');
    expect(await v.hear('sí')).toContain('¿A qué número le llamamos?');
    expect(v.pay()).toBeUndefined();
    // Lucía no entiende y ofrece una llamada: el sí es a la llamada
    v = await offered();
    await v.hear('eso es mucho');
    expect(await v.hear('bien caro está')).toContain('¿Le pido a un asesor que le llame?');
    expect(await v.hear('sí')).toContain('¿A qué número le llamamos?');
    expect(v.pay()).toBeUndefined();
    // Pidió una persona y agradece mientras espera
    v = await offered('1002', { at: NOON, agents: 1 });
    await v.hear('quiero hablar con una persona');
    await v.hear('sí, gracias');
    expect(v.pay()).toBeUndefined();
    // El botón sigue diciendo lo que hace
    await v.tap('si');
    expect(v.pay()!.state).toBe('esperando_tarjeta');
  });

  it('el botón de pagar de otra pantalla pregunta antes', async () => {
    const v = await offered('1002', { at: NOON, agents: 1 });
    await v.tap('persona');
    v.box.now += LIMITS.nudgeMs;
    await v.hub.tick();
    await v.tap('pagar');
    expect(v.pay()).toBeUndefined();
    expect(v.say().view.kind).toBe('cuenta');
  });

  it('a quien dice que ya pagó no se le vuelve a ofrecer cobrar', async () => {
    const v = await visit();
    expect(await v.hear('ya cancelé y no me han conectado')).toContain('Vamos a revisarlo');
    expect(await v.hear('mil dos')).toContain('Si ya pagó, no pague otra vez');
    expect(v.say().choices.some((c) => c.kind === 'primary')).toBe(false);
    expect(await v.hear('sí')).toContain('¿A qué número le llamamos?');
  });

  it('a quien no trae tarjeta le ofrece primero ayuda, y pagar sin destacarlo', async () => {
    const v = await offered();
    expect(await v.hear('no tengo tarjeta')).toContain('otras formas de pagar');
    expect(v.say().choices.map((c) => [c.id, c.kind])).toEqual([['que_me_llamen', 'secondary'], ['pagar', 'secondary'], ['adios', 'secondary']]);
  });
});

describe('con el lector encendido', () => {
  it.each(['No', 'No, gracias', 'Espere, me equivoqué', 'espere', 'No tengo tarjeta', 'cancele eso', 'apáguelo', 'Deténgalo', 'ya pagué'])('"%s" lo apaga', async (said) => {
    const v = await readerOn();
    expect(await v.hear(said)).toContain('No se le cobró nada');
    expect(v.pay()!.state).toBe('cancelado');
  });

  it.each(['Ayúdeme', 'no puedo', 'no me la agarra', '¿la meto aquí?', 'sí', 'espere que busco la tarjeta'])('"%s" no lo apaga, y Lucía dice cómo seguir y cómo salir', async (said) => {
    const v = await readerOn();
    expect(await v.hear(said)).toMatch(/sigue encendido por L 999\.99.*dígame «no» y lo apago/);
    expect(v.say().speech).not.toMatch(/[«»]/);
    expect(v.pay()!.state).toBe('esperando_tarjeta');
  });

  it('un segundo toque en Pagar no le quita la palabra', async () => {
    const v = await readerOn();
    const n = v.all().length;
    await v.tap('si');
    expect(v.all()).toHaveLength(n);
  });

  it('de noche, pedir una persona no deja el lector encendido y a Lucía en otra cosa', async () => {
    const v = await readerOn();
    expect(await v.hear('quiero hablar con una persona')).toContain('vuelven mañana');
    await v.hear('no');
    expect(v.pay()!.state).toBe('cancelado');
    expect(v.buttons()).toContain('que_me_llamen');
  });

  it('quien ya está en la fila no pierde su lugar por pedir una persona otra vez', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    const since = Object.values(v.hub.state.sessions)[0]!.waitingSince;
    await v.tap('pagar');
    await v.tap('codigo', '1002');
    await v.tap('si');
    v.box.now += 10_000;
    expect(await v.hear('quiero hablar con una persona')).toContain('Ya avisé');
    expect(Object.values(v.hub.state.sessions)[0]!.waitingSince).toBe(since);
  });

  it('con la tarjeta puesta no promete apagarlo', () => {
    const s: AssistantState = { ...newAssistant(), step: 'cobrando', account: toPublic(DEMO_CUSTOMERS[0]!) };
    const r = advance(s, { type: 'dice', heard: { intent: 'detener' } }, ctx({ cardIn: true }));
    expect(r.effects).toEqual([]);
    expect(r.say!.text).toContain('No la retire');
  });
});

describe('cambiar de cuenta', () => {
  it('después de "Ahora no", pagar vuelve a pedir el código', async () => {
    const v = await offered();
    await v.tap('no');
    await v.tap('pagar');
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
  });

  it.each(['Me equivoqué de código', 'ese no soy yo', 'esa no es mi cuenta', 'quiero pagar otra cuenta'])('"%s" pide otro código', async (said) => {
    const v = await offered();
    await v.hear(said);
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
    expect(await v.hear('dos mil cuarenta y cinco')).toContain('Marta');
  });

  it('tocando "No es mi cuenta" también', async () => {
    const v = await offered();
    await v.tap('otra_cuenta');
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
  });

  it('el código que dicta manda sobre la cuenta abierta', async () => {
    const v = await offered();
    expect(await v.hear('quiero pagar, mi código es 2045')).toContain('Marta');
    expect(v.pay()).toBeUndefined();
    // Decir el monto no es dictar un código
    const w = await offered('2045');
    expect(await w.hear('quiero pagar los mil quinientos noventa y nueve')).toContain('L 1,599.98');
    expect(await w.hear('quiero pagar los mil seiscientos')).toContain('L 1,599.98');
    expect(w.data.store.audit.filter((a) => a.action === 'cliente.abrir')).toHaveLength(1);
  });

  it('con el lector encendido, "me equivoqué" lo apaga y la próxima vez pide el código', async () => {
    const v = await readerOn();
    await v.hear('me equivoqué de cuenta');
    expect(v.pay()!.state).toBe('cancelado');
    await v.tap('pagar');
    expect(v.say().view.kind).toBe('teclado');
  });

  it('se puede pagar un segundo recibo de la familia', async () => {
    const v = await readerOn();
    await v.result(true);
    expect(v.buttons()).toContain('otra_cuenta');
    expect(await v.hear('quiero pagar el recibo de mi mamá')).toContain('¿Pagamos otra?');
    expect(await v.hear('4127')).toContain('Reina');
  });

  it('quien llega detrás no se encuentra con la cuenta del anterior', async () => {
    const v = await offered();
    await v.tap('adios');
    expect(await v.hear('buenas tardes')).toContain('¡Hola!');
    await v.hear('quiero pagar mi internet');
    expect(v.say().view.kind).toBe('teclado');
    // Lo que vino a hacer el que se fue sí queda en el registro de su visita.
    const w = await offered();
    await w.tap('adios');
    await w.kiosk({ t: 'presencia', present: false });
    w.box.now += LIMITS.absentMs * 20;
    await w.hub.tick();
    expect(w.data.store.sessions[0]).toMatchObject({ goal: 'pagar' });
  });
});

describe('quien no puede dar su código', () => {
  it.each(['No me sé el código', 'no me acuerdo', 'no tengo el recibo', 'No sé leer', 'no veo bien'])('"%s": no lo despide, y le ofrece una llamada', async (said) => {
    const v = await visit();
    await v.tap('pagar');
    expect(await v.hear(said)).toContain('¿Le pido a un asesor que le llame?');
    expect(v.say().view.kind).toBe('teclado');
    expect(v.buttons()).toEqual(['que_me_llamen']);
    expect(await v.hear('no')).toContain('Dígame su código');
    await v.hear(said);
    expect(await v.hear('sí, por favor')).toContain('¿A qué número le llamamos?');
  });

  it('de día le ofrece una persona', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('pagar');
    expect(await v.hear('no me sé el código')).toContain('¿Lo comunico con un asesor?');
    await v.hear('sí');
    expect(v.all().some((m) => m.t === 'espera')).toBe(true);
  });

  it('en "¿algo más?", lo que no es una despedida no lo despide', async () => {
    const v = await visit();
    await v.hear('¿a qué hora abren?');
    for (const said of ['No, quiero otra cosa', 'no, espere', 'No entiendo', 'No sé leer']) expect(await v.hear(said)).not.toContain('Gracias por venir');
    // El primer "no" es a la llamada que le acaba de ofrecer; el segundo, a "¿algo más?".
    expect(await v.hear('no')).toBe('Está bien. ¿Le ayudo con algo más?');
    expect(await v.hear('no, gracias')).toContain('Gracias por venir');
  });

  it('si falla la base, no le cuenta el intento ni le echa la culpa al código', () => {
    let s: AssistantState = { ...newAssistant(), step: 'pedir_codigo', goal: 'pagar' };
    for (let i = 0; i < MAX_LOOKUPS + 2; i++) {
      let r = advance(s, { type: 'toca', id: 'codigo', value: '1002' }, ctx());
      expect(r.effects).toEqual([{ type: 'buscar', code: '1002' }]);
      r = advance(r.state, { type: 'busqueda_fallo' }, ctx());
      expect(r.say).toMatchObject({ view: { kind: 'teclado', what: 'codigo' }, choices: [{ id: 'que_me_llamen' }] });
      expect(r.say!.text).toContain('falló nuestro sistema, no su código');
      s = r.state;
    }
    expect(s).toMatchObject({ lookups: 0, misses: 0 });
  });
});

describe('lo que se paga y lo que falta', () => {
  it('pagar una de dos facturas: ni reactivado ni al día', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    await v.op({ t: 'atender', sessionId: Object.keys(v.hub.state.sessions)[0]! });
    await v.op({ t: 'abrir_cuenta', code: '2045' });
    await v.op({ t: 'cobrar', code: '2045', invoiceIds: ['F-2045-202611'] });
    await v.kiosk({ t: 'pago_avance', paymentId: v.pay()!.id });
    await v.op({ t: 'colgar' });
    await v.result(true);
    expect(v.text()).toBe('¡Listo! Su pago de L 799.99 fue aprobado. Todavía le queda una factura por L 799.99. ¿Le ayudo con algo más?');
    expect(v.say().choices[0]).toMatchObject({ id: 'pagar', label: 'Pagar lo que falta' });
    expect(await v.hear('quiero pagar')).toContain('una factura pendiente por L 799.99');
    await v.hear('sí');
    await v.result(true);
    expect(v.text()).toContain('su internet ya está reactivado');
  });

  it('un cobro tardío de otra cuenta no cambia la que está abierta', () => {
    const ramon = toPublic(DEMO_CUSTOMERS[0]!);
    const late = { id: 'p1', customerCode: '4127', invoiceIds: ['F-4127-202612'], amountCents: 99999, state: 'aprobado', serviceActive: true } as Payment;
    const r = advance({ ...newAssistant(), step: 'algo_mas', account: ramon }, { type: 'pago', payment: late }, ctx());
    expect(r.state.account).toEqual(ramon);
    expect(r.say!.text).not.toContain('reactivado');
  });

  it('una cuenta sin deuda pero suspendida no se da por activa', () => {
    const a = { ...toPublic(DEMO_CUSTOMERS[2]!), status: 'suspendido' as const };
    const r = advance({ ...newAssistant(), step: 'buscando', goal: 'saldo' }, { type: 'cuenta', account: a }, ctx());
    expect(r.say!.text).toContain('aparece suspendido');
  });
});

describe('esperar a una persona', () => {
  it('dice el mismo lugar que la pantalla', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    await v.op({ t: 'atender', sessionId: Object.keys(v.hub.state.sessions)[0]! });
    const want = ['usted es el siguiente', 'hay una persona antes que usted', 'hay dos personas antes que usted'];
    for (const [i, w] of want.entries()) {
      const k = `k${i + 2}`;
      await v.arrive(k);
      expect(await v.tap('persona', undefined, k)).toContain(w);
      expect(v.all(k).filter((m) => m.t === 'espera').at(-1)!.position).toBe(i + 1);
    }
  });

  it('si ya no queda ningún asesor, lo dice y ofrece llamarle', async () => {
    const v = await offered('1002', { at: NOON, agents: 1 });
    await v.tap('persona');
    await v.op({ t: 'disponible', on: false });
    v.box.now += LIMITS.nudgeMs;
    await v.hub.tick();
    expect(v.text()).toContain('ya no hay asesores conectados');
    expect(v.text()).not.toContain('Siguen ocupados');
    expect(v.buttons()).toEqual(['si', 'no', 'que_me_llamen']);
    // Mientras deja su teléfono no se le interrumpe con lo mismo.
    await v.tap('que_me_llamen');
    v.box.now += LIMITS.nudgeMs;
    await v.hub.tick();
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'telefono' });
  });

  it('el aviso de la fila no le quita el teclado a quien está marcando', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    await v.tap('pagar');
    v.box.now += LIMITS.nudgeMs;
    await v.hub.tick();
    expect(v.text()).toContain('Su lugar en la fila está guardado');
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
  });

  it('en la fila, el teclado va sin botones que lo empujen fuera de la pantalla', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    await v.tap('pagar');
    expect(await v.hear('no me sé el código')).toContain('Un asesor ya viene');
    expect(v.say()).toMatchObject({ view: { kind: 'teclado' }, choices: [] });
  });

  it('el teléfono anotado se dice número por número', async () => {
    const v = await visit();
    await v.tap('que_me_llamen');
    await v.hear('noventa y nueve ochenta y siete sesenta y cinco cuarenta y tres');
    expect(v.say()).toMatchObject({
      text: 'Anotado. Le van a llamar al 9987-6543. ¿Le ayudo con algo más?', personal: true,
      speech: 'Anotado. Le van a llamar al nueve, nueve, ocho, siete. seis, cinco, cuatro, tres. ¿Le ayudo con algo más?',
    });
    expect(await v.hear('me equivoqué de número')).toContain('¿A qué número le llamamos?');
  });
});

describe('una pregunta de paso, sin servidor', () => {
  const demo = () => visit({ over: { interpret: async (text) => answerDemo(text) } });

  it.each(['¿Cuánto cuesta el de mil megas?', 'Quiero el plan de 1000 megas', '¿y el de mil?', '¿cuánto sale el de 1000 mbps?'])('"%s" no se busca como código, ni al llegar ni con el teclado abierto', async (said) => {
    const v = await demo();
    const look = vi.spyOn(v.data, 'findCustomer');
    expect(await v.hear(said)).toContain('Gamer Elite y cuesta L 2,999.99');
    await v.tap('pagar');
    for (let i = 0; i < MAX_LOOKUPS + 1; i++) expect(await v.hear(said)).toContain('Gamer Elite');
    expect(look).not.toHaveBeenCalled();
    // Los intentos siguen completos, y el código se busca a la primera.
    expect(Object.values(v.hub.state.sessions)[0]!.assistant).toMatchObject({ lookups: 0, misses: 0 });
    expect(await v.hear('mi código es mil dos')).toContain('Ramón');
  });

  it('una respuesta larga no empuja los botones fuera de la pantalla', async () => {
    const v = await demo();
    await v.tap('sin_servicio');
    // La corta cabe arriba del teclado.
    await v.hear('¿Tienen WhatsApp?');
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
    // La lista de oficinas va sola, y con un toque se vuelve al teclado.
    expect(await v.hear('¿Dónde hay oficinas?')).toContain('Hay 14 oficinas');
    expect([v.say().view.kind, v.buttons()]).toEqual(['ninguna', ['pagar', 'sin_servicio', 'que_me_llamen']]);
    await v.tap('sin_servicio');
    expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
    // Y el código también vale sin volver.
    await v.hear('¿Dónde hay oficinas?');
    expect(await v.hear('mil dos')).toContain('Ramón');
    expect(v.say().view.kind).toBe('cuenta');
    await v.hear('¿Dónde hay oficinas?');
    expect([v.say().view.kind, v.buttons()]).toEqual(['ninguna', ['si', 'no', 'que_me_llamen']]);
    await v.tap('si');
    await v.result(true);
    // El recibo se queda: es el único comprobante que tiene enfrente.
    await v.hear('quiero el plan de mil megas');
    expect([v.say().view.kind, v.buttons()]).toEqual(['recibo', ['adios']]);
  });

  it('ninguna frase con el teclado abierto pasa de lo que cabe, tampoco en el silencio', () => {
    for (const goal of ['pagar', 'sin_servicio', 'saldo'] as const) {
      const start = { ...newAssistant(), step: 'pedir_codigo' as const, goal };
      const says: AssistantEvent[] = [{ type: 'busqueda_fallo' }, { type: 'cuenta', account: null }, ...([{ intent: goal }, { intent: 'otra_cuenta' }, { intent: 'reclamo' }, { intent: 'dato', digits: '100' }] as const).map((heard) => ({ type: 'dice' as const, heard }))];
      for (const ev of says) {
        let r = advance(start, ev, ctx());
        for (let i = 0; i < 2; i++) {
          expect(r.say!.view.kind).toBe('teclado');
          expect(r.say!.text.length, r.say!.text).toBeLessThanOrEqual(140);
          r = advance(r.state, { type: 'silencio' }, ctx());
        }
      }
    }
  });

  it('un código que es un número redondo sigue siendo un código', async () => {
    const v = await demo();
    const look = vi.spyOn(v.data, 'findCustomer');
    await v.tap('pagar');
    expect(await v.hear('mi código es 1000')).toContain('No encontré ese código');
    expect(look).toHaveBeenCalledWith('1000');
  });

  it('el dinero que anda no se busca como código, y se le sigue pidiendo el suyo', async () => {
    const v = await demo();
    const look = vi.spyOn(v.data, 'findCustomer');
    for (let i = 0; i < 2; i++) {
      await v.hear('Solo ando mil lempiras');
      expect(v.say().view).toMatchObject({ kind: 'teclado', what: 'codigo' });
    }
    expect(look).not.toHaveBeenCalled();
    expect(await v.hear('es el mil dos, ando quinientos lempiras')).toContain('Ramón');
    expect(await v.hear('solo ando mil lempiras')).toContain('Yo solo puedo cobrar todo junto: L 999.99');
  });
});

describe('volver de una llamada', () => {
  const inCall = async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    const fila = v.box.out.get('asesor:a1')!.filter((m) => m.t === 'fila').at(-1) as Extract<ToOperator, { t: 'fila' }>;
    await v.op({ t: 'atender', sessionId: fila.queue[0]!.sessionId });
    await v.op({ t: 'abrir_cuenta', code: '1002' });
    return v;
  };
  const drop = async (v: Awaited<ReturnType<typeof inCall>>) => {
    await v.hub.disconnect('asesor:a1', 'c-a1');
    v.box.now += LIMITS.graceMs + 1;
    await v.hub.tick();
  };
  const charge = (v: Awaited<ReturnType<typeof inCall>>) => v.op({ t: 'cobrar', code: '1002', invoiceIds: DEMO_CUSTOMERS.find((c) => c.code === '1002')!.invoices.filter((i) => i.status === 'pendiente').map((i) => i.id) });

  it('si se cayó el asesor con el lector encendido, el "no" del cliente lo apaga', async () => {
    const v = await inCall();
    await charge(v);
    expect(v.pay()!.state).toBe('esperando_tarjeta');
    await drop(v);
    expect(v.text()).toContain('El lector sigue encendido por L 999.99');
    await v.hear('no quiero pagar');
    expect(v.pay()!.state).toBe('cancelado');
  });

  it('si ya había pagado, no le dice que debe ni le ofrece pagar otra vez', async () => {
    const v = await inCall();
    await charge(v);
    await v.result(true);
    await drop(v);
    await v.hear('¿cuánto debo?');
    expect(v.text()).not.toMatch(/pendiente por|suspendido/);
    expect(v.pay()!.state).toBe('aprobado');
  });

  it('"Ya no esperar" con el lector encendido tampoco lo deja encendido', async () => {
    const v = await offered('1002', { at: NOON, agents: 1 });
    await v.tap('persona');
    await v.hear('quiero pagar');
    await v.hear('sí');
    expect(v.pay()!.state).toBe('esperando_tarjeta');
    await v.kiosk({ t: 'colgar' });
    await v.hear('no');
    expect(v.pay()!.state).toBe('cancelado');
  });
});

describe('con el lector encendido', () => {
  it.each(['que no', 'ya le dije que no', 'fíjese que siempre no', 'nada', 'olvídelo', 'hoy no puedo', 'no puedo ahorita', 'gracias pero no', 'creo que no', 'nunca'])('"%s" lo apaga', async (x) => {
    const v = await readerOn();
    await v.hear(x);
    expect(v.pay()!.state).toBe('cancelado');
  });
  it.each(['no me agarra la tarjeta', 'no me la lee', 'no me pasa', 'no la quiere leer', 'no hace nada', '¿sí o no?', 'no puedo meterla'])('"%s" lo deja encendido: está tratando de pagar', async (x) => {
    const v = await readerOn();
    await v.hear(x);
    expect(v.pay()!.state).toBe('esperando_tarjeta');
  });
});

describe('un sí que contesta otra cosa', () => {
  it.each(['espéreme tantito', 'está muy caro eso', '¿de qué mes es?'])('después de "%s", un "sí" vuelve a preguntar y no enciende', async (x) => {
    const v = await offered();
    await v.hear(x);
    await v.hear('ok');
    expect(v.pay()).toBeUndefined();
    await v.hear('sí');
    expect(v.pay()?.state).toBe('esperando_tarjeta');
  });
});

describe('quien llega y quien se va', () => {
  it('el que llega después de una despedida no ve el recibo del anterior', async () => {
    const v = await readerOn();
    await v.result(true);
    await v.tap('adios');
    await v.kiosk({ t: 'presencia', present: false });
    v.box.now += LIMITS.newcomerMs;
    await v.kiosk({ t: 'presencia', present: true });
    expect(v.say().view.kind).not.toBe('recibo');
    expect(v.buttons().length).toBeGreaterThan(1);
    expect(v.data.store.sessions).toHaveLength(1);
  });
  it('quien solo se movió un momento conserva su recibo', async () => {
    const v = await readerOn();
    await v.result(true);
    await v.tap('adios');
    const said = v.text();
    v.box.now += 8_000; // Sigue ahí un rato después de despedirse
    await v.kiosk({ t: 'presencia', present: false });
    v.box.now += LIMITS.newcomerMs - 1;
    await v.kiosk({ t: 'presencia', present: true });
    expect(v.text()).toBe(said);
    expect(v.data.store.sessions).toHaveLength(0);
  });
  it('despedirse en la fila lo saca de la fila', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    await v.tap('persona');
    await v.hear('ya me voy');
    const fila = v.box.out.get('asesor:a1')!.filter((m) => m.t === 'fila').at(-1) as Extract<ToOperator, { t: 'fila' }>;
    expect(fila.queue).toHaveLength(0);
  });
});

describe('preguntas de todos los días', () => {
  it('pagar una parte: explica que ella cobra todo junto', async () => {
    const v = await offered('2045');
    expect(await v.hear('un mes nada más')).toContain('solo puedo cobrar todo junto: L 1,599.98');
    expect(v.say().view.kind).toBe('cuenta');
    expect(await v.hear('solo ando mil lempiras')).toContain('todo junto');
    expect(v.pay()).toBeUndefined();
  });
  it('dice los meses que debe', async () => {
    const v = await offered('2045');
    expect(await v.hear('¿de qué mes es?')).toMatch(/^Son dos: \w+ y \w+\.$/);
  });
  it('"¿y mi recibo?" no le quita el código de la pantalla, ni a quien no anda celular', async () => {
    const v = await readerOn();
    await v.result(true);
    expect(await v.hear('¿y mi recibo?')).toContain('apunte la cámara');
    expect(v.say().view.kind).toBe('recibo');
    expect(await v.hear('no ando celular')).toContain('número de autorización');
    expect(v.say().view.kind).toBe('recibo');
  });
  it('dice el horario completo, también de día', async () => {
    const v = await visit({ at: NOON, agents: 1 });
    expect(await v.hear('¿a qué hora cierran?')).toMatch(/^Los asesores atienden de lunes a sábado, de ocho de la mañana a cinco de la tarde/);
    expect(v.text()).not.toMatch(/doce de la tarde|a al|de al/);
  });
  it('dice que es una asistente virtual', async () => {
    const v = await visit();
    expect(await v.hear('¿usted es de verdad?')).toContain('Soy una asistente virtual');
  });
  it('quien paga por los vecinos puede seguir más allá del tope de búsquedas', async () => {
    const v = await visit();
    for (let i = 0; i < MAX_LOOKUPS + 2; i++) {
      await v.hear('quiero pagar otra cuenta');
      await v.tap('codigo', '1002');
      expect(v.say().view.kind).toBe('cuenta');
    }
  });
  it('corregir el teléfono cambia la llamada anotada, no agrega otra', async () => {
    const v = await visit();
    await v.tap('que_me_llamen');
    await v.hear('noventa y nueve ochenta y siete');
    expect(v.text()).toContain('¿Y los otros cuatro?');
    await v.hear('sesenta y cinco cuarenta y tres');
    expect(v.text()).toContain('9987-6543');
    v.box.now += 5_000;
    await v.hear('no, es 9987 6544');
    expect(v.text()).toContain('9987-6544');
    expect(v.data.store.callbacks).toMatchObject([{ phone: '99876544' }]);
  });
  it('el código dicho dos veces o corregido se entiende', async () => {
    for (const x of ['mil dos, mil dos', 'uno cero cero tres, no, perdón, uno cero cero dos']) {
      const v = await visit();
      await v.tap('pagar');
      await v.hear(x);
      expect(v.say().view).toMatchObject({ kind: 'cuenta', account: { code: '1002' } });
    }
  });
  it('la misma falla no se reporta dos veces', async () => {
    const v = await visit();
    await v.hear('no tengo internet');
    await v.tap('codigo', '3310');
    await v.hear('sí');
    expect(v.data.store.outages).toHaveLength(1);
    await v.hear('es que no tengo internet');
    if (v.say().view.kind === 'teclado') await v.tap('codigo', '3310');
    expect(v.text()).toContain('ya está reportada');
    expect(v.data.store.outages).toHaveLength(1);
  });
});

/** Un paso suelto de Lucía, de noche y sin asesores, para lo que el hub no provoca fácil. */
function ctx(more: Partial<Ctx> = {}): Ctx {
  return { company: DEMO_COMPANY, availability: { open: false, free: 0, online: 0, waiting: 0, nextOpening: 'mañana a las ocho de la mañana' }, hour: 20, waiting: false, ...more };
}

it('de cualquier respuesta se sale con un botón', () => {
  const account = toPublic(DEMO_CUSTOMERS[1]!);
  const steps = ['inicio', 'pedir_codigo', 'ofrecer_pago', 'confirmar_falla', 'pedir_telefono', 'ofrecer_llamada', 'algo_mas'] as const;
  const intents = ['persona', 'pagar', 'sin_servicio', 'saldo', 'horario', 'que_me_llamen', 'repetir', 'saludo', 'pregunta', 'otra_cuenta', 'reclamo', 'sin_tarjeta', 'ayuda', 'espere'] as const;
  for (const step of steps) {
    for (const a of [null, account]) {
      // Lo último que dijo en ese paso trae sus botones; se arranca de una pantalla que ya los tenga.
      const seed = advance({ ...newAssistant(), account: a }, { type: 'llega' }, ctx()).state;
      for (const intent of intents) {
        const r = advance({ ...seed, step }, { type: 'dice', heard: { intent } } as AssistantEvent, ctx());
        expect([step, intent, r.say?.choices.map((c) => c.id) ?? []]).toEqual([step, intent, expect.arrayContaining([expect.stringMatching(/^(que_me_llamen|no)$/)])]);
        expect(r.effects.some((e) => e.type === 'cobrar')).toBe(false);
      }
    }
  }
});
