/**
 * La app del cliente: el código se escribe una vez y desde ahí se abre, se paga y ya estuvo.
 * Si hace falta ayuda, desde aquí mismo se abre el tótem, con Lucía o con un asesor.
 *
 * Con servidor es `conectada.tsx`. Con `?demo`, o sin servidor, todo pasa en este teléfono con
 * clientes inventados. En ninguna de las dos se piden datos de una tarjeta.
 */
import { signal, type Signal } from '@preact/signals';
import { CODE_LENGTH, DEMO_COMPANY, isOpen } from '@ventanilla/core';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '../styles/base.css';
import './pagar.css';
import { BASE, IS_LOCAL } from '../lib/config.ts';
import { keepFresh } from '../lib/fresco.ts';
import { install, installable, InstallSteps } from '../lib/instalar.tsx';
import { useSenses } from '../lib/sentidos.ts';
import { keepOffline } from '../lib/sin-red.ts';
import { Back, Download } from '../ui/icons.tsx';
import { LocalTill } from './caja.ts';
import { Wallet } from './cartera.ts';
import { Live } from './conectada.tsx';
import { Pay } from './pagar.tsx';
import { Account, Digits, Door } from './vista.tsx';

/** Lo que se abre encima: el tótem o un recibo. */
type Over = { title: string; src: string; totem: boolean };
/** Lo que la app le presta a cada pantalla. */
export interface Shell {
  open(o: Over): void;
  /** Hay algo encima. Al cerrarse, la cuenta pudo haber cambiado. */
  covered: boolean;
  /** Se está pagando o entrando: la página no se recarga sola. */
  busy(on: boolean): void;
  simulated: Signal<boolean>;
}

const simulated = signal(true);
let covered = false;
let doing = false;

function App() {
  const [over, setOver] = useState<Over | null>(null);
  covered = !!over;
  const shell: Shell = { open: setOver, covered, busy: (on) => (doing = on), simulated };
  return (
    <>
      <div class="app" inert={covered}>
        {simulated.value && <p class="cinta"><span><b>Demostración:</b> nadie le va a cobrar.</span> <span>El sitio oficial es <b>asi.hn</b></span></p>}
        {IS_LOCAL ? <Demo {...shell} /> : <Live {...shell} />}
        {installable.value && <button type="button" class="instalar" onClick={install}><Download size={20} />Instalar en este teléfono</button>}
      </div>
      {over && <Overlay o={over} onBack={() => setOver(null)} />}
      <InstallSteps />
    </>
  );
}

/* ─────────────── la demostración ─────────────── */

const wallet = IS_LOCAL ? new Wallet(localStorage) : null;

function Demo(shell: Shell) {
  const w = wallet!;
  const [, again] = useState(0);
  const refresh = () => again((n) => n + 1);
  const [paying, setPaying] = useState(false);
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState('');
  shell.busy(paying);
  useEffect(() => {
    if (shell.covered) return;
    w.reload();
    refresh();
  }, [shell.covered]);
  const help = (person: boolean) => {
    const mode = isOpen(DEMO_COMPANY.schedule, Date.now()) ? 'dia' : 'noche';
    shell.open({ title: person ? 'Un asesor' : 'Lucía', totem: true, src: `${BASE}totem/?demo&marco=0&solo=${mode}&cuenta=${w.code ?? ''}${person ? '&persona' : ''}` });
  };
  const type = (v: string) => {
    setText(v);
    if (v.length < CODE_LENGTH) return;
    setText('');
    setWrong(w.enter(v) ? '' : v);
    refresh(); // De un toque en «Probar con el 1002» nada más cambia aquí, y la cuenta no saldría.
  };
  const a = w.account;
  if (!a) {
    return (
      <Door>
        <h1>Pague su <b>internet</b></h1>
        <label for="codigo">Escriba su código de cliente. Son cuatro números y viene arriba en su recibo.</label>
        <Digits length={CODE_LENGTH} value={text} wrong={wrong !== ''} onInput={type} />
        <p id="codigo-mal" class="mal" role="alert">{wrong && `No encontramos el ${wrong}. Revíselo en su recibo.`}</p>
        <button type="button" class="principal" onClick={() => type('1002')}>Probar con el 1002</button>
        <button type="button" class="segundo" onClick={() => help(false)}>No me lo sé, hablar con Lucía</button>
      </Door>
    );
  }
  const history = w.history.map((h) => ({ ...h, receipt: h.payment && w.receipt(h.payment, location.origin) }));
  const receipt = (src: string) => shell.open({ title: 'Su recibo', src, totem: false });
  return (
    <>
      <Account
        a={a}
        history={history}
        leave={{ text: 'Cambiar cuenta', go: () => { w.forget(); refresh(); } }}
        onPay={() => setPaying(true)}
        onHelp={help}
        onReceipt={receipt}
        onRestart={history.some((h) => h.receipt) ? () => { w.restart(); refresh(); } : null}
      />
      {paying && <Pay account={a} till={() => new LocalTill(w)} onClose={() => setPaying(false)} onPaid={refresh} onReceipt={(src) => { setPaying(false); receipt(src); }} />}
    </>
  );
}

/* ─────────────── lo que se abre encima ─────────────── */

declare global {
  interface Window {
    /** El tótem de adentro avisa que se va, antes de que se le quite la pantalla. */
    despedirse?: () => void;
  }
}

function Overlay({ o, onBack }: { o: Over; onBack(): void }) {
  const el = useRef<HTMLButtonElement>(null);
  const inside = useRef<HTMLIFrameElement>(null);
  useSenses(o.src);
  const back = () => {
    // Quitar la pantalla corta la conexión sin mandar lo último: primero se despide.
    const bye = inside.current?.contentWindow?.despedirse;
    if (!bye) return onBack();
    bye();
    setTimeout(onBack, 150);
  };
  useEffect(() => {
    el.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && back();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, []);
  return (
    <div class="encima" role="dialog" aria-modal="true" aria-label={o.title} data-totem={o.totem}>
      <button ref={el} type="button" class="volver" onClick={back}><Back size={22} />Volver</button>
      <iframe ref={inside} title={o.title} src={o.src} {...(o.totem ? { allow: 'camera; microphone; autoplay; screen-wake-lock' } : {})} />
    </div>
  );
}

keepFresh(() => !covered && !doing);
keepOffline();
render(<App />, document.getElementById('app')!);
