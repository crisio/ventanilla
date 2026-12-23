/**
 * El recorrido del dinero entero en un solo proceso y sin red: hub, base (SQLite), cola de
 * pendientes, pantalla del tótem, controlador del lector, puente y cuaderno son los de verdad.
 * Solo se imitan la terminal del banco, los cables y el reloj.
 */
import './dom.ts';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signal } from '@preact/signals';
import { DEMO_COMPANY, emptyState, Hub, type HubState, type Payment } from '@ventanilla/core';
import { onTestFinished, vi } from 'vitest';
import { D1DataPort } from '../../../api/src/data-d1.ts';
import { Outbox, SafeData } from '../../../api/src/outbox.ts';
import { Kiosk } from '../../src/totem/kiosk.ts';
import { saveBridgeConfig } from '../../src/pinpad/driver.ts';
import { sign } from '../../../../tools/pinpad-bridge/src/firma.ts';
import { Ledger } from '../../../../tools/pinpad-bridge/src/libro.ts';
import { Bridge } from '../../../../tools/pinpad-bridge/src/puente.ts';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

vi.mock('../../../api/src/crypto.ts', () => ({ sha256: async (t: string) => createHash('sha256').update(t).digest('hex') }));

const sockets = new Map<number, any>();
/** Cada página habla con el puente de SU equipo. */
(globalThis as any).WebSocket = class {
  constructor(url: string) {
    const C = sockets.get(Number(/:(\d+)\//.exec(url)![1]));
    return new C();
  }
};
export const NOON = Date.UTC(2026, 11, 22, 18, 30);
export const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Horas en que nadie toca nada: se adelanta el reloj, sin simular cada latido de cada pantalla. */
export const skip = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  return go(60_000);
};
/** Al azar, pero siempre igual con la misma semilla. */
export function rng(seed: number) {
  let x = (seed * 2654435761) >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 2 ** 32;
  };
}
const later = (ms: number, f: () => void) => setTimeout(f, ms);
const root = join(import.meta.dirname, '../../../..');
const SCHEMA = readFileSync(join(root, 'apps/api/migrations/0001_inicio.sql'), 'utf8');
const SEED = readFileSync(join(root, 'apps/api/seed/demo.sql'), 'utf8');

/** D1 sobre node:sqlite. */
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  db.exec(SEED);
  const st = { down: false, hook: null as null | ((sql: string, args: any[]) => void) };
  const run = (sql: string, args: any[]) => {
    if (st.down) throw new Error('D1 caída');
    const s = db.prepare(sql);
    // ?1 ?2 … por nombre
    const named: any = {};
    args.forEach((a, i) => {
      if (new RegExp(`\\?${i + 1}(?!\\d)`).test(sql)) named[`?${i + 1}`] = a;
    });
    const plain = /\?\d/.test(sql);
    const isSel = /^\s*(SELECT|WITH)/i.test(sql) || /RETURNING/i.test(sql);
    if (isSel) return { results: plain ? s.all(named) : s.all(...args), meta: { changes: 0 } };
    const r = plain ? s.run(named) : s.run(...args);
    return { results: [], meta: { changes: Number(r.changes) } };
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    sql,
    args,
    bind: (...a: any[]) => stmt(sql, a),
    all: async () => run(sql, args),
    run: async () => run(sql, args),
    first: async (c?: string) => {
      const r: any = run(sql, args).results[0];
      return r ? (c ? r[c] : { ...r }) : null;
    },
  });
  const DB: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (l: any[]) => {
      if (st.down) throw new Error('D1 caída');
      db.exec('BEGIN');
      try {
        const o = l.map((x) => run(x.sql, x.args));
        db.exec('COMMIT');
        for (const x of l) st.hook?.(x.sql, x.args);
        return o;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { DB, st, all: (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[], db };
}
function sqlStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    exec(sql: string, ...a: any[]) {
      const s = db.prepare(sql);
      const plain = /\?\d/.test(sql);
      let rows: any[] = [];
      const named: any = {};
      a.forEach((v, i) => {
        named[`?${i + 1}`] = v;
      });
      if (/^\s*SELECT/i.test(sql)) rows = plain ? s.all(named) : s.all(...a);
      else plain ? s.run(named) : s.run(...a);
      return { toArray: () => rows, one: () => rows[0] };
    },
  } as any;
}

