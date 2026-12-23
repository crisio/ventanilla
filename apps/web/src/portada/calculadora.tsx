import { computed, signal } from '@preact/signals';
import { EXAMPLE, lempiras as withSpace, monthsToEven, parseAmount, totals, type TripCosts } from './costos.ts';

/** La L y su cifra no se separan al final de una línea. */
const lempiras = (n: number): string => withSpace(n).replace(' ', '\u00a0');

type Field = keyof TripCosts;
const FIELDS: { id: Field; label: string; max: number; money: boolean }[] = [
  { id: 'offices', label: 'Oficinas que cubre viajando', max: 999, money: false },
  { id: 'days', label: 'Días al año en cada oficina', max: 366, money: false },
  { id: 'hotel', label: 'Hotel por día', max: 99_999, money: true },
  { id: 'food', label: 'Comida por día', max: 99_999, money: true },
  { id: 'transport', label: 'Transporte por día', max: 99_999, money: true },
];

// No se guardan en el navegador: el siguiente visitante no debe ver los números de este.
const costs = signal<TripCosts>(EXAMPLE);
const quote = signal(0);
const sum = computed(() => totals(costs.value));
const months = computed(() => monthsToEven(quote.value, costs.value));
const untouched = computed(() => FIELDS.every((f) => costs.value[f.id] === EXAMPLE[f.id]));

const PARTS = [
  { id: 'hotel', label: 'Hotel', cls: 'c-hotel' },
  { id: 'food', label: 'Comida', cls: 'c-comida' },
  { id: 'transport', label: 'Transporte', cls: 'c-transporte' },
] as const;

const years = (m: number): string => (m < 24 ? `${m} ${m === 1 ? 'mes' : 'meses'}` : `${(m / 12).toFixed(1).replace('.0', '')} años`);

export function Calculadora() {
  const t = sum.value;
  const c = costs.value;
  return (
    <div class="calc">
      <form class="calc-datos" onSubmit={(e) => e.preventDefault()}>
        <p class="calc-aviso">
          {untouched.value ? 'Estos números son un ejemplo nuestro. Cámbielos por los suyos.' : 'Está usando sus propios números. No se guardan ni se envían.'}
          {!untouched.value && <button type="button" class="texto" onClick={() => { costs.value = EXAMPLE; quote.value = 0; }}>Volver al ejemplo</button>}
        </p>
        {FIELDS.map((f) => (
          <label key={f.id} class="dato">
            <span>{f.label}</span>
            <span class="caja">
              {f.money && <b aria-hidden="true">L</b>}
              <input
                id={`costo-${f.id}`} class="cifra" inputMode="numeric" autoComplete="off" maxLength={7}
                value={c[f.id] === 0 ? '' : String(c[f.id])} placeholder="0"
                onInput={(e) => (costs.value = { ...costs.value, [f.id]: parseAmount(e.currentTarget.value, f.max) })}
                onFocus={(e) => e.currentTarget.select()}
              />
            </span>
          </label>
        ))}
      </form>

      <div class="calc-total">
        <p class="calc-pre">En viáticos se le van</p>
        <output class="calc-monto cifra" style={{ '--letras': lempiras(t.perYear).length }} for={FIELDS.map((f) => `costo-${f.id}`).join(' ')}>{lempiras(t.perYear)}</output>
        <p class="calc-post">al año, {lempiras(t.perMonth)} cada mes. Un día fuera cuesta {lempiras(t.perDay)}.</p>

        {t.perYear > 0 && (
          <ul class="calc-barra">
            {PARTS.filter((p) => t[p.id] > 0).map((p) => (
              <li key={p.id} class={p.cls} style={{ flexGrow: t[p.id] }}><span>{p.label}</span><b class="cifra">{lempiras(t[p.id])}</b></li>
            ))}
          </ul>
        )}

        <label class="dato cotiza">
          <span>¿Ya tiene una cotización del tótem? Póngala por oficina y compare</span>
          <span class="caja"><b aria-hidden="true">L</b>
            <input
              id="costo-cotizacion" class="cifra" inputMode="numeric" autoComplete="off" maxLength={9} placeholder="Opcional"
              value={quote.value === 0 ? '' : String(quote.value)}
              onInput={(e) => (quote.value = parseAmount(e.currentTarget.value, 9_999_999))}
            />
          </span>
        </label>
        <p class="calc-compara" aria-live="polite">
          {months.value !== null && <>Equivale a <b>{years(months.value)}</b> de viáticos por oficina, sin contar la luz, el internet ni el mantenimiento del tótem.</>}
        </p>
      </div>
    </div>
  );
}
