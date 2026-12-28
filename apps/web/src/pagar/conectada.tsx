/**
 * La app de verdad: habla con el servidor. Nadie vincula este teléfono: el cliente escribe su código,
 * comprueba que la línea es suya con el número que le llega, y queda recordado.
 */
import { signal } from '@preact/signals';
import { CODE_LENGTH, type PublicAccount } from '@ventanilla/core';
import { useEffect, useState } from 'preact/hooks';
import { api_, ApiError, BASE } from '../lib/config.ts';
import { linkKioskRemote } from '../lib/link.ts';
import { HubTill } from './caja.ts';
import { appKey, saveAppKey, type AppKey } from './llaves.ts';
import type { Shell } from './main.tsx';
import { Pay } from './pagar.tsx';
import { Account, Digits, Door } from './vista.tsx';

interface Home {
  account: PublicAccount;
  history: { id: string; period: string; amountCents: number; paymentId: string | null }[];
  simulated: boolean;
  pays: boolean;
  demo: boolean;
}
interface Asked { request: string; ends: string; expiresAt: number; test?: string }

const key = signal<AppKey | null>(appKey());
/** Por qué volvió a la entrada. */
const note = signal('');
const enter = (k: AppKey | null, why = '') => {
  saveAppKey(k);
  note.value = why;
  key.value = k;
};
const OFFLINE = 'No hay conexión. Revise su internet y pruebe de nuevo.';
const saying = (e: unknown): string => (e instanceof ApiError ? e.message : OFFLINE);
const receiptOf = (id: string): string => `${BASE}recibo/?id=${encodeURIComponent(id)}`;

export function Live(shell: Shell) {
  return key.value ? <Inside key={key.value.token} me={key.value} shell={shell} /> : <Enter shell={shell} />;
}

/* ─────────────── la primera vez ─────────────── */

function Enter({ shell }: { shell: Shell }) {
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(note.value);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<(Asked & { code: string }) | null>(null);
  // Mientras va a leer su mensaje y vuelve, la página no se recarga.
  shell.busy(!!asked);
  useEffect(() => void api_<{ simulated: boolean }>('/api/estado').then((s) => (shell.simulated.value = s.simulated)).catch(() => undefined), []);

  const run = (what: () => Promise<void>) => {
    setBusy(true);
    setWrong('');
    void what()
      .catch((e: unknown) => {
        setWrong(saying(e));
        setText('');
        if (e instanceof ApiError && e.code === 'pin_vencido') setAsked(null);
      })
      .finally(() => setBusy(false));
  };
  const ask = (code: string) => run(async () => {
    setAsked({ ...(await api_<Asked>('/api/app/codigo', { body: { code } })), code });
    setText('');
  });
  const prove = (pin: string) => run(async () => enter(await api_<AppKey>('/api/app/entrar', { body: { request: asked!.request, pin } })));
  const type = (v: string) => {
    if (busy) return;
    setText(v);
    if (v) setWrong('');
    if (asked ? v.length === 6 : v.length === CODE_LENGTH) (asked ? prove : ask)(v);
  };
  return (
    <Door>
      {asked ? <h1>Confirme que <b>es usted</b></h1> : <h1>Entre a su <b>cuenta</b></h1>}
      <label for="codigo">{asked ? <>Le mandamos un código de seis números al teléfono que termina en <b>{asked.ends}</b>.</> : 'Escriba su código de cliente. Son cuatro números y viene arriba en su recibo.'}</label>
      {!busy && asked?.test && (
        <button type="button" class="mensaje" onClick={() => type(asked.test!)}>
          <small>Mensaje de prueba, ahora</small>
          <span>Su código para entrar es <b class="cifra">{asked.test.replace(/(\d{3})/, '$1 ')}</b>. No se lo dé a nadie.</span>
          <em>Toque para escribirlo</em>
        </button>
      )}
      {/* Es la misma casilla en los dos pasos: así el teclado no se cierra. */}
      <Digits length={asked ? 6 : CODE_LENGTH} value={text} wrong={wrong !== ''} onInput={type} />
      <p id="codigo-mal" class="mal" role="alert">{wrong}</p>
      {busy && <p class="esperando" role="status"><span class="puntos"><i /><i /><i /></span>{asked ? 'Comprobando' : 'Buscando su cuenta'}</p>}
      {!busy && asked && (
        <p class="nota">
          <button type="button" class="enlace" onClick={() => ask(asked.code)}>Mandar otro código</button> <button type="button" class="enlace" onClick={() => { setAsked(null); setText(''); setWrong(''); }}>No es mi teléfono</button>
        </p>
      )}
      {!busy && !asked && shell.simulated.value && <button type="button" class="principal" onClick={() => type('1002')}>Probar con el 1002</button>}
    </Door>
  );
}

/* ─────────────── ya adentro ─────────────── */

function Inside({ me, shell }: { me: AppKey; shell: Shell }) {
  const [home, setHome] = useState<Home | null>(null);
  const [problem, setProblem] = useState('');
  const [paying, setPaying] = useState(false);
  const load = async () => {
    try {
      const h = await api_<Home>('/api/app/cuenta', { token: me.token });
      shell.simulated.value = h.simulated;
      setHome(h);
      setProblem('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return enter(null, 'Por seguridad, compruebe otra vez que es usted.');
      setProblem(saying(e));
    }
  };
  shell.busy(paying);
  // Lo que se paga con Lucía, con un asesor o en una oficina también cambia esto.
  useEffect(() => {
    if (!shell.covered) void load();
  }, [shell.covered]);
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);

  if (!home) {
    return (
      <Door>
        <h1>Hola, <b>{me.name.split(' ')[0]}</b></h1>
        {problem
          ? <><p class="mal" role="alert">{problem}</p><button type="button" class="principal" onClick={() => { setProblem(''); void load(); }}>Intentar otra vez</button></>
          : <p class="esperando" role="status"><span class="puntos"><i /><i /><i /></span>Abriendo su cuenta</p>}
      </Door>
    );
  }
  const leave = () => {
    void api_('/api/app/sesion', { method: 'DELETE', token: me.token }).catch(() => undefined);
    enter(null);
  };
  const again = () => void api_('/api/app/reiniciar', { method: 'POST', token: me.token }).then(load, (e: unknown) => setProblem(saying(e)));
  const receipt = (src: string) => shell.open({ title: 'Su recibo', src, totem: false });
  return (
    <>
      <Account
        a={home.account}
        history={home.history.map((h) => ({ ...h, receipt: h.paymentId && receiptOf(h.paymentId) }))}
        leave={{ text: 'Salir', sure: 'Sí, salir', go: leave }}
        {...(problem ? { notice: problem } : {})}
        onPay={home.pays ? () => setPaying(true) : null}
        onHelp={(person) => shell.open({ title: person ? 'Un asesor' : 'Lucía', totem: true, src: `${BASE}totem/?app&marco=0${person ? '&persona' : ''}` })}
        onReceipt={receipt}
        onRestart={home.demo && home.history.some((h) => h.paymentId) ? again : null}
      />
      {paying && (
        <Pay
          account={home.account}
          till={() => new HubTill(linkKioskRemote(me.token), home.account.pendingCents, receiptOf)}
          onPaid={() => void load()}
          onClose={() => { setPaying(false); void load(); }}
          onReceipt={(src) => { setPaying(false); receipt(src); }}
        />
      )}
    </>
  );
}
