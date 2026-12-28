import { DurableObject } from 'cloudflare:workers';
import { emptyState, Hub, LIMITS, type HubState, type KioskInfo, type OperatorInfo, type Payment, type PaymentOutcome, type PeerId } from '@ventanilla/core';
import { companyOf, isSimulated, LIFE, SIZE } from './config.ts';
import { open, hmac, randomToken, sameSecret, sha256 } from './crypto.ts';
import { D1DataPort } from './data-d1.ts';
import { iceServers } from './ice.ts';
import { interpret } from './interpret.ts';
import { Outbox, SafeData } from './outbox.ts';

/**
 * El hub del núcleo dentro de un Durable Object. Entre mensaje y mensaje Cloudflare
 * puede dormirlo y borrar su memoria sin cerrar los WebSockets, así que el estado vive
 * en su almacén y cada conexión lleva pegado quién es.
 */

export type Who =
  | { role: 'totem'; info: KioskInfo }
  /**
   * `sid` es el hash de la sesión: al salir, se cierra justo esta conexión.
   * `take`: ya se le preguntó y quiere seguir aquí la llamada que atiende en otro equipo.
   */
  | { role: 'asesor'; info: OperatorInfo; sid: string; expiresAt: number; take?: boolean };

interface Attachment { peer: PeerId; connId: string; openedAt: number; sid?: string; expiresAt?: number }

/** Con `silent` y `recheck` el cliente hace lo mismo que en cualquier corte: pide otro boleto y vuelve. */
export const CLOSE = { silent: 4000, replaced: 4001, recheck: 4002, revoked: 4003 } as const;
export const HUB_NAME = 'organizacion';

/** Freno por persona o tótem, no por conexión: reconectarse no lo reinicia. Vive en memoria a propósito: quien inunda no deja dormir al objeto. */
interface Budget { frames: number; speech: number; at: number }
const FRAMES = { burst: 150, perSecond: 15 };
const SPEECH = { burst: 6, perSecond: 0.4 };

/**
 * Cuando se va la luz nadie avisa: el WebSocket queda abierto de este lado. Las pantallas
 * mandan "ping" cada 15 s, así que varios seguidos sin llegar significan que ya no están.
 * El asesor tiene más margen porque el navegador atrasa los relojes de una pestaña oculta.
 * En llamada no los atrasa, y del otro lado hay alguien viendo una imagen congelada: ahí se
 * espera menos y se revisa más seguido.
 */
const SILENCE = { totem: 50_000, asesor: 130_000, call: 35_000 } as const;
const SWEEP_EVERY = { idle: 30_000, call: 10_000, watched: 5 * 60_000 } as const;

export class HubDO extends DurableObject<Env> {
  private readonly hub: Hub;
  private readonly data: SafeData;
  private readonly outbox: Outbox;
  /** Lo último que se escribió por fila, para no volver a escribir lo que no cambió. */
  private readonly saved = new Map<string, string>();
  private readonly budgets = new Map<string, Budget>();
  private readonly heard = new Map<string, number>();
  private sweptAt = 0;
  private sweepAt: number | null = null;
  private hubWake: number | null = null;
  private alarmAt: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const { sql } = ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS tickets (hash TEXT PRIMARY KEY, peer TEXT NOT NULL, who TEXT NOT NULL, expires_at INTEGER NOT NULL)');
    // Lo contesta Cloudflare sin despertar al objeto.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));

    this.outbox = new Outbox(sql, () => this.schedule());
    this.data = new SafeData(new D1DataPort(env.DB), this.outbox, (p) => ctx.waitUntil(p));
    this.hub = new Hub(
      {
        data: this.data,
        company: companyOf(env).company,
        now: () => Date.now(),
        id: () => crypto.randomUUID(),
        send: (to, msg) => this.deliver(to, JSON.stringify(msg)),
        persist: (s) => this.persist(s),
        wakeAt: (at) => {
          this.hubWake = at;
          this.schedule();
        },
        ice: () => iceServers(env),
        simulated: isSimulated(env),
        verifyOutcome: (p, o) => this.verifyOutcome(p, o),
        interpret: (text, step, transcript) => interpret(env, text, step, transcript),
      },
      this.restore(),
    );

