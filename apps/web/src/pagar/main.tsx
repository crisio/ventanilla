/**
 * La app de pagos: el código se escribe una vez y desde ahí se abre, se paga y ya estuvo.
 * Si hace falta ayuda, desde aquí mismo se abre el tótem, con Lucía viendo y escuchando.
 * Es una demostración: los clientes son inventados y nunca se piden datos de una tarjeta.
 */
import { useSignal } from '@preact/signals';
import { CODE_LENGTH, DEMO_COMPANY, isOpen, type Payment } from '@ventanilla/core';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '../styles/base.css';
import './pagar.css';
import { BASE } from '../lib/config.ts';
import { keepFresh } from '../lib/fresco.ts';
import { install, installable, InstallSteps } from '../lib/instalar.tsx';
import { useSenses } from '../lib/sentidos.ts';
import { keepOffline } from '../lib/sin-red.ts';
import { Back, Check, Download, Receipt, Wifi, WifiOff, X } from '../ui/icons.tsx';
import { Logo, ONDAS } from '../ui/logo.tsx';
import { money, month, Wallet } from './cartera.ts';

const wallet = new Wallet(localStorage);

/** Lo que se abre encima: el tótem o un recibo. */
type Over = { title: string; src: string; totem: boolean };

function App() {
  const [, again] = useState(0);
  const refresh = () => again((n) => n + 1);
  const [paying, setPaying] = useState(false);
  const [over, setOver] = useState<Over | null>(null);
  const a = wallet.account;
  busy = paying || !!over;
  const lucia = () => {
    const mode = isOpen(DEMO_COMPANY.schedule, Date.now()) ? 'dia' : 'noche';
    setOver({ title: 'Lucía', totem: true, src: `${BASE}totem/?demo&marco=0&solo=${mode}&cuenta=${wallet.code ?? ''}` });
  };
  const back = () => {
    setOver(null);
    wallet.reload();
    refresh();
  };
  return (
    <>
      <div class="app" data-dentro={!!a} inert={!!over}>
        <p class="cinta"><span><b>Demostración:</b> nadie le va a cobrar.</span> <span>El sitio oficial es <b>asi.hn</b></span></p>
        {a ? <Account onPay={() => setPaying(true)} onLucia={lucia} onOpen={setOver} onChange={refresh} /> : <Enter onIn={refresh} onLucia={lucia} />}
        {installable.value && <button type="button" class="instalar" onClick={install}><Download size={20} />Instalar en este teléfono</button>}
      </div>
      {paying && a && <Pay onClose={() => { setPaying(false); refresh(); }} onPaid={refresh} onReceipt={(src) => { setPaying(false); refresh(); setOver({ title: 'Su recibo', src, totem: false }); }} />}
      {over && <Overlay o={over} onBack={back} />}
      <InstallSteps />
    </>
  );
}

/* ─────────────── la primera vez: su código ─────────────── */

function Enter({ onIn, onLucia }: { onIn(): void; onLucia(): void }) {
  const code = useSignal('');
  const wrong = useSignal('');
  const el = useRef<HTMLInputElement>(null);
  const go = (v: string) => {
    code.value = v.replace(/\D/g, '').slice(0, CODE_LENGTH);
    if (code.value.length < CODE_LENGTH) return;
    if (wallet.enter(code.value)) return onIn();
    wrong.value = code.value;
    code.value = '';
  };
  return (
    <main class="entrar">
      <div class="cielo"><Fibers /><Logo alto={46} tone="claro" /></div>
      <form class="hoja" onSubmit={(e) => e.preventDefault()}>
        <h1>Pague su <b>internet</b></h1>
        <label for="codigo">Escriba su código de cliente. Son cuatro números y viene arriba en su recibo.</label>
        <div class="codigo" data-mal={wrong.value !== ''} onClick={() => el.current?.focus()}>
          <input ref={el} id="codigo" class="cifra" inputMode="numeric" pattern="[0-9]*" autocomplete="off" maxLength={CODE_LENGTH} value={code.value} onInput={(e) => go(e.currentTarget.value)} aria-describedby="codigo-mal" />
          {Array.from({ length: CODE_LENGTH }, (_, i) => <i key={i} class="cifra" data-turno={i === code.value.length} aria-hidden="true">{code.value[i] ?? ''}</i>)}
        </div>
        <p id="codigo-mal" class="mal" role="alert">{wrong.value && `No encontramos el ${wrong.value}. Revíselo en su recibo.`}</p>
        <button type="button" class="principal" onClick={() => go('1002')}>Probar con el 1002</button>
        <button type="button" class="segundo" onClick={onLucia}>No me lo sé, hablar con Lucía</button>
      </form>
    </main>
  );
}