/** La terminal del banco: un aparato aparte, que sigue vivo aunque el puente o la PC se apaguen. */
export class Pinpad {
  lit: { id: string; cents: number; card: boolean; since: number } | null = null;
  bank = new Map<string, { state: 'aprobado' | 'rechazado'; authCode?: string; last4: string }>();
  sales: { id: string; at: number }[] = [];
  listeners = new Map<string, { onCard(): void; done(r: any): void }>();
  /** No hace caso cuando se le pide apagarse: sigue encendida hasta que `hears()`. */
  deaf = false;
  private unheard: (() => void) | null = null;
  onLight: (id: string) => void = () => {};
  light(id: string, cents: number) {
    this.lit = { id, cents, card: false, since: Date.now() };
    this.sales.push({ id, at: Date.now() });
    this.onLight(id);
  }
  card(): boolean {
    if (!this.lit || this.lit.card) return false;
    this.lit.card = true;
    this.listeners.get(this.lit.id)?.onCard();
    return true;
  }
  answer(ok: boolean): boolean {
    if (!this.lit?.card) return false;
    const { id } = this.lit;
    this.lit = null;
    const r = ok
      ? { state: 'aprobado' as const, authCode: 'A' + id.replace(/\W/g, '').slice(-8), last4: '4242' }
      : { state: 'rechazado' as const, last4: '4242' };
    this.bank.set(id, r);
    this.listeners.get(id)?.done(r);
    return true;
  }
  /** Con la tarjeta puesta, el cliente cancela en el PIN. */
  pinCancel(): boolean {
    if (!this.lit?.card) return false;
    const { id } = this.lit;
    this.lit = null;
    this.listeners.get(id)?.done({ state: 'cancelado' });
    return true;
  }
  /** Le piden apagarse. */
  ask(f: () => void): void {
    if (this.deaf) this.unheard = f;
    else f();
  }
  /** Vuelve a hacer caso, y cumple lo que tenía pendiente. */
  hears(): void {
    this.deaf = false;
    this.unheard?.();
    this.unheard = null;
  }
  timeout(): void {
    if (this.lit && !this.lit.card) {
      const { id } = this.lit;
      this.lit = null;
      this.listeners.get(id)?.done({ state: 'cancelado' });
    }
  }
}
class Adapter {
  name = 'prueba';
  simulated = false;
  dead = false;
  constructor(private m: Pinpad) {}
  async start(r: any) {
    r(true);
  }
  async stop() {}
  sale(r: any, onCard: any, stop: AbortSignal) {
    this.m.light(r.id, r.amountCents);
    return new Promise<any>((res) => {
      this.m.listeners.set(r.id, { onCard: () => !this.dead && onCard(), done: (x) => !this.dead && res(x) });
      stop.addEventListener('abort', () => {
        this.m.ask(() => {
          if (this.dead) return;
          const l = this.m.lit;
          if (l?.id === r.id && !l!.card) {
            this.m.lit = null;
            res({ state: 'cancelado' });
          }
        });
      });
    });
  }
  async recover(r: any) {
    const done = this.m.bank.get(r.id);
    if (done) return done;
    if (this.m.lit?.id === r.id) {
      if (this.m.lit!.card || this.m.deaf) return { state: 'incierto' };
      this.m.lit = null;
    }
    return { state: 'cancelado' };
  }
}

