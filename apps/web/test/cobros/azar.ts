import { createHash } from 'node:crypto';
import { LIMITS, unconfirmed } from '@ventanilla/core';
import { vi } from 'vitest';
import { go, NOON, ready, rng, world } from './mundo.ts';
export interface Cfg {
  pageMs: number;
  steps: number;
  power: boolean;
  secret: boolean;
  d1: boolean;
  crash: boolean;
  review: boolean;
  bridge: boolean;
  reload: boolean;
  cut: boolean;
  /** A ratos la terminal no hace caso cuando se le pide apagarse. */
  deaf: boolean;
  trace?: boolean;
}
export const CFG: Cfg = {
  pageMs: 45_000,
  steps: 45,
  power: true,
  secret: true,
  d1: true,
  crash: true,
  review: true,
  bridge: true,
  reload: true,
  cut: true,
  deaf: true,
};
const NOTHING = /no se le cobró nada/i;
const DOUBT = /todavía no confirma (ese cobro|el cobro anterior)/i;
/** Devuelve las violaciones encontradas y la bitácora. */
export async function run(seed: number, over: Partial<Cfg> = {}): Promise<{ bad: string[]; log: string[]; w: any }> {
  const c = { ...CFG, ...over };
  vi.useFakeTimers({ now: NOON });
  const r = rng(seed);
  const luck = rng(seed + 1_000_003); // Aparte, para que lo demás de cada semilla siga igual.
  const pick = <X>(l: X[]): X => l[Math.floor(r() * l.length)]!;
  const bad: string[] = [];
  const log: string[] = [];
  const t = () => ((Date.now() - NOON) / 1000).toFixed(1).padStart(7);
  const L = (s: string) => {
    log.push(`${t()} ${s}`);
  };
  const V = (s: string) => {
    bad.push(s);
    L(`!!!! ${s}`);
  };
  const w = world({ seed: -seed });
  await w.bootHub();
  await w.addOp('a1');
  await w.addOp('a2');
  const ks = [await ready(w, 'k1'), await ready(w, 'k2')];
  for (const k of ks) k.k.awake.value = true;
  await go(4000);
  const inv = new Map<string, string[]>(); // cobro -> facturas (de D1)
  const invoicesOf = (id: string): string[] => {
    if (!inv.has(id))
      inv.set(
        id,
        w.d.all('SELECT invoice_id i FROM payment_invoices WHERE payment_id = ?', id).map((x: any) => x.i),
      );
    return inv.get(id)!;
  };
  const bankOf = (id: string) => ks.map((k) => k.pad.bank.get(id)).find(Boolean);
  const reviewedNo = new Set<string>();
  // (2) al encender un lector
  for (const k of ks)
    k.pad.onLight = (id: string) => {
      L(`${k.id} terminal encendida ${id} ${invoicesOf(id)}`);
      if (k.pad.sales.filter((s: any) => s.id === id).length > 1) V(`I2 ${id} se encendió dos veces`);
      for (const o of ks) {
        for (const [other, res] of o.pad.bank)
          if (other !== id && res.state === 'aprobado' && invoicesOf(other).some((i) => invoicesOf(id).includes(i)))
            V(`I2 se enciende ${id} en ${k.id} y ${other} ya había cobrado`);
        if (o.pad.lit && o.pad.lit.id !== id && invoicesOf(o.pad.lit.id).some((i) => invoicesOf(id).includes(i)))
          V(`I2 se enciende ${id} en ${k.id} con ${o.pad.lit.id} ${o.pad.lit.card ? 'con tarjeta puesta' : 'todavía encendido'} en ${o.id}`);
      }
    };
  // (4) lo que se dice
  const said: { id: string; at: number }[] = [];
  const last = new Map<string, any>();
  /** Cuándo se le mandó a cada tótem que limpie la pantalla. */
  const cleared = new Map<string, number>();
  w.onSend = (to: string, m: any) => {
    if (m.t === 'sesion_fin') cleared.set(to, Date.now());
    if (m.t === 'cobro') {
      last.set(to, m.payment);
      if (to.startsWith('asesor') || true) L(`→${to} cobro ${m.payment.id} ${m.payment.state}${m.payment.uncertain ? ' incierto' : ''}`);
    }
    const p = m.t === 'cobro' ? m.payment : null;
    // Mientras el lector no confirma, la consola dice que lo está apagando, no que no se cobró.
    const waiting = to.startsWith('asesor:') && p && unconfirmed(p);
    if (p && !p.uncertain && !waiting && ['cancelado', 'vencido', 'rechazado'].includes(p.state)) {
      // A un tótem apagado o sin red no se le dice nada a nadie; al volver le llega que el cobro está en duda.
      const k = ks.find((x) => to === `totem:${x.id}`);
      if (bankOf(p.id)?.state === 'aprobado' && (!k || (k.net && k.linkUp))) V(`I4 a ${to} se le dice que ${p.id} no se cobró y el banco ya aprobó`);
      said.push({ id: p.id, at: Date.now() });
    }
    if (m.t === 'avatar' && NOTHING.test(m.say.text)) L(`→${to} "${m.say.text.slice(0, 60)}"`);
    if (m.t === 'avatar' && DOUBT.test(m.say.text)) {
      const pays: any[] = Object.values(w.hub.state.payments);
      const s: any = Object.values(w.hub.state.sessions).find((x: any) => `totem:${x.kioskId}` === to);
      const own = pays.filter((x) => x.sessionId === s?.id);
      if (own.length && !pays.some((x) => x.uncertain)) V(`I8 a ${to} Lucía le dice que el banco no confirma ${own.at(-1).id} y ya se sabe: ${own.at(-1).state}`);
    }
    if (m.t === 'error' && m.code !== 'cobro_en_curso') L(`→${to} error ${m.code}`);
    // (5)
    if (p && to.startsWith('totem:')) {
      const s: any = Object.values(w.hub.state.sessions).find((x: any) => `totem:${x.kioskId}` === to);
      const own: any = w.hub.state.payments[p.id];
      if (!s || (own && own.sessionId !== s.id)) V(`I5 ${p.id} de otra atención sale en ${to}`);
    }
  };
  let secretBad = new Set<any>();
  let down = false;
  const op = async (a: string, m: any) => {
    void w.op(a, m);
    await go(30);
  };
  const fixSecret = async (k: any) => {
    secretBad.delete(k);
    k.secret = w.secrets.get(k.id);
    if (k.bridge) {
      k.killBridge();
      await k.startBridge();
    }
  };
  const spin = () => {
    const l = w.ticks.slice(-40);
    if (l.length === 40 && l[39] - l[0] < 6000) V('I6 la alarma no para');
  };
  let crashedMid = false;
  const lamp = new Map<string, number>();
  const check = (final = false) => {
    spin();
    for (const k of ks) {
      if (!k.k || !k.linkUp || !k.net) {
        lamp.delete(k.id);
        continue;
      }
      const s: any = Object.values(w.hub.state.sessions).find((x: any) => x.kioskId === k.id);
      const sess = (id: string) => (w.d.all('SELECT session_id s FROM payments WHERE id = ?', id)[0] as any)?.s;
      const shown = k.k.payment.value;
      const quiet = Date.now() - (k.upAt ?? 0) > 1500;
      // La página todavía no nota el corte, o la orden de limpiar va en camino.
      const behind = w.hub.state.kiosks[k.id]?.connId !== k.conn || Date.now() - (cleared.get(`totem:${k.id}`) ?? 0) < 100;
      if (quiet && !behind && shown && sess(shown.id) !== s?.id) V(`I5 en la pantalla de ${k.id} se ve ${shown.id} (${shown.state}) de otra atención`);
      if (quiet && k.bridge && !k.pad.deaf && k.pad.lit && !k.pad.lit.card && sess(k.pad.lit.id) !== s?.id) {
        if (Date.now() - (lamp.get(k.id) ?? Infinity) > 8000) V(`I5 ${k.id} en línea con el lector encendido por ${k.pad.lit.id}, de otra atención`);
        else if (!lamp.has(k.id)) lamp.set(k.id, Date.now());
      } else lamp.delete(k.id);
    }
    const pays: any[] = Object.values(w.hub.state.payments);
    const live = pays.filter((p) => p.state === 'esperando_tarjeta' || p.state === 'procesando');
    if (live.length && w.wake() === null) V('I6 cobro vivo sin alarma');
    for (const p of pays) if (unconfirmed(p) && Date.now() > p.decidedAt + LIMITS.recentMs + 5000) V(`I9 ${p.id} lleva ${Date.now() - p.decidedAt} ms sin que su lector confirme y no está en Pendientes`);
    for (const p of live) if (Date.now() > p.expiresAt + 5000 && !down) V(`I6 ${p.id} vivo ${Date.now() - p.expiresAt} ms después de vencer`);
    if (!down) {
      const rows = new Map<string, any>(w.d.all('SELECT * FROM payments').map((x: any) => [x.id, x]));
      const boxed = 0;
      for (const p of pays) {
        const x = rows.get(p.id);
        if (!x) {
          V(`I7 ${p.id} no está en D1`);
          continue;
        }
        if (w.pendingBox?.(p.id)) continue;
        if (x.state !== p.state && (final || !crashedMid)) V(`I7 ${p.id} hub=${p.state} D1=${x.state}`);
        if (p.uncertain && !x.needs_review && (final || !crashedMid)) V(`I7 ${p.id} bloqueado en el hub y sin pendiente en D1`);
        // Reinicio justo al anotar la tarjeta: la base la vio y el hub no. Que alguien revise de más no hace daño.
        const extra = crashedMid && !p.needsReview;
        if (!!p.needsReview !== !!x.needs_review && !x.reviewed_at && !extra && (final || x.state === p.state))
          V(`I7 ${p.id} hub revisar=${p.needsReview} D1=${x.needs_review}`);
      }
    }
  };
  for (let i = 0; i < c.steps && !bad.length; i++) {
    const k = pick(ks);
    const o = pick(ks);
    const a = pick(['a1', 'a2']);
    const code = pick(['1002', '2045', '4127', '1002']);
    const n = Math.floor(r() * 34);
    if (c.deaf && luck() < (k.pad.deaf ? 0.3 : 0.08)) {
      L(`${k.id} la terminal ${k.pad.deaf ? 'vuelve a hacer caso' : 'NO HACE CASO'}`);
      if (k.pad.deaf) k.pad.hears();
      else k.pad.deaf = true;
    }
    switch (n) {
      case 0:
      case 1:
      case 2:
        if (k.k) {
          L(`${k.id} cliente paga ${code} con Lucía`);
          k.k.start();
          await go(60);
          k.k.choose('pagar');
          await go(60);
          k.k.choose('codigo', code);
          await go(60);
          k.k.choose('si');
          await go(100);
        }
        break;
      case 3:
        if (k.k) {
          L(`${k.id} pide persona`);
          k.k.start();
          await go(60);
          k.k.choose('persona');
          await go(60);
        }
        break;
      case 4:
      case 5: {
        await op(a, { t: 'disponible', on: true });
        const s: any = Object.values(w.hub.state.sessions).find((x: any) => x.mode === 'espera');
        if (s) {
          L(`${a} atiende ${s.kioskId}`);
          await op(a, { t: 'atender', sessionId: s.id });
        }
        break;
      }
      case 6:
      case 7:
      case 8: {
        await op(a, { t: 'abrir_cuenta', code });
        const due = w.d.all("SELECT id FROM invoices WHERE customer_code = ? AND status = 'pendiente'", code).map((x: any) => x.id);
        if (due.length) {
          L(`${a} cobra ${code}`);
          await op(a, { t: 'cobrar', code, invoiceIds: r() < 0.6 ? due : [pick(due)] });
        }
        break;
      }
      case 9:
      case 10:
      case 11:
      case 12: {
        const x = o.pad.lit ? o : k;
        if (x.pad.lit && !x.pad.lit.card) {
          L(`${x.id} TARJETA en ${x.pad.lit.id}`);
          x.pad.card();
        }
        break;
      }
      case 13:
      case 14:
      case 15: {
        const x = o.pad.lit?.card ? o : k;
        if (x.pad.lit?.card) {
          const ok = r() < 0.75;
          L(`${x.id} BANCO ${ok ? 'aprueba' : 'rechaza'} ${x.pad.lit.id}`);
          x.pad.answer(ok);
        }
        break;
      }
      case 16:
        if (k.pad.lit?.card) {
          L(`${k.id} cancela en el PIN`);
          k.pad.pinCancel();
        }
        break;
      case 17:
        if (k.k) {
          L(`${k.id} cliente cancela en pantalla`);
          k.k.cancelPayment();
          await go(60);
        }
        break;
      case 18: {
        const p: any = Object.values(w.hub.state.payments).find((x: any) => x.state === 'esperando_tarjeta');
        if (p) {
          L(`${a} cancela ${p.id}`);
          await op(a, { t: 'cancelar_cobro', paymentId: p.id });
        }
        break;
      }
      case 19:
        L(`${a} cuelga`);
        await op(a, { t: 'colgar' });
        break;
      case 20:
        if (k.k) {
          L(`${k.id} se va`);
          k.l.send({ t: 'presencia', present: false });
        }
        break;
      case 21:
        if (c.cut && k.net) {
          const h = pick([0, 20_000, 50_000]);
          const p = pick([0, 30_000, c.pageMs]);
          L(`${k.id} SIN INTERNET (hub ${h}, página ${p})`);
          k.cut(h, p);
        }
        break;
      case 22:
      case 23:
        if (!k.net) {
          L(`${k.id} vuelve internet`);
          k.back();
        }
        break;
      case 24:
        if (c.bridge) {
          if (k.bridge) {
            L(`${k.id} MUERE EL PUENTE`);
            k.killBridge();
          } else if (k.on) {
            L(`${k.id} arranca el puente`);
            await k.startBridge();
          }
        }
        break;
      case 25:
        if (k.on && !k.bridge) {
          L(`${k.id} arranca el puente`);
          await k.startBridge();
        }
        break;
      case 26:
        if (c.reload && k.on) {
          L(`${k.id} RECARGA`);
          k.reload();
          k.k.awake.value = true;
        }
        break;
      case 27:
        if (c.power) {
          if (k.on) {
            L(`${k.id} SIN LUZ`);
            k.powerOff();
          } else {
            const b = pick([0, 15_000]);
            L(`${k.id} vuelve la luz, puente en ${b}`);
            await k.powerOn(b);
            k.k.awake.value = true;
          }
        }
        break;
      case 28:
        if (c.crash) {
          L('CLOUDFLARE REINICIA EL HUB');
          void w.crashHub();
          await go(30);
        }
        break;
      case 29:
        if (c.d1) {
          down = !down;
          w.d.st.down = down;
          L(down ? 'D1 CAÍDA' : 'D1 vuelve');
        }
        break;
      case 30:
        if (c.review && !down) {
          const x = w.d.all('SELECT id, state FROM payments WHERE needs_review = 1')[0] as any;
          if (x && !ks.some((q) => q.pad.lit?.id === x.id)) {
            const yes = bankOf(x.id)?.state === 'aprobado';
            L(`REVISIÓN HUMANA ${x.id}: ${yes ? 'sí' : 'no'} se cobró`);
            void w.review(x.id, yes);
            await go(30);
          }
          break;
        }
        break;
      case 32:
      case 33:
        if (c.crash && !w.d.st.hook) {
          const what = pick(["state = 'aprobado'", "state = 'aprobado'", 'UPDATE payments SET\n', 'INSERT INTO payments', 'UPDATE customers']);
          L(`(el hub se caerá justo después de escribir: ${what.trim()})`);
          w.d.st.hook = (sql: string) => {
            if (!sql.includes(what.trim())) return;
            w.d.st.hook = null;
            L(`CLOUDFLARE REINICIA EL HUB justo después de escribir ${what.trim()}`);
            crashedMid = true;
            void w.crashHub();
          };
        }
        break;
      case 31:
        if (c.secret) {
          if (secretBad.has(k)) {
            L(`${k.id} secreto puesto en el puente`);
            await fixSecret(k);
          } else if (r() < 0.3) {
            L(`${k.id} SECRETO CAMBIADO en el servidor`);
            secretBad.add(k);
            w.secrets.set(k.id, `nuevo${i}`.padEnd(64, 'x'));
          }
        }
        break;
    }
    await go(pick([50, 500, 3000, 3000, 10_000, 25_000, 70_000]));
    check();
  }
  w.d.st.hook = null;
  // Todo vuelve a la normalidad.
  L('--- calma ---');
  down = false;
  w.d.st.down = false;
  for (const k of ks) {
    k.pad.hears();
    if (secretBad.has(k)) await fixSecret(k);
    if (!k.on) {
      await k.powerOn(0);
    }
    k.back();
    if (!k.bridge) await k.startBridge();
  }
  await go(100_000);
  for (const k of ks) {
    if (k.pad.lit?.card) {
      const ok = r() < 0.75;
      L(`${k.id} BANCO ${ok ? 'aprueba' : 'rechaza'} ${k.pad.lit.id}`);
      k.pad.answer(ok);
    }
  }
  await go(400_000);
  for (const k of ks) {
    if (k.pad.lit) V(`la terminal de ${k.id} sigue encendida con ${k.pad.lit.id}`);
  }
  await go(600_000);
  check(true);
  for (const k of ks)
    for (const [id, res] of k.pad.bank)
      if (res.state === 'aprobado') {
        const x = w.d.all('SELECT * FROM payments WHERE id = ?', id)[0] as any;
        if (x.state !== 'aprobado')
          V(
            `I1 ${id}: el banco aprobó y D1 dice ${x.state} revisar=${x.needs_review}; cuaderno ${JSON.stringify(
              k
                .ledger()
                .filter((e: any) => e.id === id)
                .map((e: any) => [e.phase, e.delivered]),
            )}`,
          );
        else for (const i of invoicesOf(id)) if (w.invoice(i) !== 'pagada') V(`I1 ${id} aprobado y la factura ${i} sigue ${w.invoice(i)}`);
        if (said.some((s) => s.id === id)) L(`(I4b) se dijo que ${id} no se cobró y al final sí`);
      }
  for (const k of ks)
    for (const x of k.got)
      if (!x.lost && x.m.t === 'cobro' && x.m.payment.receiptKey) {
        const h = (w.d.all('SELECT receipt_key_hash h FROM payments WHERE id = ?', x.m.payment.id)[0] as any).h;
        if (h !== createHash('sha256').update(x.m.payment.receiptKey).digest('hex')) {
          V(`I5 el recibo de ${x.m.payment.id} que se mostró en ${k.id} no abre (la llave no es la guardada)`);
          break;
        }
      }
  for (const p of Object.values(w.hub.state.payments) as any[])
    if (p.uncertain && !bankOf(p.id))
      V(
        `I3 ${p.id} sigue bloqueado y es seguro que no se cobró${ks.some((k) => k.pad.sales.some((s: any) => s.id === p.id)) ? '' : ' (nunca se encendió)'}`,
      );
  vi.useRealTimers();
  w.close(); // Mil semillas en una sola prueba no dejan mil carpetas esperando.
  return { bad, log, w };
}