/* ─────────────── su cuenta ─────────────── */

function Account({ onPay, onLucia, onOpen, onChange }: { onPay(): void; onLucia(): void; onOpen(o: Over): void; onChange(): void }) {
  const a = wallet.account!;
  const on = a.status === 'activo';
  const due = a.pendingCents > 0;
  const { history } = wallet;
  const [, plan = a.plan, speed] = /^(.+?)\s+([\d,.]+ [MG]bps)$/.exec(a.plan) ?? [];
  return (
    <main class="cuenta">
      <header class="cielo">
        <Fibers />
        <div class="cielo-fila">
          <Logo alto={30} tone="claro" />
          <button type="button" class="cambiar" onClick={() => { wallet.forget(); onChange(); }}>Cambiar cuenta</button>
        </div>
        <h1>Hola, <b>{a.firstName}</b></h1>
        <p class="plan">{plan}{speed && <strong>{speed}</strong>}</p>
        <p class="estado" data-activo={on}>{on ? <Wifi size={22} /> : <WifiOff size={22} />}{on ? 'Internet activo' : 'Internet suspendido'}</p>
      </header>

      <section class="deuda" aria-label="Lo que debe">
        {due ? (
          <>
            <p class="deuda-que">{a.pending.length === 1 ? `Su factura de ${month(a.pending[0]!.period)}` : `Sus ${a.pending.length} facturas pendientes`}</p>
            <p class="deuda-monto cifra">{money(a.pendingCents)}</p>
            {a.pending.length > 1 && <ul>{a.pending.map((i) => <li key={i.id}><span>{month(i.period)}</span><span class="cifra">{money(i.amountCents)}</span></li>)}</ul>}
            <button type="button" class="principal" onClick={onPay}>Pagar ahora</button>
            {!on && <p class="deuda-nota">Al pagar, su internet vuelve de inmediato.</p>}
          </>
        ) : (
          <div class="al-dia">
            <span><Check size={34} /></span>
            <p><b>Está al día</b>No debe nada.</p>
          </div>
        )}
      </section>

      <button type="button" class="lucia" onClick={onLucia}>
        <span class="lucia-cara"><img src={`${BASE}humanos/lucia/sonrisa.webp`} alt="" /></span>
        <span class="lucia-texto"><b>Hable con Lucía</b>Le ve, le escucha y le ayuda a pagar, como en la oficina.</span>
        <svg class="lucia-ondas" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </button>

      {history.length > 0 && (
        <section class="pagos" aria-labelledby="pagos-t">
          <h2 id="pagos-t">Sus pagos</h2>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <span><b>{month(h.period)}</b>{h.payment ? 'Pagado aquí' : 'Pagado'}</span>
                <span class="cifra">{money(h.amountCents)}</span>
                {h.payment && <button type="button" aria-label={`Ver el recibo de ${month(h.period)}`} onClick={() => onOpen({ title: 'Su recibo', src: wallet.receipt(h.payment!, location.origin), totem: false })}><Receipt size={22} /></button>}
              </li>
            ))}
          </ul>
          {history.some((h) => h.payment) && <button type="button" class="enlace" onClick={() => { wallet.restart(); onChange(); }}>Volver a empezar la demostración</button>}
        </section>
      )}
    </main>
  );
}

