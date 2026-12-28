import { signal } from '@preact/signals';
import { formatMoney } from '@ventanilla/core';
import { render } from 'preact';
import '../styles/base.css';
import './recibo.css';
import { ApiError, api_, IS_LOCAL } from '../lib/config.ts';
import { Alert, Check } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import { appKey } from '../pagar/llaves.ts';
import { decodeReceipt, parseReceipt, type ReceiptData } from './link.ts';

type State =
  | { s: 'buscando' }
  | { s: 'listo'; data: ReceiptData }
  | { s: 'fallo'; title: string; text: string; retry: boolean };

const state = signal<State>({ s: 'buscando' });
const fail = (title: string, text: string, retry = false) => (state.value = { s: 'fallo', title, text, retry });

const show = (data: ReceiptData) => {
  // El título sale también al imprimir. El de la página dice «demostración», y un cobro de verdad no lo es.
  if (!data.simulated) document.title = 'Recibo de pago';
  state.value = { s: 'listo', data };
};

const ASK = 'Si ya se retiró del tótem, pida una copia con su código de cliente.';

async function load(): Promise<void> {
  state.value = { s: 'buscando' };
  const q = new URLSearchParams(location.search);
  const id = q.get('id');
  const k = q.get('k');

  if (!id && !k) {
    if (location.hash.length < 2) return void fail('Este enlace no trae ningún recibo', `Escanee otra vez el código que aparece en el tótem después de pagar. ${ASK}`);
    const data = decodeReceipt(location.hash);
    return void (data ? show(data) : fail('El enlace llegó incompleto', `Escanee otra vez el código del tótem, sin copiarlo a mano. ${ASK}`));
  }
  // Desde la app, el recibo de un pago propio se abre con la llave de ese teléfono.
  const mine = id && !k ? appKey()?.token : undefined;
  if (!id || (!k && !mine)) return void fail('El enlace llegó incompleto', `Escanee otra vez el código del tótem, sin copiarlo a mano. ${ASK}`);
  if (IS_LOCAL) return void fail('Aquí no se puede abrir este recibo', 'Esta copia del sitio es solo de demostración y no guarda recibos. Ábralo con el enlace completo que le dio el tótem.');

  try {
    const raw = await api_<unknown>(mine ? `/api/app/recibos/${encodeURIComponent(id)}` : `/api/recibos/${encodeURIComponent(id)}?k=${encodeURIComponent(k!)}`, { token: mine, signal: AbortSignal.timeout(15_000) });
    const data = parseReceipt(raw);
    if (data) show(data);
    else fail('No pudimos leer este recibo', `Su pago no se pierde por esto. Intente otra vez en un momento. ${ASK}`, true);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404 || e.status === 400)) fail('No encontramos este recibo', `Revise que el enlace esté completo. ${ASK}`);
    else if (e instanceof ApiError && e.status === 429) fail('Demasiados intentos seguidos', 'Espere un minuto y vuelva a intentar. Su recibo sigue guardado.', true);
    else if (e instanceof ApiError) fail('El servidor no contestó bien', 'Su recibo sigue guardado. Intente otra vez en un momento.', true);
    else fail('No hay conexión', 'Revise el internet de su teléfono y vuelva a intentar. Su recibo sigue guardado.', true);
  }
}

/* ───────── cómo se lee ───────── */

// La hora del recibo es la de Honduras, aunque el teléfono esté en otro huso.
const day = new Intl.DateTimeFormat('es-HN', { timeZone: 'America/Tegucigalpa', dateStyle: 'long' });
const hour = new Intl.DateTimeFormat('es-HN', { timeZone: 'America/Tegucigalpa', timeStyle: 'short' });
const month = new Intl.DateTimeFormat('es-HN', { timeZone: 'UTC', month: 'long' });
const list = new Intl.ListFormat('es', { type: 'conjunction' });

