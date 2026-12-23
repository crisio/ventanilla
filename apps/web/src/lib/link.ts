import { signal, type ReadonlySignal } from '@preact/signals';
import type { FromKiosk, FromOperator, KioskInfo, OperatorInfo, ToKiosk, ToOperator } from '@ventanilla/core';
import { API_URL, ApiError, api_ } from './config.ts';
import { DEMO_CHANNEL, ensureLocalHub, type Frame } from './local-hub.ts';

/** `en_llamada`: esta cuenta atiende a alguien desde otro equipo. No se insiste solo: la persona decide. */
export type LinkStatus = 'conectando' | 'conectado' | 'sin_conexion' | 'reemplazado' | 'no_autorizado' | 'en_llamada';

/** Conexión con el hub. Se reconecta sola; la pantalla solo escucha y envía. */
export interface Link<Out, In> {
  readonly status: ReadonlySignal<LinkStatus>;
  send(m: Out): void;
  on(fn: (m: In) => void): () => void;
  /** Hora del hub: los vencimientos se calculan con ella, no con el reloj del equipo. */
  now(): number;
  close(): void;
}
/** Después de `en_llamada`, prueba otra vez. `take`: se trae la llamada para acá. `false`: todavía está en la llamada. */
interface Again { again(take: boolean): Promise<boolean> }
export type KioskLink = Link<FromKiosk, ToKiosk>;
export type OperatorLink = Link<FromOperator, ToOperator> & Again;

export const linkKioskRemote = (token: string): KioskLink => remote<FromKiosk, ToKiosk>(token);
export const linkOperatorRemote = (token: string): OperatorLink => remote<FromOperator, ToOperator>(token);
export const linkKioskLocal = (kiosk: KioskInfo): KioskLink => local<FromKiosk, ToKiosk>({ role: 'totem', info: kiosk });
export const linkOperatorLocal = (operator: OperatorInfo): OperatorLink => local<FromOperator, ToOperator>({ role: 'asesor', info: operator });

function base<In>() {
  const status = signal<LinkStatus>('conectando');
  const subs = new Set<(m: In) => void>();
  let skew = 0;
  return {
    status,
    now: () => Date.now() + skew,
    on(fn: (m: In) => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    emit(m: In) {
      const w = m as { t?: string; now?: number };
      if (w.t === 'bienvenida' && typeof w.now === 'number') skew = w.now - Date.now();
      for (const fn of [...subs]) fn(m);
    },
  };
}

function remote<Out, In>(token: string): Link<Out, In> & Again {
  const b = base<In>();
  let ws: WebSocket | null = null;
  let closed = false;
  let tries = 0;
  let timer = 0;
  let beat = 0;
  /** Cuándo se mandó el ping que nadie ha contestado; 0 si no se debe ninguno. */
  let asked = 0;

  const retry = () => {
    if (closed) return;
    b.status.value = 'sin_conexion';
    // Con variación al azar para que 50 tótems no vuelvan todos al mismo segundo.
    const wait = Math.min(20_000, 600 * 2 ** Math.min(tries++, 5)) * (0.6 + Math.random() * 0.8);
    clearTimeout(timer);
    timer = window.setTimeout(() => void open(), wait);
  };

  /** `take` va solo en ese pedido: si se repitiera, dos equipos se quitarían la llamada una y otra vez. */
  const open = async (take = false) => {
    if (closed) return;
    try {
      const { ticket } = await api_<{ ticket: string }>(`/api/ticket${take ? '?tomar=1' : ''}`, { method: 'POST', token });
      if (closed) return;
      const s = new WebSocket(`${API_URL.replace(/^http/, 'ws')}/api/ws?ticket=${encodeURIComponent(ticket)}`);
      ws = s;
      s.onopen = () => {
        tries = 0;
        asked = 0;
        b.status.value = 'conectado';
        clearInterval(beat);
        beat = window.setInterval(() => {
          if (!asked) {
            asked = Date.now();
            if (s.readyState === WebSocket.OPEN) s.send('ping');
          } else if (Date.now() - asked > 25_000) {
            // Sin red, el navegador tarda otro minuto en dar el cierre: para nosotros ya se cortó.
            // Tiene que notarse antes de los 60 s con que `deliverOutcomes` da por entregado un resultado.
            clearInterval(beat);
            ws = null;
            s.close();
            retry();
          }
        }, 15_000);
      };
      s.onmessage = (e: MessageEvent<string>) => {
        if (ws !== s) return;
        asked = 0;
        if (e.data !== 'pong') b.emit(JSON.parse(e.data) as In);
      };
      s.onclose = (e) => {
        if (ws !== s) return;
        clearInterval(beat);
        ws = null;
        if (e.code === 4001) {
          closed = true;
          b.status.value = 'reemplazado';
        } else if (e.code === 4003) {
          closed = true;
          b.status.value = 'no_autorizado';
        } else retry();
      };
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        closed = true;
        b.status.value = 'no_autorizado';
      } else if (e instanceof ApiError && e.code === 'en_llamada') {
        closed = true;
        b.status.value = 'en_llamada';
      } else retry();
    }
  };
  const wake = () => {
    if (!ws && !closed) {
      tries = 0;
      clearTimeout(timer);
      void open();
    }
  };
  addEventListener('online', wake);
  void open();

  return {
    status: b.status,
    on: b.on,
    now: b.now,
    async again(take) {
      closed = false;
      await open(take);
      return !closed;
    },
    send(m) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
    },
    close() {
      closed = true;
      clearTimeout(timer);
      clearInterval(beat);
      removeEventListener('online', wake);
      ws?.close(1000);
    },
  };
}

function local<Out, In>(who: { role: 'totem'; info: KioskInfo } | { role: 'asesor'; info: OperatorInfo }): Link<Out, In> & Again {
  const b = base<In>();
  const ch = new BroadcastChannel(DEMO_CHANNEL);
  const connId = crypto.randomUUID();
  const peer = `${who.role}:${who.info.id}` as const;
  const post = (f: Frame) => ch.postMessage(f);
  const hello = () => post({ f: 'abre', connId, ...who } as Frame);
  let retry = 0;
  let out = false;

  ch.onmessage = (e: MessageEvent<Frame>) => {
    const f = e.data;
    // Quien fue reemplazado no vuelve a presentarse: se quitarían el lugar una a la otra.
    if (out) return;
    if (f.f === 'hub') hello();
    else if (f.f === 'baja' && f.to === peer && f.connId === connId) {
      clearInterval(retry);
      b.status.value = 'conectado';
      b.emit(f.msg as In);
    } else if (f.f === 'fuera' && f.connId === connId) {
      out = true;
      clearInterval(retry);
      b.status.value = 'reemplazado';
    }
  };
  const bye = () => post({ f: 'cierra', peer, connId });
  addEventListener('pagehide', bye);
  ensureLocalHub();
  hello();
  retry = window.setInterval(hello, 700);

  return {
    status: b.status,
    on: b.on,
    now: b.now,
    again: async () => true,
    send: (m) => post({ f: 'sube', peer, connId, msg: m }),
    close() {
      clearInterval(retry);
      removeEventListener('pagehide', bye);
      bye();
      ch.close();
    },
  };
}