/* ─────────────── pagar ─────────────── */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function Pay({ onClose, onPaid, onReceipt }: { onClose(): void; onPaid(): void; onReceipt(src: string): void }) {
  const el = useRef<HTMLDialogElement>(null);
  // Al pagar, la cuenta queda en cero: aquí sigue lo que se pagó.
  const [what] = useState(() => ({ ...wallet.account! }));
  const [step, setStep] = useState<'listo' | 'banco' | 'no' | 'si'>('listo');
  const [paid, setPaid] = useState<Payment | null>(null);
  useEffect(() => el.current?.showModal(), []);
  const pay = async (approve: boolean) => {
    setStep('banco');
    const [p] = await Promise.all([wallet.pay(approve), sleep(1700)]);
    setPaid(p);
    setStep(approve ? 'si' : 'no');
    onPaid();
  };
  const free = step !== 'banco';
  return (
    <dialog ref={el} class="pagar" data-paso={step} aria-labelledby="pagar-t" onCancel={(e) => !free && e.preventDefault()} onClose={onClose} onClick={(e) => free && e.target === el.current && el.current?.close()}>
      <div>
        {free && <button type="button" class="cerrar" aria-label="Cerrar" onClick={() => el.current?.close()}><X size={22} /></button>}
        {step === 'si' && paid ? (
          <div class="hecho" role="status">
            <span class="hecho-sello"><Check size={52} /><svg viewBox="505 -8 100 224" aria-hidden="true">{ONDAS.map((d) => <path key={d} d={d} />)}</svg></span>
            <h2 id="pagar-t">Pago <b>aprobado</b></h2>
            <p class="hecho-monto cifra">{money(paid.amountCents)}</p>
            <p class="hecho-red"><Wifi size={22} />Su internet está activo</p>
            <p class="nota">Pago simulado, autorización {paid.authCode}</p>
            <button type="button" class="principal" onClick={() => el.current?.close()}>Listo</button>
            <button type="button" class="segundo" onClick={() => onReceipt(wallet.receipt(paid, location.origin))}>Ver mi recibo</button>
          </div>
        ) : (
          <>
            <h2 id="pagar-t">Pagar <b class="cifra">{money(what.pendingCents)}</b></h2>
            <p class="pagar-de">Cuenta de {what.displayName}, código {what.code}</p>
            <div class="tarjeta" aria-label="Tarjeta de prueba terminada en 4242">
              <Fibers />
              <span>Tarjeta de prueba</span>
              <b class="cifra">•••• 4242</b>
            </div>
            <p class="mal" role="alert">{step === 'no' && 'El banco no aprobó la tarjeta. No se le cobró nada.'}</p>
            <button type="button" class="principal" disabled={!free} onClick={() => void pay(true)}>{free ? (step === 'no' ? 'Intentar otra vez' : 'Confirmar el pago') : <>Hablando con el banco<span class="puntos"><i /><i /><i /></span></>}</button>
            <p class="nota">No se cobra dinero real ni se piden datos de su tarjeta. {free && step !== 'no' && <button type="button" class="enlace" onClick={() => void pay(false)}>Probar un rechazo</button>}</p>
          </>
        )}
      </div>
    </dialog>
  );
}

/* ─────────────── lo que se abre encima ─────────────── */

function Overlay({ o, onBack }: { o: Over; onBack(): void }) {
  const el = useRef<HTMLButtonElement>(null);
  useSenses(o.src);
  useEffect(() => {
    el.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onBack();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, []);
  return (
    <div class="encima" role="dialog" aria-modal="true" aria-label={o.title} data-totem={o.totem}>
      <button ref={el} type="button" class="volver" onClick={onBack}><Back size={22} />Volver</button>
      <iframe title={o.title} src={o.src} {...(o.totem ? { allow: 'camera; microphone; autoplay; screen-wake-lock' } : {})} />
    </div>
  );
}

/** Los hilos de fibra de la marca. */
const Fibers = () => (
  <svg class="fibras" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 214C110 204 160 60 400 22" /><path d="M0 232C120 202 176 92 400 58" /><path d="M0 248C130 208 190 130 400 100" />
    <path class="claro" d="M0 223C114 204 168 76 400 40" /><path class="claro" d="M0 200C106 196 156 44 400 2" />
  </svg>
);

let busy = false;
keepFresh(() => !busy);
keepOffline();
render(<App />, document.getElementById('app')!);
