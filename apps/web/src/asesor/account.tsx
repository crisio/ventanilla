import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { CANCELLED_AT_READER, READER_SILENT, unconfirmed, type CustomerAccount, type CustomerHit, type Invoice } from '@ventanilla/core';
import { Alert, Card, Check, Search, Wifi, WifiOff, X } from '../ui/icons.tsx';
import { Spinner, useNow } from './bits.tsx';
import type { Desk } from './desk.ts';
import { Dot } from './scene.tsx';
import { clock, dueWords, firstName, money, onPhone, periodWords, plural } from './words.ts';

export function AccountPanel({ desk }: { desk: Desk }) {
  const p = desk.payment.value;
  const a = desk.account.value;
  return (
    <section class="cuenta" aria-label="Cuenta y pago" data-pago={p ? (desk.unsure.value ? 'duda' : p.state) : undefined}>
      {desk.simulated.value && <p class="simulado">Demostración: los cobros son simulados.</p>}
      {p ? <PaymentLive desk={desk} /> : (
        <>
          <Finder desk={desk} />
          {a ? <AccountCard desk={desk} account={a} /> : !desk.hits.value && !desk.notFound.value && <EmptyAccount />}
        </>
      )}
    </section>
  );
}

function EmptyAccount() {
  return (
    <div class="cuenta-vacia">
      <h2>Busque la cuenta <span class="tono">del cliente</span></h2>
      <p>Pídale su código: son cuatro números y vienen arriba en su recibo. Escríbalo de una vez en el teclado.</p>
      <p>Si no lo trae, presione <kbd>/</kbd> y busque por nombre o por pueblo.</p>
    </div>
  );
}

/* ───────── buscar ───────── */

function Finder({ desk }: { desk: Desk }) {
  const text = useSignal('');
  const at = useSignal(0);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef(0);
  const wantFirst = useRef(false);
  const q = text.value.trim();
  const found = desk.hits.value;
  const fresh = found?.query === q ? found.hits : null;

  const open = (h: CustomerHit) => {
    desk.openAccount(h.code);
    text.value = '';
    desk.hits.value = null;
    wantFirst.current = false;
    input.current?.blur();
  };
  const type = (v: string) => {
    text.value = v;
    at.value = 0;
    wantFirst.current = false;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => desk.search(v), 180);
  };
  const submit = () => {
    if (!q) return;
    if (fresh?.length) return open(fresh[Math.min(at.value, fresh.length - 1)]!);
    // Enter antes de que lleguen los resultados: abre el único que haya cuando lleguen.
    wantFirst.current = true;
    clearTimeout(timer.current);
    desk.search(q);
  };
  useEffect(() => {
    if (wantFirst.current && fresh?.length === 1) open(fresh[0]!);
  }, [fresh]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input:not([type=checkbox]), textarea, select')) return;
      if (e.key === '/') e.preventDefault();
      // Le dictan el código y lo escribe sin buscar el campo: el número cae aquí.
      else if (!/^\d$/.test(e.key)) return;
      input.current?.focus();
      input.current?.select();
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      clearTimeout(timer.current);
    };
  }, []);

  const show = q.length >= 2;
  return (
    <div class="buscador" role="search">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Search size={26} />
        <input
          ref={input} type="text" role="combobox" aria-expanded={show && !!fresh?.length} aria-controls="hallazgos" aria-autocomplete="list" aria-activedescendant={show && fresh?.length ? `hallazgo-${at.value}` : undefined}
          aria-label="Código o nombre del cliente" placeholder={desk.account.value ? 'Otra cuenta' : 'Código o nombre'} autocomplete="off" spellcheck={false} maxLength={80}
          value={text.value} onInput={(e) => type(e.currentTarget.value)}
          onKeyDown={(e) => {
            const n = fresh?.length ?? 0;
            if (e.key === 'ArrowDown' && n) { e.preventDefault(); at.value = (at.value + 1) % n; }
            else if (e.key === 'ArrowUp' && n) { e.preventDefault(); at.value = (at.value + n - 1) % n; }
            else if (e.key === 'Escape') { if (text.value) type(''); else e.currentTarget.blur(); }
          }}
        />
        {text.value ? <button type="button" class="buscador-borrar" aria-label="Borrar la búsqueda" onClick={() => { type(''); input.current?.focus(); }}><X /></button> : <kbd aria-hidden="true">/</kbd>}
      </form>
      {show && (
        <div class="hallazgos">
          {!fresh ? <p class="hallazgos-nada"><Spinner /> Buscando</p>
            : fresh.length === 0 ? <p class="hallazgos-nada" role="status">No hay clientes con «{q}». {/^\d+$/.test(q) ? 'Pídale que lea el código número por número.' : 'Pruebe solo con el apellido o con el código.'}</p>
            : (
              <ul id="hallazgos" role="listbox" aria-label="Clientes encontrados">
                {fresh.map((h, i) => (
                  <li key={h.code} id={`hallazgo-${i}`} role="option" aria-selected={i === at.value} onPointerMove={() => { at.value = i; }} onClick={() => open(h)}>
                    <b>{h.name}</b>
                    <span>{h.code}, {h.town}</span>
                    <em class={h.pendingCents ? 'debe' : ''}>{h.pendingCents ? <>Debe <span class="cifra">{money(h.pendingCents)}</span></> : 'Al día'}</em>
                  </li>
                ))}
              </ul>
            )}
        </div>
      )}
      {desk.opening.value && !show && <p class="hallazgos-nada" role="status"><Spinner /> Abriendo la cuenta {desk.opening.value}</p>}
      {desk.notFound.value && !show && <p class="problema" role="alert"><Alert /> <span>No encontramos la cuenta {desk.notFound.value}. Pídale el código otra vez.</span></p>}
    </div>
  );
}

