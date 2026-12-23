import {
  DEMO_COMPANY, emptyState, freshDemoStore, Hub, MemoryData, normalize,
  type DemoStore, type HubState, type KioskInfo, type OperatorInfo, type PeerId, type Understanding,
} from '@ventanilla/core';

/**
 * El mismo hub de Cloudflare corriendo en una pestaña. La pestaña que gana el
 * candado lo hospeda; si se cierra, otra toma su lugar con el estado guardado.
 */
export const DEMO_CHANNEL = 'ventanilla-demo';
const KEY_STATE = 'ventanilla.demo.estado';
const KEY_STORE = 'ventanilla.demo.datos';
const KEY_CLOCK = 'ventanilla.demo.reloj';

export type Frame =
  | { f: 'abre'; connId: string; role: 'totem'; info: KioskInfo }
  | { f: 'abre'; connId: string; role: 'asesor'; info: OperatorInfo }
  | { f: 'cierra'; peer: PeerId; connId: string }
  | { f: 'sube'; peer: PeerId; connId: string; msg: unknown }
  | { f: 'baja'; to: PeerId; connId: string; msg: unknown }
  | { f: 'fuera'; connId: string }
  | { f: 'hub' }
  | { f: 'reinicia' };

export type DemoClock = 'real' | 'dia' | 'noche';
export const demoClock = (): DemoClock => (localStorage.getItem(KEY_CLOCK) as DemoClock | null) ?? 'real';

/** Vuelve a dejar las facturas pendientes y nadie en la fila. Recarga las pantallas abiertas. */
export function resetDemo(clock: DemoClock = demoClock()): void {
  localStorage.setItem(KEY_CLOCK, clock);
  localStorage.removeItem(KEY_STATE);
  localStorage.removeItem(KEY_STORE);
  new BroadcastChannel(DEMO_CHANNEL).postMessage({ f: 'reinicia' } satisfies Frame);
}

function clockOffset(): number {
  const c = demoClock();
  if (c === 'real') return 0;
  // Tegucigalpa es UTC-6 todo el año: martes 12:20 (almuerzo) o martes 20:15.
  const target = c === 'dia' ? Date.UTC(2026, 11, 22, 18, 20) : Date.UTC(2026, 11, 23, 2, 15);
  return target - Date.now();
}

const FAQ: [RegExp, string][] = [
  [/disney/, 'Disney+ Standard cuesta L 319 al mes y Disney+ Premium, L 469. Se agregan a su plan.'],
  [/canal|television|\btv\b|tele\b|futbol/, 'Todos los planes traen la app ASI TV con más de 115 canales. Con los paquetes adicionales llega hasta 253.'],
  [/instal|cuanto tarda/, 'Con cobertura confirmada, la instalación se hace en menos de 24 horas.'],
  [/contrat|requisito|nuevo servicio/, 'Puede contratar en cualquiera de las 14 oficinas, donde el primer mes es gratis, o en asi.hn.'],
  [/garantia/, 'Todos los planes tienen garantía de 30 días.'],
  [/plan|precio|mega|velocidad|cuesta/, 'Hay cuatro planes: 250 Mbps a L 799.99, 500 a L 999.99, 900 a L 1,199.99 y 1000 a L 2,999.99 al mes, con impuestos incluidos.'],
  [/oficina|sucursal|tienda|donde estan/, 'ASI tiene 14 oficinas. Abren de lunes a sábado, de 8 de la mañana a 5 de la tarde.'],
  [/telefono de|numero de|whatsapp/, 'Atención al cliente es el 2544-0601, y ventas, el 3270-2550.'],
  [/efectivo|billete/, 'Aquí solo recibo tarjetas de crédito y débito. En efectivo puede pagar en las oficinas de ASI.'],
  [/vence|fecha de pago|cuando (tengo que )?pag/, 'La fecha de vencimiento viene en su factura. Si el servicio se suspende por falta de pago, se reactiva solo al pagar.'],
  [/robot|maquina|persona real|eres real|es usted real|inteligencia/, 'Soy una asistente virtual, no una persona. Si prefiere, le busco a alguien de verdad.'],
];
const answerLocally = async (text: string): Promise<Understanding | null> => {
  const t = normalize(text);
  const hit = FAQ.find(([rx]) => rx.test(t));
  return hit ? { intent: 'pregunta', answer: hit[1] } : null;
};

