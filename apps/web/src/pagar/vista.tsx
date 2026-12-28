import type { PublicAccount } from '@ventanilla/core';
import { useRef, useState } from 'preact/hooks';
import { BASE } from '../lib/config.ts';
import { Check, Person, Receipt, Wifi, WifiOff } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import { money, month } from './cartera.ts';

/** Los hilos de fibra de la marca. */
export const Fibers = () => (
  <svg class="fibras" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 214C110 204 160 60 400 22" /><path d="M0 232C120 202 176 92 400 58" /><path d="M0 248C130 208 190 130 400 100" />
    <path class="claro" d="M0 223C114 204 168 76 400 40" /><path class="claro" d="M0 200C106 196 156 44 400 2" />
  </svg>
);

/** La primera vez: el cielo de ASI y sobre él una hoja con una sola cosa que hacer. */
export const Door = ({ children }: { children: preact.ComponentChildren }) => (
  <main class="entrar">
    <div class="cielo"><Fibers /><Logo alto={46} tone="claro" /></div>
    <form class="hoja" onSubmit={(e) => e.preventDefault()}>{children}</form>
  </main>
);

/** Casillas para un número: se escriben solas, sin tener que tocar cada una. */
export function Digits({ length, value, wrong, onInput }: { length: number; value: string; wrong: boolean; onInput(v: string): void }) {
  const el = useRef<HTMLInputElement>(null);
  return (
    <div class="codigo" data-mal={wrong} style={{ '--casillas': length }} onClick={() => el.current?.focus()}>
      <input ref={el} id="codigo" class="cifra" inputMode="numeric" pattern="[0-9]*" autocomplete={length === 6 ? 'one-time-code' : 'off'} maxLength={length} value={value} onInput={(e) => onInput(e.currentTarget.value.replace(/\D/g, '').slice(0, length))} aria-describedby="codigo-mal" />
      {Array.from({ length }, (_, i) => <i key={i} class="cifra" data-turno={i === value.length} aria-hidden="true">{value[i] ?? ''}</i>)}
    </div>
  );
}

export interface Bill {
  id: string;
  period: string;
  amountCents: number;
  /** Dirección del recibo, si se pagó por aquí. */
  receipt: string | null;
}

export interface Leave {
  text: string;
  /** Lo que dice después del primer toque, cuando salir cuesta volver a comprobar el teléfono. */
  sure?: string;
  go(): void;
}

export function Account({ a, history, leave, notice, onPay, onHelp, onReceipt, onRestart }: {
  a: PublicAccount; history: Bill[]; leave: Leave; notice?: string; onPay: (() => void) | null; onHelp(person: boolean): void; onReceipt(src: string): void; onRestart: (() => void) | null;
}) {
  const [sure, setSure] = useState(false);
  const on = a.status === 'activo';
  const [, plan = a.plan, speed] = /^(.+?)\s+([\d,.]+ [MG]bps)$/.exec(a.plan) ?? [];
  const out = () => {
    if (!leave.sure || sure) return leave.go();
    setSure(true);
    setTimeout(() => setSure(false), 4000);
  };
  return (
    <main class="cuenta">
      <header class="cielo">
        <Fibers />
        <div class="cielo-fila">
          <Logo alto={30} tone="claro" />
          <button type="button" class="cambiar" onClick={out}>{sure ? leave.sure : leave.text}</button>
        </div>
        <h1>Hola, <b>{a.firstName}</b></h1>
        <p class="plan">{plan}{speed && <strong>{speed}</strong>}</p>
        <p class="estado" data-activo={on}>{on ? <Wifi size={22} /> : <WifiOff size={22} />}{on ? 'Internet activo' : 'Internet suspendido'}</p>
      </header>

      <section class="deuda" aria-label="Lo que debe">
        {a.pendingCents > 0 ? (
          <>
            <p class="deuda-que">{a.pending.length === 1 ? `Su factura de ${month(a.pending[0]!.period)}` : `Sus ${a.pending.length} facturas pendientes`}</p>
            <p class="deuda-monto cifra">{money(a.pendingCents)}</p>
            {a.pending.length > 1 && <ul>{a.pending.map((i) => <li key={i.id}><span>{month(i.period)}</span><span class="cifra">{money(i.amountCents)}</span></li>)}</ul>}
            {onPay ? <button type="button" class="principal" onClick={onPay}>Pagar ahora</button> : <p class="deuda-nota">El pago desde el teléfono todavía no está activo. Puede pagar en cualquiera de nuestras oficinas.</p>}
            {onPay && !on && <p class="deuda-nota">Al pagar, su internet vuelve de inmediato.</p>}
          </>
        ) : (
          <div class="al-dia">
            <span><Check size={34} /></span>
            <p><b>Está al día</b>No debe nada.</p>
          </div>
        )}
        {notice && <p class="deuda-nota" role="status">{notice}</p>}
      </section>

      <section class="ayuda" aria-label="Ayuda">
        <button type="button" class="lucia" onClick={() => onHelp(false)}>
          <span class="lucia-cara"><img src={`${BASE}humanos/lucia/sonrisa.webp`} alt="" /></span>
          <span class="lucia-texto"><b>Hable con Lucía</b>Asistente virtual. Le ve, le escucha y le ayuda a pagar.</span>
          <Go />
        </button>
        <button type="button" class="lucia" onClick={() => onHelp(true)}>
          <span class="lucia-cara persona"><Person size={38} /></span>
          <span class="lucia-texto"><b>Hable con una persona</b>Un asesor le atiende por video.</span>
          <Go />
        </button>
      </section>

      {history.length > 0 && (
        <section class="pagos" aria-labelledby="pagos-t">
          <h2 id="pagos-t">Sus pagos</h2>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <span><b>{month(h.period)}</b>{h.receipt ? 'Con recibo' : 'Pagado'}</span>
                <span class="cifra">{money(h.amountCents)}</span>
                {h.receipt && <button type="button" aria-label={`Ver el recibo de ${month(h.period)}`} onClick={() => onReceipt(h.receipt!)}><Receipt size={22} /></button>}
              </li>
            ))}
          </ul>
          {onRestart && <button type="button" class="enlace" onClick={onRestart}>Volver a empezar la demostración</button>}
        </section>
      )}
    </main>
  );
}
const Go = () => <svg class="lucia-ondas" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>;
