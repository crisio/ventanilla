import { env } from 'cloudflare:workers';
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { api, hub, installSupervisor, kioskScreen, loadDemo, newKiosk, type KioskScreen } from './kit.ts';

/** Con pinpad real: la terminal tiene batería y sigue cobrando aunque el tótem se apague. */
env.PAYMENTS_MODE = 'puente';

type Attachment = { openedAt: number };
const shift = (v: unknown, ms: number): unknown =>
  typeof v === 'number' ? (v > 1e12 ? v - ms : v)
  : Array.isArray(v) ? v.map((x) => shift(x, ms))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x, ms)]))
  : v;

/** Todo lo guardado envejece, como si el reloj hubiera avanzado sin que el tótem mandara nada. */
async function pass(ms: number): Promise<void> {
  await runInDurableObject(hub(), (_i, s) => {
    for (const { key, value } of s.storage.sql.exec<{ key: string; value: string }>('SELECT key, value FROM state').toArray()) {
      s.storage.sql.exec('UPDATE state SET value = ? WHERE key = ?', JSON.stringify(shift(JSON.parse(value), ms)), key);
    }
    for (const ws of s.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      ws.serializeAttachment({ ...a, openedAt: a.openedAt - ms });
    }
  });
  await evictDurableObject(hub());
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ask(k: KioskScreen, code: string): Promise<void> {
  k.send({ t: 'toca', id: 'pagar' });
  await k.until('avatar', (m) => m.say.view.kind === 'teclado');
  k.send({ t: 'toca', id: 'codigo', value: code });
  await k.until('avatar', (m) => m.say.view.kind === 'cuenta');
  k.send({ t: 'toca', id: 'si' });
}

it('si el tótem se apaga con el lector encendido y la atención ya terminó, el cobro igual queda en duda', async () => {
  await loadDemo();
  const boss = await installSupervisor();
  const [one, two] = [await newKiosk(boss, 'Uno'), await newKiosk(boss, 'Dos')];
  for (const x of [one, two]) await api(`/api/totems/${x.kiosk.id}/puente`, { method: 'POST', token: boss.token });
  const k = await kioskScreen(one.token);
  k.send({ t: 'presencia', present: true });
  await ask(k, '1002');
  const { payment } = await k.until('cobro');
  k.send({ t: 'presencia', present: false }); // Bajó la cara hacia la terminal.
  await wait(200);

  // A los 100 s se va la luz. Nadie avisa: solo queda lo que el servidor tenga programado.
  await pass(100_000);
  await runInDurableObject(hub(), (_i, s) => {
    for (const ws of s.getWebSockets()) ws.serializeAttachment({ ...(ws.deserializeAttachment() as Attachment), openedAt: Date.now() });
  });
  for (let i = 0; i < 40; i++) {
    const at = await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm());
    if (at === null) break;
    await pass(Math.max(0, at - Date.now()) + 50);
    await runDurableObjectAlarm(hub());
    await wait(50);
  }
  expect(await env.DB.prepare('SELECT state, needs_review FROM payments WHERE id = ?1').bind(payment.id).first()).toEqual({ state: 'vencido', needs_review: 1 });
  // Y el servidor se durmió: no se quedó revisando para siempre.
  expect(await runInDurableObject(hub(), (_i, s) => s.storage.getAlarm())).toBeNull();

  const other = await kioskScreen(two.token);
  await ask(other, '1002');
  await wait(400);
  expect(other.last('cobro')).toBeUndefined();
});