const money = (d: ReceiptData): string => (d.currency === 'HNL' ? formatMoney(d.amountCents) : `${d.currency} ${formatMoney(d.amountCents).slice(2)}`);
const card = (d: ReceiptData): string | null => {
  if (d.brand?.endsWith(' Pay')) return d.last4 ? `${d.brand}, tarjeta terminada en ${d.last4}` : d.brand;
  const brand = d.brand && d.brand.charAt(0).toUpperCase() + d.brand.slice(1).toLowerCase();
  if (d.last4) return `${brand ?? 'Tarjeta'} terminada en ${d.last4}`;
  return brand ?? null;
};
/** "noviembre y diciembre de 2026"; el año solo se repite si cambia. */
function months(d: ReceiptData): string {
  const byYear = new Map<string, string[]>();
  for (const p of [...d.periods].sort()) {
    const y = p.slice(0, 4);
    byYear.set(y, [...(byYear.get(y) ?? []), month.format(new Date(`${p}-01T00:00:00Z`))]);
  }
  return list.format([...byYear].map(([y, m]) => `${list.format(m)} de ${y}`));
}

function Receipt({ d }: { d: ReceiptData }) {
  const rows: [string, string | null][] = [
    // A veces solo se conoce el código; ponerlo dos veces no ayuda.
    ['Cliente', d.customer.displayName.includes(d.customer.code) ? null : d.customer.displayName],
    ['Código de cliente', d.customer.code],
    [d.periods.length > 1 ? 'Meses pagados' : 'Mes pagado', d.periods.length ? months(d) : null],
    ['Tarjeta', card(d)],
    ['Autorización', d.authCode ?? null],
  ];
  const share = 'share' in navigator;
  return (
    <main>
      <article class="papel" aria-labelledby="t">
        <header>
          <Logo alto={50} />
          <div>
            <h1 id="t">Recibo de <b>pago</b></h1>
            <p class="empresa">{d.company}</p>
          </div>
        </header>
        {d.simulated && <p class="simulado"><Alert size={30} /><span><b>Pago simulado</b>No es un comprobante real.</span></p>}
        <div class="total">
          {/* La palabra va junto al monto: ni un recorte de la pantalla parece un pago de verdad. */}
          {d.simulated ? <p class="estado">Simulado</p> : <p class="estado pagado"><Check size={18} />Pagado</p>}
          <p class="monto cifra" style={{ '--letras': Math.max(9, money(d).length) }}>{money(d)}</p>
          <p class="fecha">{day.format(d.decidedAt)}, {hour.format(d.decidedAt)}</p>
        </div>
        <dl>
          {rows.map(([k, v]) => v && <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <p class="gracias">{d.simulated ? 'Hecho en la demostración de Ventanilla: no se cobró dinero. El sitio oficial es asi.hn.' : 'Gracias por su pago.'}</p>
      </article>
      <div class="acciones">
        <button type="button" onClick={() => print()}>Imprimir o guardar en PDF</button>
        {share && <button type="button" class="segunda" onClick={() => void navigator.share({ title: `Recibo de ${d.company}`, url: location.href }).catch(() => undefined)}>Compartir el enlace</button>}
      </div>
    </main>
  );
}

function App() {
  const v = state.value;
  if (v.s === 'listo') return <Receipt d={v.data} />;
  if (v.s === 'buscando') {
    return (
      <main aria-busy="true">
        <div class="papel vacio"><Logo alto={50} /><p role="status">Buscando su recibo</p><i /><i /><i /></div>
      </main>
    );
  }
  return (
    <main>
      <div class="papel fallo" role="alert">
        <Logo alto={50} />
        <h1>{v.title}</h1>
        <p>{v.text}</p>
      </div>
      {v.retry && <div class="acciones"><button type="button" onClick={() => void load()}>Intentar otra vez</button></div>}
    </main>
  );
}

addEventListener('hashchange', () => void load());
void load();
render(<App />, document.getElementById('app')!);