/* ───────── la cuenta ───────── */

function AccountCard({ desk, account: a }: { desk: Desk; account: CustomerAccount }) {
  const pending = a.invoices.filter((i) => i.status === 'pendiente').sort((x, y) => x.period.localeCompare(y.period));
  const paid = a.invoices.filter((i) => i.status === 'pagada').sort((x, y) => y.period.localeCompare(x.period));
  const picked = pending.filter((i) => desk.picked.value.has(i.id));
  const total = picked.reduce((n, i) => n + i.amountCents, 0);
  const cut = a.status === 'suspendido';
  const partial = cut && picked.length > 0 && picked.length < pending.length;
  const kiosk = desk.live.value?.brief.kiosk.id;
  const app = !!desk.live.value?.brief.kiosk.app;
  const noReader = desk.kiosks.value?.find((k) => k.id === kiosk)?.trouble?.includes('lector');

  return (
    <article class="ficha" key={a.code}>
      <header>
        <h2>{a.name}</h2>
        <p>{a.town}. {a.plan.replace(/ (?=Mbps)/, '\u00a0')}.</p>
        <p>Código <b class="cifra">{a.code}</b>, teléfono <span class="cifra">{a.phoneMasked}</span></p>
      </header>
      <p class={`servicio servicio-${a.status}`}>{cut ? <WifiOff size={22} /> : <Wifi size={22} />} {cut ? 'Internet suspendido' : 'Internet activo'}</p>

      {pending.length > 0 ? (
        <form class="cobro" onSubmit={(e) => { e.preventDefault(); desk.charge(picked.map((i) => i.id)); }}>
          <fieldset>
            <legend>{plural(pending.length, 'factura pendiente', 'facturas pendientes')}</legend>
            {pending.map((i) => <InvoiceRow key={i.id} desk={desk} invoice={i} checked={desk.picked.value.has(i.id)} />)}
          </fieldset>
          <p class="cobro-total"><span>Total</span><b class="cifra">{money(total)}</b></p>
          {partial && <p class="cobro-nota">Con {picked.length === 1 ? 'esta factura' : 'estas facturas'} el servicio sigue suspendido: se reactiva al pagar todas.</p>}
          {noReader && <p class="problema" role="status"><Alert /> <span>El lector de este tótem no responde. Avísele a su supervisor; mientras tanto, no podrá cobrar aquí.</span></p>}
          <button class="boton boton-principal boton-cobrar" disabled={total === 0 || desk.charging.value}>
            {desk.charging.value ? <><Spinner /> {app ? 'Mandando el cobro' : 'Encendiendo el lector'}</> : total === 0 ? 'Elija qué factura va a pagar' : <><Card size={28} /> <span>{app ? 'Cobrar en su teléfono' : 'Encender lector por'} <span class="cifra">{money(total)}</span></span></>}
          </button>
        </form>
      ) : (
        <p class="al-dia"><Check size={28} /> <span>{firstName(a.name)} está al día. No hay nada que cobrar{cut ? ', pero el servicio sigue suspendido: avísele a su supervisor.' : '.'}</span></p>
      )}

      {paid.length > 0 && (
        <div class="pagadas">
          <h3>Ya pagadas</h3>
          <ul>{paid.slice(0, 3).map((i) => <li key={i.id}><span>{cap(periodWords(i.period))}</span><span class="cifra">{money(i.amountCents)}</span></li>)}</ul>
        </div>
      )}
    </article>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function InvoiceRow({ desk, invoice: i, checked }: { desk: Desk; invoice: Invoice; checked: boolean }) {
  const due = dueWords(i.dueDate, desk.now());
  return (
    <label class="factura">
      <input type="checkbox" checked={checked} onChange={() => desk.togglePick(i.id)} />
      <span class="factura-caja" aria-hidden="true"><Check size={22} /></span>
      <span class="factura-mes">{cap(periodWords(i.period))}<em class={due.late ? 'tarde' : ''}>{due.text}</em></span>
      <b class="cifra">{money(i.amountCents)}</b>
    </label>
  );
}

/* ───────── el cobro, paso a paso ───────── */

function PaymentLive({ desk }: { desk: Desk }) {
  const p = desk.payment.value!;
  const now = useNow(desk, 500);
  const a = desk.account.value?.code === p.customerCode ? desk.account.value : null;
  const left = Math.max(0, p.expiresAt - now);
  const app = onPhone(p);
  const on = p.state === 'esperando_tarjeta';
  const busy = p.state === 'procesando';
  const who = a ? a.name : `Cuenta ${p.customerCode}`;
  const offline = desk.status.value !== 'conectado';

  if (desk.unsure.value) {
    return (
      <Slip head={<Amount who={who} cents={p.amountCents} />}>
        <p class="cobro-duda" role="status"><Spinner /> Volvió la conexión. Revisando cómo terminó el cobro.</p>
      </Slip>
    );
  }

  if (p.state === 'aprobado') {
    const reactivated = desk.reactivated.value;
    return (
      <Slip tone="pagado" head={
        <>
          <div class="cobro-hecho"><Dot waves={a?.status === 'suspendido' ? 'no' : 'vivas'}><Check size="62%" /></Dot><h2>Aprobado</h2></div>
          <Amount who={who} cents={p.amountCents} />
        </>
      }>
        <dl>
          {p.authCode ? <div><dt>Autorización</dt><dd class="cifra">{p.authCode}</dd></div> : <div><dt>Autorización</dt><dd>Está en el recibo del cliente</dd></div>}
          {p.last4 && <div><dt>Tarjeta</dt><dd class="cifra">{p.brand} {p.last4}</dd></div>}
        </dl>
        {reactivated && <p class="resultado-servicio">El internet de {a ? firstName(a.name) : 'esta cuenta'} ya está reactivado.</p>}
        {!reactivated && a?.status === 'suspendido' && <p class="resultado-servicio">Quedan facturas pendientes, así que el servicio sigue suspendido.</p>}
        {p.needsReview && <p class="resultado-revisar"><Alert /> <span>El banco cobró, pero algo no cuadra: la respuesta llegó tarde o una factura ya estaba pagada. Quedó anotado en Pendientes para revisarlo.</span></p>}
        {p.simulated && <p class="resultado-nota">Pago simulado: no se cobró dinero de verdad.</p>}
        <button type="button" class="boton" onClick={() => desk.clearPayment()}>Volver a la cuenta</button>
      </Slip>
    );
  }

  if (p.uncertain) {
    return (
      <Slip tone="dudoso" head={<><h2>El banco no ha confirmado</h2><Amount who={who} cents={p.amountCents} /></>}>
        <p>No llegó la respuesta del lector de ese tótem. Puede que sí se haya cobrado: no lo cobre otra vez. Quedó en Pendientes para compararlo con el reporte del banco.</p>
        <button type="button" class="boton" onClick={() => desk.clearPayment()}>Volver a la cuenta</button>
      </Slip>
    );
  }

  if (unconfirmed(p)) {
    return (
      <Slip head={<Amount who={who} cents={p.amountCents} />}>
        <p class="cobro-duda" role="status"><Spinner /> Apagando el lector. Falta que confirme que no cobró.</p>
        {/* Lo normal son uno o dos segundos: antes, el botón cambiaría de lugar justo al tocarlo. */}
        {now - (p.decidedAt ?? 0) > 5000 && <button type="button" class="boton" onClick={() => desk.clearPayment()}>Volver a la cuenta</button>}
      </Slip>
    );
  }

  if (p.state === 'rechazado' || p.state === 'cancelado' || p.state === 'vencido') {
    const title = p.byHand ? 'No se cobró' : p.declineReason === READER_SILENT ? 'El lector no encendió' : p.state === 'rechazado' ? (p.declineReason === CANCELLED_AT_READER ? 'No se terminó el cobro' : 'El banco no aprobó la tarjeta') : p.state === 'vencido' ? (app ? 'Se acabó el tiempo' : 'El lector se apagó solo') : app ? 'Se canceló el cobro' : 'El lector está apagado';
    return (
      <Slip tone="nada" head={<><h2>{title}</h2><Amount who={who} cents={p.amountCents} /></>}>
        <p>{p.byHand ? 'Ya se comparó con el reporte del banco. ' : p.state !== 'vencido' && p.declineReason ? `${p.declineReason.replace(/\.$/, '')}. ` : p.state === 'vencido' ? app ? 'Pasaron dos minutos sin que pagara. ' : 'Pasaron dos minutos sin tarjeta. ' : ''}<b>No se cobró nada.</b></p>
        <button type="button" class="boton boton-principal boton-cobrar" disabled={!a || desk.charging.value} onClick={() => desk.charge(p.invoiceIds)}>
          {desk.charging.value ? <><Spinner /> {app ? 'Mandando el cobro' : 'Encendiendo el lector'}</> : <><Card size={28} /> <span>{app ? 'Mandar otra vez' : 'Encender otra vez por'} <span class="cifra">{money(p.amountCents)}</span></span></>}
        </button>
        <button type="button" class="boton" onClick={() => desk.clearPayment()}>Volver a la cuenta</button>
      </Slip>
    );
  }

  return (
    <Slip head={<Amount who={who} cents={p.amountCents} />}>
      <ol class="pasos">
        <li data-paso={on ? 'ahora' : 'hecho'}>
          <h3>{app ? 'El cobro está en su teléfono' : 'Lector encendido'}</h3>
          {on && <p>{app ? 'Se cierra' : 'Se apaga'} en <b class="cifra" role="timer">{clock(left)}</b> si no {app ? 'paga' : 'pone la tarjeta'}.</p>}
        </li>
        <li data-paso={busy ? 'ahora' : 'falta'}>
          <h3>{app ? 'Ya escogió con qué pagar' : 'Tarjeta puesta'}</h3>
          {busy && <p>El banco está contestando. Suele tardar unos segundos.</p>}
        </li>
        <li data-paso="falta"><h3>Respuesta del banco</h3></li>
      </ol>
      {offline && <p class="problema" role="alert"><Alert /> <span>Se cortó su conexión con el servidor. El cobro sigue; en cuanto vuelva verá el resultado.</span></p>}
      {on ? <button type="button" class="boton" disabled={offline} onClick={() => desk.cancelCharge()}>{app ? 'Cancelar el cobro' : 'Apagar el lector'}</button>
        : <p class="cobro-nota">{app ? 'El banco está contestando' : 'Con la tarjeta puesta'}: ya no se puede cancelar. Espere el resultado.</p>}
    </Slip>
  );
}

/** El comprobante del cobro: arriba, en color, cómo va; abajo, qué sigue. */
function Slip({ tone = 'vivo', head, children }: { tone?: 'vivo' | 'pagado' | 'nada' | 'dudoso'; head: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class={`cobro-vivo cobro-${tone}`} role={tone === 'vivo' ? undefined : 'status'}>
      <div class="cobro-cara">{head}</div>
      <div class="cobro-cuerpo">{children}</div>
    </div>
  );
}

const Amount = ({ who, cents }: { who: string; cents: number }) => <p class="cobro-monto"><b class="cifra">{money(cents)}</b><span>{who}</span></p>;
