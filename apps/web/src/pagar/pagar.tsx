import type { PublicAccount } from '@ventanilla/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { METHODS, WALLETS } from '../pinpad/billeteras.ts';
import { Check, Shield, Wifi, X } from '../ui/icons.tsx';
import { ONDAS } from '../ui/logo.tsx';
import type { Till } from './caja.ts';
import { money, month } from './cartera.ts';
import { Fibers } from './vista.tsx';

/** Pagar: un toque en la billetera del teléfono y ya. */
export function Pay({ account, till: open, onClose, onPaid, onReceipt }: { account: PublicAccount; till(): Till; onClose(): void; onPaid(): void; onReceipt(src: string): void }) {
  const el = useRef<HTMLDialogElement>(null);
  // Al pagar, la cuenta queda en cero: aquí sigue lo que se pagó.
  const [what] = useState(account);
  const [till] = useState(open);
  const step = till.step.value;
  const paid = till.paid.value;
  useEffect(() => {
    el.current?.showModal();
    return () => till.close();
  }, []);
  useEffect(() => {
    if (step === 'si') onPaid();
  }, [step]);
  const free = step !== 'telefono' && step !== 'banco';
  const close = () => el.current?.close();
  return (
    <dialog ref={el} class="pagar" data-paso={step} aria-labelledby="pagar-t" onCancel={(e) => !free && e.preventDefault()} onClose={onClose} onClick={(e) => free && e.target === el.current && close()}>
      <div>
        {free && <button type="button" class="cerrar" aria-label="Cerrar" onClick={close}><X size={22} /></button>}
        {step === 'si' && paid ? (
          <div class="hecho" role="status">
            <span class="hecho-sello"><Check size={52} /><svg viewBox="505 -8 100 224" aria-hidden="true">{ONDAS.map((d) => <path key={d} d={d} />)}</svg></span>
            <h2 id="pagar-t">Pago <b>aprobado</b></h2>
            <p class="hecho-monto cifra">{money(paid.amountCents)}</p>
            <p class="hecho-red"><Wifi size={22} />Su internet está activo</p>
            <p class="nota">Pago simulado, autorización {paid.authCode}</p>
            <button type="button" class="principal" onClick={close}>Listo</button>
            <button type="button" class="segundo" onClick={() => onReceipt(paid.receipt)}>Ver mi recibo</button>
          </div>
        ) : step === 'duda' ? (
          <div class="hecho" role="status">
            <span class="hecho-sello duda"><Shield size={48} /></span>
            <h2 id="pagar-t">El banco todavía no confirma</h2>
            <p>No pague otra vez. Lo vamos a revisar para que no se le cobre dos veces.</p>
            <button type="button" class="principal" onClick={close}>Entendido</button>
          </div>
        ) : (
          <>
            <h2 id="pagar-t">Pagar su <b>internet</b></h2>
            <div class="total">
              <Fibers />
              <p>{what.pending.length === 1 ? month(what.pending[0]!.period) : `${what.pending.length} facturas`}</p>
              <p class="total-monto cifra">{money(what.pendingCents)}</p>
              <p>{what.displayName}, código {what.code}</p>
            </div>
            <p class="mal" role="alert">{step === 'no' && till.problem.value}</p>
            {free ? (
              <>
                {WALLETS.map((m) => <button key={m} type="button" class="billetera" aria-label={`Pagar con ${METHODS[m].name}`} onClick={() => till.pay(m, true)}><small>Pagar con</small>{METHODS[m].name}</button>)}
                <button type="button" class="segundo" onClick={() => till.pay('tarjeta', true)}>Tarjeta de prueba <span class="cifra">•••• 4242</span></button>
                <p class="nota">Todo es simulado: no se cobra dinero real ni se piden datos de su tarjeta. <button type="button" class="enlace" onClick={() => till.pay(WALLETS[0]!, false)}>Probar un rechazo</button></p>
              </>
            ) : (
              <p class="esperando" role="status"><span class="puntos"><i /><i /><i /></span>{step === 'telefono' ? 'Aquí su teléfono le pide la cara o la huella' : 'Hablando con el banco'}</p>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