export interface Opts {
  latency?: number;
  seed?: number;
}
export function world(o: Opts = {}) {
  // La página espera un rato al azar antes de reconectar con el puente: sin esto, la misma prueba no siempre da lo mismo.
  vi.spyOn(Math, 'random').mockImplementation(rng(o.seed ?? 1));
  const lat = o.latency ?? 20;
  const d = d1();
  const outsql = sqlStorage();
  let n = 0;
  let saved = JSON.stringify(emptyState());
  let gen = 0;
  let hub!: Hub;
  let safe!: SafeData;
  let wake: number | null = null;
  let alarm: any = null;
  let box!: Outbox;
  const secrets = new Map<string, string>();
  const kiosks = new Map<string, any>();
  const opOut: { to: string; m: any; at: number }[] = [];
  /** Aquí van los cuadernos de los puentes. Se borra al terminar la prueba, también si falla. */
  const dir = mkdtempSync(join(tmpdir(), 'ventanilla-libro-'));
  const close = () => rmSync(dir, { recursive: true, force: true });
  onTestFinished(close);
  const w: any = { d, opOut, kiosks, secrets, dir, close, ticks: [] as number[], onSend: null as any, errors: [] as string[] };
  const schedule = () => {
    clearTimeout(alarm);
    const times = [wake, box?.nextAt()].filter((x) => x !== null && x !== undefined) as number[];
    if (!times.length) return;
    const at = Math.max(Math.min(...times), Date.now() + 100);
    const g = gen;
    alarm = setTimeout(async () => {
      if (g !== gen) return;
      w.ticks.push(Date.now());
      await safe.flush();
      await hub.tick();
      schedule();
    }, at - Date.now());
  };
  w.bootHub = async () => {
    const g = ++gen;
    clearTimeout(alarm);
    wake = null;
    box = new Outbox(outsql, () => g === gen && schedule());
    // Al reiniciarse el objeto, lo que estaba a medias ya no sigue.
    const alive = <T>(p: Promise<T>): Promise<T> =>
      p.then(
        (v) => (g === gen ? v : new Promise<T>(() => {})),
        (e) => (g === gen ? Promise.reject(e) : new Promise<T>(() => {})),
      );
    const wrap = (x: any): any => ({
      ...x,
      bind: (...a: any[]) => wrap(x.bind(...a)),
      all: () => alive(x.all()),
      run: () => alive(x.run()),
      first: (c?: string) => alive(x.first(c)),
    });
    const DB: any = {
      prepare: (q: string) => wrap(d.DB.prepare(q)),
      batch: (l: any[]) => (g === gen ? alive(d.DB.batch(l)) : new Promise(() => {})),
    };
    safe = new SafeData(new D1DataPort(DB), box, () => {});
    hub = new Hub(
      {
        data: safe,
        company: DEMO_COMPANY,
        now: () => Date.now(),
        id: () => `id${++n}`,
        send: (to, m) => {
          if (g !== gen) return;
          const c = structuredClone(m);
          w.onSend?.(to, c);
          if (to.startsWith('asesor')) opOut.push({ to, m: c, at: Date.now() });
          else kiosks.get(to.slice(6))?.down(c);
        },
        persist: (s) => {
          if (g === gen) saved = JSON.stringify(s);
        },
        wakeAt: (t) => {
          if (g === gen) {
            wake = t;
            schedule();
          }
        },
        ice: async () => [],
        simulated: false,
        verifyOutcome: async (p, out) => {
          if (d.st.down) throw new Error('D1 caída');
          const s = secrets.get(p.kioskId);
          return !!s && out.signature === sign(s, p, out as any);
        },
      },
      JSON.parse(saved) as HubState,
    );
    w.hub = hub;
    for (const k of Object.values(hub.state.kiosks))
      if (k.connId && kiosks.get(k.id)?.connId() !== k.connId) await hub.disconnect(`totem:${k.id}`, k.connId);
    schedule();
  };
  /** Cloudflare reinicia el objeto: se pierde la memoria y se cierran las conexiones. */
  w.crashHub = async () => {
    for (const k of kiosks.values()) k.dropped();
    await w.bootHub();
    for (const op of ops) await hub.connectOperator(op, `c-${op.id}`);
  };
  const ops: any[] = [];
  w.addOp = async (id: string) => {
    const op = { id, name: id, title: 'Asesor' };
    ops.push(op);
    await hub.connectOperator(op, `c-${id}`);
  };
  w.op = (id: string, m: any) => hub.receive(`asesor:${id}`, `c-${id}`, m).catch((e: any) => w.errors.push(String(e)));
  w.wake = () => wake;
  w.pendingBox = (id: string) => outsql.exec('SELECT key FROM outbox WHERE key = ?', `cobro:${id}`).toArray().length > 0;

  w.kiosk = (id: string) => {
    const pad = new Pinpad();
    const file = join(dir, `${id}.json`);
    const secret = `s-${id}`.padEnd(64, 'x');
    secrets.set(id, secret);
    const k: any = {
      id,
      pad,
      file,
      secret,
      page: 0,
      net: true,
      k: null,
      got: [],
      sent: [],
      conn: null as string | null,
      bridge: null,
      adapter: null,
      l: null,
    };
    let conns = 0;
    k.connId = () => (k.net && k.linkUp ? k.conn : null);
    k.linkUp = false;
    k.down = (m: any) => {
      const c = k.conn;
      const p = k.page;
      if (!k.net) {
        k.got.push({ lost: true, m });
        return;
      }
      later(lat, () => {
        if (!k.net || k.conn !== c || k.page !== p || !k.linkUp) {
          k.got.push({ lost: true, m });
          return;
        }
        k.got.push({ m, at: Date.now() });
        k.l.emit(m);
      });
    };
    k.startBridge = async () => {
      if (k.bridge) return;
      k.adapter = new Adapter(pad);
      k.bridge = new Bridge({ token: 't', secret: k.secret, ledger: new Ledger(file), terminal: k.adapter, maxCents: 2_000_000 });
      await k.bridge.start();
    };
    k.killBridge = () => {
      if (!k.bridge) return;
      const b = k.bridge;
      k.adapter.dead = true;
      b.closed = true;
      clearTimeout(b.recovering);
      const c = b.client;
      b.client = null;
      k.bridge = null;
      c?.close(1006);
    };
    k.ledger = () => [...new Ledger(file).entries.values()];
    const num = kiosks.size + 1;
    const makeWS = (page: number) =>
      class {
        readyState = 0;
        onopen: any;
        onmessage: any;
        onclose: any;
        peer: any;
        constructor() {
          later(1, () => {
            if (k.page !== page) return;
            if (!k.bridge) {
              this.readyState = 3;
              this.onclose?.({ code: 1006 });
              return;
            }
            const self = this;
            this.peer = {
              send: (t: string) => later(0, () => k.page === page && self.readyState === 1 && self.onmessage?.({ data: t })),
              close: (code: number) => {
                if (self.readyState === 3) return;
                self.readyState = 3;
                self.peer.onClose?.();
                if (k.page === page) self.onclose?.({ code });
              },
              onText: () => {},
              onClose: () => {},
            };
            k.bridge.attach(this.peer);
            this.readyState = 1;
            this.onopen?.();
            k.localWs = this;
          });
        }
        send(t: string) {
          if (this.readyState === 1 && k.page === page) {
            const b = k.bridge;
            later(0, () => {
              if (k.bridge === b && this.readyState === 1) this.peer.onText(t);
            });
          }
        }
        close() {
          this.peer?.close(1000);
        }
      };
    /** Abre (o recarga) la página. */
    k.boot = () => {
      const page = ++k.page;
      k.localWs?.peer?.onClose?.();
      if (k.localWs) k.localWs.readyState = 3;
      if (k.linkUp) k.dropped(false);
      const subs = new Set<any>();
      const l: any = {
        status: signal('conectando'),
        now: () => Date.now(),
        on(f: any) {
          subs.add(f);
          return () => subs.delete(f);
        },
        emit(m: any) {
          saveBridgeConfig({ port: num * 1000 + page, token: 't' } as any);
          for (const f of [...subs]) f(m);
        },
        close() {},
        send(m: any) {
          if (k.page !== page) return;
          const up = k.linkUp && l.status.value === 'conectado';
          k.sent.push({ m, at: Date.now(), lost: !(up && k.net) });
          if (!up || !k.net) return;
          const c = k.conn;
          const g = gen;
          later(lat, () => {
            if (!k.net || g !== gen) return;
            if (w.limits) {
              // hub-do.ts: spend()
              const now = Date.now();
              const b = k.budget?.c === c ? k.budget : { c, frames: 150, at: now };
              b.frames = Math.min(150, b.frames + ((now - b.at) / 1000) * 15) - 1;
              b.at = now;
              k.budget = b;
              if (b.frames < 0) {
                if (k.conn === c) {
                  k.floods = (k.floods ?? 0) + 1;
                  void w.hub.disconnect(`totem:${id}`, c);
                  k.dropped();
                }
                return;
              }
            }
            void w.hub.receive(`totem:${id}`, c, m).catch((e: any) => {
              w.errors.push(String(e));
              k.down({ t: 'error', code: 'fallo_interno', message: 'x' });
            });
          });
        },
      };
      k.l = l;
      sockets.set(num * 1000 + page, makeWS(page));
      k.k = new Kiosk({ link: l, token: null, muted: true });
      k.retryLink(50);
    };
    let timer: any = 0;
    k.retryLink = (ms: number) => {
      clearTimeout(timer);
      const page = k.page;
      timer = later(ms, async () => {
        if (k.page !== page || k.linkUp) return;
        if (!k.net || !k.on) return k.retryLink(3000);
        await k.connect();
      });
    };
    k.on = true;
    k.connect = async () => {
      const page = k.page;
      k.conn = `c${id}-${++conns}`;
      k.linkUp = true;
      const c = k.conn;
      await Promise.race([w.hub.connectKiosk({ id, name: id, place: 'x' }, c), new Promise((r) => setTimeout(r, 3000))]);
      if (k.page !== page || k.conn !== c) return;
      k.l.status.value = 'conectado';
      k.upAt = Date.now();
    };
    /** La página nota que ya no hay conexión. */
    k.dropped = (retry = true) => {
      if (!k.linkUp) return;
      k.linkUp = false;
      k.conn = null;
      if (k.l.status.value === 'conectado') k.l.status.value = 'sin_conexion';
      if (retry) k.retryLink(600 + 1);
    };
    /** Se cae el internet. `hubMs`/`pageMs`: cuánto tarda cada lado en notarlo. */
    k.cut = (hubMs = 0, pageMs = 0) => {
      if (!k.net) return;
      k.net = false;
      const c = k.conn;
      if (c) {
        const f = () => void w.hub.disconnect(`totem:${id}`, c);
        hubMs ? later(hubMs, f) : f();
        const g = () => {
          if (k.conn === c) k.dropped();
        };
        pageMs ? later(pageMs, g) : g();
      }
    };
    k.back = () => {
      if (k.net) return;
      k.net = true;
    };
    /** Se va la luz en el tótem y vuelve: la terminal tiene batería. */
    k.powerOff = () => {
      k.killBridge();
      k.on = false;
      const c = k.conn;
      k.page++;
      k.linkUp = false;
      k.conn = null;
      k.k = null;
      if (c) later(50_000, () => void w.hub.disconnect(`totem:${id}`, c));
    };
    k.powerOn = async (bridgeMs = 0) => {
      k.on = true;
      k.boot();
      later(bridgeMs, () => void k.startBridge());
    };
    k.reload = () => {
      k.boot();
    };
    k.payCode = async (code: string) => {
      k.k.start();
      await go(100);
      k.k.choose('pagar');
      await go(100);
      k.k.choose('codigo', code);
      await go(100);
      k.k.choose('si');
      await go(200);
    };
    k.says = () => k.got.filter((x: any) => !x.lost && x.m.t === 'avatar').map((x: any) => x.m.say.text);
    kiosks.set(id, k);
    return k;
  };
  w.pays = () =>
    Object.values(w.hub.state.payments as Record<string, Payment>).map(
      (p) =>
        `${p.id} ${p.kioskId} ${p.state}${p.uncertain ? ' INCIERTO' : ''}${p.needsReview ? ' revisar' : p.needsReview === false ? ' seguro' : ''}`,
    );
  w.rows = () =>
    d
      .all('SELECT id, kiosk_id, state, needs_review, reviewed_at, settled_at, decline_reason FROM payments ORDER BY created_at')
      .map((r: any) => `${r.id} ${r.kiosk_id} ${r.state}${r.needs_review ? ' revisar' : ''}${r.reviewed_at ? ' revisado' : ''}`);
  w.invoice = (id: string) => d.all('SELECT status FROM invoices WHERE id = ?', id)[0]?.status;
  /** Lo mismo que admin.ts resolvePending. */
  w.review = async (id: string, charged: boolean) => {
    const r = d.db
      .prepare('UPDATE payments SET needs_review = 0, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND needs_review = 1')
      .run(Date.now(), 'ana', id);
    if (Number(r.changes) !== 1) return false;
    await w.hub.reviewed(id, charged, 'ana');
    return true;
  };
  return w;
}
export async function ready(w: any, id: string) {
  const k = w.kiosk(id);
  await k.startBridge();
  k.boot();
  await go(1000);
  return k;
}