const read = <T>(k: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null;
  } catch {
    return null;
  }
};

let asked = false;
export function ensureLocalHub(): void {
  if (asked) return;
  asked = true;
  const host = () => new Promise<never>(() => startHost());
  if (navigator.locks) void navigator.locks.request(DEMO_CHANNEL, host);
  else void host();
}

function startHost(): void {
  const ch = new BroadcastChannel(DEMO_CHANNEL);
  const post = (f: Frame) => ch.postMessage(f);
  const offset = clockOffset();
  const conns = new Map<PeerId, string>();
  let timer = 0;

  const store = read<DemoStore>(KEY_STORE) ?? freshDemoStore();
  const state = read<HubState>(KEY_STATE) ?? emptyState();
  // Las conexiones guardadas ya no existen: cada pantalla se vuelve a presentar.
  const now = () => Date.now() + offset;
  for (const k of Object.values(state.kiosks)) {
    k.connId = null;
    k.present = false;
  }
  for (const o of Object.values(state.operators)) o.connId = null;
  // Tienen el mismo margen para volver que tras un corte; si no vuelven, la atención se cierra.
  for (const s of Object.values(state.sessions)) {
    s.kioskLostAt ??= now();
    if (s.mode === 'llamada') s.operatorLostAt ??= now();
  }
  let retired = false;

  const hub = new Hub(
    {
      data: new MemoryData(store, (s) => { if (!retired) localStorage.setItem(KEY_STORE, JSON.stringify(s)); }),
      company: DEMO_COMPANY,
      now,
      id: () => crypto.randomUUID(),
      send: (to, msg) => {
        const connId = conns.get(to);
        if (connId) post({ f: 'baja', to, connId, msg });
      },
      persist: (s) => { if (!retired) localStorage.setItem(KEY_STATE, JSON.stringify(s)); },
      wakeAt: (at) => {
        clearTimeout(timer);
        if (at !== null) timer = window.setTimeout(() => void hub.tick(), Math.max(50, at - Date.now() - offset));
      },
      ice: async () => [],
      simulated: true,
      interpret: answerLocally,
    },
    state,
  );

  ch.onmessage = (e: MessageEvent<Frame>) => {
    const f = e.data;
    switch (f.f) {
      case 'abre': {
        const peer: PeerId = `${f.role}:${f.info.id}`;
        const prev = conns.get(peer);
        if (prev === f.connId) return;
        if (prev) post({ f: 'fuera', connId: prev });
        conns.set(peer, f.connId);
        void (f.role === 'totem' ? hub.connectKiosk(f.info, f.connId) : hub.connectOperator(f.info, f.connId));
        return;
      }
      case 'cierra':
        if (conns.get(f.peer) === f.connId) conns.delete(f.peer);
        void hub.disconnect(f.peer, f.connId);
        return;
      case 'sube':
        void hub.receive(f.peer, f.connId, f.msg);
        return;
      case 'reinicia':
        // Lo que todavía esté en marcha no debe volver a escribir los datos viejos.
        retired = true;
        return;
    }
  };
  post({ f: 'hub' });
  void hub.tick();
}

/** Al reiniciar la demo, todas las pantallas abiertas se recargan. */
new BroadcastChannel(DEMO_CHANNEL).onmessage = (e: MessageEvent<Frame>) => {
  if (e.data.f === 'reinicia') setTimeout(() => location.reload(), 120);
};