    void ctx.blockConcurrencyWhile(async () => {
      this.alarmAt = await ctx.storage.getAlarm();
      // Una caída de Cloudflare puede llevarse conexiones sin avisar: lo que el estado cree
      // abierto y ya no existe se desconecta aquí, con su mismo margen para volver.
      const alive = new Set(ctx.getWebSockets().map((ws) => attachmentOf(ws)?.connId));
      for (const k of Object.values(this.hub.state.kiosks)) if (k.connId && !alive.has(k.connId)) await this.hub.disconnect(`totem:${k.id}`, k.connId);
      for (const o of Object.values(this.hub.state.operators)) if (o.connId && !alive.has(o.connId)) await this.hub.disconnect(`asesor:${o.id}`, o.connId);
    });
  }

  /* ───────── estado ───────── */

  private restore(): HubState {
    const state = emptyState();
    for (const { key, value } of this.ctx.storage.sql.exec<{ key: string; value: string }>('SELECT key, value FROM state')) {
      this.saved.set(key, value);
      const v: unknown = JSON.parse(value);
      if (key === 'kiosks') state.kiosks = v as HubState['kiosks'];
      else if (key === 'operators') state.operators = v as HubState['operators'];
      else if (key === 'payments') state.payments = v as HubState['payments'];
      else if (key === 'wake') this.hubWake = v as number | null;
      else if (key.startsWith('session:')) state.sessions[key.slice(8)] = v as HubState['sessions'][string];
    }
    return state;
  }

  /** Una fila por atención: así cada cambio escribe poco y ninguna fila se acerca al límite. */
  private persist(s: HubState): void {
    const next = new Map<string, string>([
      ['kiosks', JSON.stringify(s.kiosks)],
      ['operators', JSON.stringify(s.operators)],
      ['payments', JSON.stringify(s.payments)],
    ]);
    for (const [id, v] of Object.entries(s.sessions)) next.set(`session:${id}`, JSON.stringify(v));
    this.ctx.storage.transactionSync(() => {
      for (const [key, value] of next) this.write(key, value);
      for (const key of [...this.saved.keys()]) {
        if (key === 'wake' || next.has(key)) continue;
        this.ctx.storage.sql.exec('DELETE FROM state WHERE key = ?', key);
        this.saved.delete(key);
      }
    });
  }
  private write(key: string, value: string): void {
    if (this.saved.get(key) === value) return;
    this.ctx.storage.sql.exec('INSERT INTO state (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
    this.saved.set(key, value);
  }

  /* ───────── tiempo ───────── */

  /** Hay una sola alarma por objeto: suena para lo primero que toque. */
  private schedule(): void {
    this.write('wake', JSON.stringify(this.hubWake));
    // Con la oficina vacía el objeto duerme; si hay un asesor mirando la lista de tótems, se revisa de vez en cuando.
    const sessions = Object.values(this.hub.state.sessions);
    const watched = Object.values(this.hub.state.operators).some((o) => o.connId);
    // Recién apagado un lector: si ese tótem ya no estaba, hay que notarlo a tiempo para dudar del cobro.
    const fresh = Object.values(this.hub.state.payments).some((p) => Date.now() - (p.decidedAt ?? 0) < LIMITS.recentMs);
    const next = Date.now() + (sessions.some((s) => s.mode === 'llamada') ? SWEEP_EVERY.call : sessions.length || fresh ? SWEEP_EVERY.idle : SWEEP_EVERY.watched);
    if (sessions.length === 0 && !fresh && !watched) this.sweepAt = null;
    else if (this.sweepAt === null || this.sweepAt <= Date.now() || this.sweepAt > next) this.sweepAt = next;
    const times = [this.hubWake, this.outbox.nextAt(), this.nextExpiry(), this.sweepAt].filter((t): t is number => t !== null);
    const at = times.length ? Math.min(...times) : null;
    if (at === this.alarmAt) return;
    this.alarmAt = at;
    this.ctx.waitUntil(at === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(Math.max(at, Date.now() + 100)));
  }

  /** Cuándo toca comprobar otra vez la sesión de una consola abierta. A nadie se le corta una llamada por eso. */
  private nextExpiry(): number | null {
    const t = this.ctx.getWebSockets().map((ws) => attachmentOf(ws)).flatMap((a) => (a?.expiresAt && this.isCurrent(a) ? [this.inCall(a.peer) ? Math.max(a.expiresAt, Date.now() + 60_000) : a.expiresAt] : []));
    return t.length ? Math.min(...t) : null;
  }

  /** Desconecta a quien dejó de dar señales, con el mismo margen para volver que un corte normal. */
  private async sweep(): Promise<void> {
    const now = Date.now();
    this.sweptAt = now;
    for (const ws of this.ctx.getWebSockets()) {
      const a = attachmentOf(ws);
      if (!a || !this.isCurrent(a)) continue;
      const last = Math.max(a.openedAt, this.heard.get(a.connId) ?? 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      const patience = this.inCall(a.peer) ? SILENCE.call : a.peer.startsWith('totem:') ? SILENCE.totem : SILENCE.asesor;
      if (now - last > patience) await this.expel(ws, a, CLOSE.silent, 'Sin señal');
    }
  }

  override async alarm(): Promise<void> {
    this.alarmAt = null;
    const now = Date.now();
    this.ctx.storage.sql.exec('DELETE FROM tickets WHERE expires_at <= ?', now);
    for (const ws of this.ctx.getWebSockets()) {
      const a = attachmentOf(ws);
      if (a?.expiresAt && a.expiresAt <= now && !this.inCall(a.peer)) await this.expel(ws, a, CLOSE.recheck, 'Hay que comprobar la sesión');
    }
    await this.sweep();
    await this.data.flush();
    await this.hub.tick();
  }

  /* ───────── conexiones ───────── */

  override async fetch(req: Request): Promise<Response> {
    const who = await this.redeem(new URL(req.url).searchParams.get('ticket') ?? '');
    // Una llamada pudo empezar en su otro equipo después de pedir el boleto. Reintenta, y el siguiente ya le dice por qué.
    if (!who || this.busyElsewhere(who)) return Response.json({ error: { code: 'boleto_invalido', message: 'La conexión venció antes de abrirse. Pruebe de nuevo.' } }, { status: 401 });

    const peer: PeerId = `${who.role}:${who.info.id}`;
    const connId = crypto.randomUUID();
    const previous = this.ctx.getWebSockets(peer);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [peer]);
    const a: Attachment = { peer, connId, openedAt: Date.now(), ...(who.role === 'asesor' ? { sid: who.sid, expiresAt: Math.min(who.expiresAt, Date.now() + LIFE.liveCheck) } : {}) };
    server.serializeAttachment(a);
    // La nueva gana siempre: si la vieja quedó colgada, esperarla dejaría el tótem mudo.
    for (const ws of previous) close(ws, CLOSE.replaced, 'Se abrió en otra pantalla');
    try {
      await (who.role === 'totem' ? this.hub.connectKiosk(who.info, connId) : this.hub.connectOperator(who.info, connId, who.sid));
    } catch (e) {
      console.error('no se pudo conectar', e instanceof Error ? e.message : '');
      close(server, 1011, 'Pruebe de nuevo');
      await this.hub.disconnect(peer, connId);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const a = attachmentOf(ws);
    if (!a) return close(ws, 1008, 'Conexión desconocida');
    if (typeof raw !== 'string') return close(ws, 1003, 'Solo texto');
    if (raw.length > SIZE.frame) return close(ws, 1009, 'Mensaje muy grande');
    this.heard.set(a.connId, Date.now());
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      msg = null; // El hub contesta "mensaje_invalido".
    }
    const pace = this.spend(a.peer, (msg as { t?: unknown } | null)?.t === 'dice');
    if (pace === 'flood') return close(ws, 1008, 'Demasiados mensajes');
    if (pace === 'slow') return send(ws, { t: 'error', code: 'no_permitido', message: 'Un momento, por favor. Hable de nuevo en unos segundos.' });
    try {
      // Antes de prometerle a alguien que hay un asesor libre, se confirma que siga ahí.
      if (Date.now() - this.sweptAt > SWEEP_EVERY.call) await this.sweep();
      await this.hub.receive(a.peer, a.connId, msg);
    } catch (e) {
      console.error('fallo del hub', e instanceof Error ? `${e.name}: ${e.message}` : 'desconocido');
      send(ws, { t: 'error', code: 'fallo_interno', message: 'Algo falló de nuestro lado. Pruebe de nuevo.' });
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    // Hay que contestar el cierre siempre, y varios códigos reservados no se pueden repetir.
    close(ws, code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code) ? code : 1000, '');
    await this.lost(ws);
  }
  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.lost(ws);
  }
  private async lost(ws: WebSocket): Promise<void> {
    const a = attachmentOf(ws);
    if (!a) return;
    this.heard.delete(a.connId);
    await this.hub.disconnect(a.peer, a.connId);
  }

  private spend(peer: PeerId, speech: boolean): 'ok' | 'slow' | 'flood' {
    const now = Date.now();
    const b = this.budgets.get(peer) ?? { frames: FRAMES.burst, speech: SPEECH.burst, at: now };
    const s = (now - b.at) / 1000;
    b.at = now;
    b.frames = Math.min(FRAMES.burst, b.frames + s * FRAMES.perSecond) - 1;
    b.speech = Math.min(SPEECH.burst, b.speech + s * SPEECH.perSecond);
    this.budgets.set(peer, b);
    if (b.frames < 0) return 'flood';
    if (!speech) return 'ok';
    if (b.speech < 1) return 'slow';
    b.speech -= 1;
    return 'ok';
  }

  /** Solo a la conexión vigente: una reemplazada puede tardar en terminar de cerrarse. */
  private deliver(to: PeerId, text: string): void {
    for (const ws of this.ctx.getWebSockets(to)) {
      const a = attachmentOf(ws);
      if (a && this.isCurrent(a)) sendRaw(ws, text);
    }
  }
  private isCurrent(a: Attachment): boolean {
    const id = a.peer.slice(a.peer.indexOf(':') + 1);
    const known = a.peer.startsWith('totem:') ? this.hub.state.kiosks[id] : this.hub.state.operators[id];
    return known?.connId === a.connId;
  }
  private inCall(peer: PeerId): boolean {
    return Object.values(this.hub.state.sessions).some((s) => s.mode === 'llamada' && (`asesor:${s.operatorId}` === peer || `totem:${s.kioskId}` === peer));
  }
  private async expel(ws: WebSocket, a: Attachment, code: number, why: string): Promise<void> {
    close(ws, code, why);
    // Sin esperar a que el otro lado conteste el cierre: puede que ya no esté.
    await this.hub.disconnect(a.peer, a.connId);
  }

  /* ───────── lo que pide el Worker ───────── */

  /**
   * Boleto de un solo uso para abrir el WebSocket: así el token nunca viaja en una dirección.
   * `null`: esa persona está en una llamada con otra sesión, y conectarse aquí se la quitaría.
   */
  async issueTicket(who: Who): Promise<string | null> {
    if (this.busyElsewhere(who)) return null;
    const peer: PeerId = `${who.role}:${who.info.id}`;
    const ticket = randomToken();
    const hash = await sha256(ticket);
    this.ctx.storage.sql.exec('DELETE FROM tickets WHERE expires_at <= ?', Date.now());
    this.ctx.storage.sql.exec('INSERT INTO tickets (hash, peer, who, expires_at) VALUES (?, ?, ?, ?)', hash, peer, JSON.stringify(who), Date.now() + LIFE.ticket);
    return ticket;
  }
  private async redeem(ticket: string): Promise<Who | null> {
    if (!/^[\w-]{43}$/.test(ticket)) return null;
    const hash = await sha256(ticket);
    const row = this.ctx.storage.sql.exec<{ who: string }>('SELECT who FROM tickets WHERE hash = ? AND expires_at > ?', hash, Date.now()).toArray()[0];
    const who = row && (JSON.parse(row.who) as Who);
    if (!who || !(await this.stillAllowed(who))) return null;
    // Se borra al final y de una vez: el segundo que lo presente no encuentra nada, y tampoco quien perdió el acceso mientras se preguntaba.
    return this.ctx.storage.sql.exec('DELETE FROM tickets WHERE hash = ? RETURNING hash', hash).toArray().length ? who : null;
  }
  /** El boleto pudo pedirse justo cuando se cerraba la sesión o se daba la baja: se pregunta otra vez antes de abrir. */
  private async stillAllowed(who: Who): Promise<boolean> {
    const { DB } = this.env;
    const found = who.role === 'totem'
      ? who.info.app
        ? DB.prepare('SELECT 1 AS ok FROM app_sessions WHERE id = ?1 AND expires_at > ?2').bind(who.info.id, Date.now())
        : DB.prepare('SELECT 1 AS ok FROM kiosks WHERE id = ?1 AND disabled_at IS NULL').bind(who.info.id)
      : DB.prepare('SELECT 1 AS ok FROM operator_sessions s JOIN operators o ON o.id = s.operator_id WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND o.disabled_at IS NULL').bind(who.sid, Date.now());
    return (await found.first('ok')) === 1;
  }
  private busyElsewhere(who: Who): boolean {
    return who.role === 'asesor' && !who.take && this.hub.attendsElsewhere(who.info.id, who.sid);
  }

  /** Baja definitiva de un tótem o de un asesor. */
  async revoke(peer: PeerId): Promise<void> {
    const id = peer.slice(peer.indexOf(':') + 1);
    await (peer.startsWith('totem:') ? this.hub.forgetKiosk(id) : this.hub.forgetOperator(id));
    await this.release(peer);
  }
  /** Cierra lo que tenga abierto sin olvidarlo: otro equipo toma su lugar, o una persona salió de todos menos de `exceptSid`. */
  async release(peer: PeerId, exceptSid = ''): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM tickets WHERE peer = ? AND json_extract(who, '$.sid') IS NOT ?", peer, exceptSid);
    for (const ws of this.ctx.getWebSockets(peer)) {
      const a = attachmentOf(ws);
      if (a && a.sid !== exceptSid) await this.expel(ws, a, CLOSE.revoked, 'Acceso retirado');
    }
  }
  async endLogin(sid: string): Promise<void> {
    // Un boleto pedido antes de salir abriría la consola otra vez.
    this.ctx.storage.sql.exec("DELETE FROM tickets WHERE json_extract(who, '$.sid') = ?", sid);
    for (const ws of this.ctx.getWebSockets()) {
      const a = attachmentOf(ws);
      if (a?.sid === sid) await this.expel(ws, a, CLOSE.revoked, 'Sesión cerrada');
    }
  }
  /** Con el lector encendido no se cambia ni se borra el tótem: se perdería la respuesta del banco. */
  async isCharging(kioskId: string): Promise<boolean> {
    return Object.values(this.hub.state.payments).some((p) => p.kioskId === kioskId && (p.state === 'esperando_tarjeta' || p.state === 'procesando'));
  }
  /** Alguien comparó un cobro con el reporte del banco. */
  async reviewed(paymentId: string, charged: boolean, by: string): Promise<void> {
    await this.hub.reviewed(paymentId, charged, by);
  }
  async onlineKiosks(): Promise<string[]> {
    await this.sweep();
    return Object.values(this.hub.state.kiosks).filter((k) => k.connId && !k.app).map((k) => k.id);
  }

  /* ───────── pinpad real ───────── */

  /** El puente local firma cada resultado con el secreto de ese tótem (formato en el README). */
  private async verifyOutcome(p: Payment, o: PaymentOutcome): Promise<boolean> {
    const pepper = this.env.AUTH_PEPPER;
    const sealed = await this.env.DB.prepare('SELECT bridge_secret FROM kiosks WHERE id = ?1 AND disabled_at IS NULL').bind(p.kioskId).first<string>('bridge_secret');
    if (!pepper || !sealed || !o.signature) return false;
    const secret = await open(pepper, p.kioskId, sealed);
    return secret !== null && sameSecret(await signOutcome(secret, p, o), o.signature.toLowerCase());
  }
}

/** HMAC-SHA256 en hexadecimal. La clave son los bytes UTF-8 del secreto tal como se mostró. */
export const signOutcome = (secret: string, p: Pick<Payment, 'id' | 'nonce' | 'amountCents'>, o: PaymentOutcome): Promise<string> =>
  hmac(secret, [p.id, p.nonce, p.amountCents, o.approved ? '1' : '0', o.authCode ?? '', o.last4 ?? ''].join('|'));

const attachmentOf = (ws: WebSocket): Attachment | null => ws.deserializeAttachment() as Attachment | null;

function sendRaw(ws: WebSocket, text: string): void {
  try {
    ws.send(text);
  } catch {
    // Se estaba cerrando; el cierre llega por su lado.
  }
}
const send = (ws: WebSocket, msg: { t: 'error'; code: string; message: string }): void => sendRaw(ws, JSON.stringify(msg));

function close(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // Ya estaba cerrada.
  }
}
