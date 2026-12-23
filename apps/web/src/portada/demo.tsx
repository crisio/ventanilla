import { computed, effect, signal, useSignal } from '@preact/signals';
import { formatMoney } from '@ventanilla/core';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '../styles/base.css';
import './demo.css';
import { BASE } from '../lib/config.ts';
import { DEMO_CHANNEL, demoClock, resetDemo, type DemoClock, type Frame } from '../lib/local-hub.ts';
import { Check, Contactless, Moon, Refresh, Screen, Sun, Volume, VolumeOff, X } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import { current, follow, jump, modeOf, SAMPLES, SCRIPT, start, type Reader } from './guion.ts';

/* ───────── estado ───────── */

const mode = modeOf(demoClock());
const steps = SCRIPT[mode];
const track = signal(start(mode));
const at = computed(() => current(track.value));
const step = computed(() => (at.value === null ? null : steps[at.value]!));

/**
 * `aparte`: el tótem y la consola viven en sus propias ventanas y aquí queda el guion.
 * Se recuerda al reiniciar; si volvieran a aparecer aquí, desconectarían a las otras.
 */
const layout = signal<'juntos' | 'aparte'>(sessionStorage.getItem('ventanilla.demo.ventanas') === 'aparte' ? 'aparte' : 'juntos');
function setLayout(to: 'juntos' | 'aparte'): void {
  sessionStorage.setItem('ventanilla.demo.ventanas', to);
  panel.value = false;
  layout.value = to;
}
const mounted = signal(true);
const muted = signal(sessionStorage.getItem('ventanilla.demo.silencio') === 'si');
const soundNote = signal(sessionStorage.getItem('ventanilla.demo.sonido') === null);
const panel = signal(false);
/** De noche la consola empieza cerrada: el turno es de Lucía. */
const deskOpen = signal(mode === 'dia');
/** En pantallas angostas se ve un lado a la vez. */
const tab = signal<'totem' | 'asesor'>('totem');

const URLS = {
  totem: `${BASE}totem/?demo`,
  asesor: `${BASE}asesor/?demo`,
};
const kioskSrc = computed(() => `${URLS.totem}&marco=0${muted.value ? '&silencio=1' : ''}`);

new BroadcastChannel(DEMO_CHANNEL).onmessage = (e: MessageEvent<Frame>) => {
  track.value = follow(track.peek(), e.data);
};

// El lector dibujado vuelve a reposo un momento después de dar el resultado.
let readerTimer = 0;
effect(() => {
  const r = track.value.reader;
  clearTimeout(readerTimer);
  if (r && r.state !== 'esperando_tarjeta' && r.state !== 'procesando') {
    readerTimer = window.setTimeout(() => (track.value = { ...track.peek(), reader: null }), 9000);
  }
});

/**
 * Primero se quitan las pantallas: así la consola no pregunta si quiere salir a media
 * llamada y ninguna alcanza a guardar el estado viejo después de borrarlo.
 */
function restart(clock: DemoClock): void {
  mounted.value = false;
  setTimeout(() => resetDemo(clock), 250);
}

function setMuted(on: boolean): void {
  sessionStorage.setItem('ventanilla.demo.silencio', on ? 'si' : 'no');
  muted.value = on;
  closeSoundNote();
}
function closeSoundNote(): void {
  sessionStorage.setItem('ventanilla.demo.sonido', 'visto');
  soundNote.value = false;
}

const PLACE = { totem: 'En el tótem', asesor: 'En la consola' } as const;

/* ───────── pantallas ───────── */

function Demo() {
  return (
    <div class="demo" data-hora={mode} data-lado={tab.value}>
      <Bar />
      {soundNote.value && layout.value === 'juntos' && (
        <p class="sonido">
          <span>En una sola computadora los dos lados se oyen entre sí. Use audífonos o silencie el tótem.</span>
          <button type="button" class="b" onClick={() => setMuted(true)}><VolumeOff size={20} />Silenciar el tótem</button>
          <button type="button" class="b b-solo" onClick={closeSoundNote}>Tengo audífonos</button>
        </p>
      )}
      {layout.value === 'juntos' && <h1 class="oculto">Demostración de Ventanilla</h1>}
      {layout.value === 'juntos' ? <Stage /> : <Apart />}
      {panel.value && <Panel />}
    </div>
  );
}

function Bar() {
  const s = step.value;
  const n = at.value;
  const { notice } = track.value;
  return (
    <header class="barra">
      <a class="casa" href={BASE} aria-label="Volver a la portada"><Logo alto={38} tone="claro" /></a>
      <div class="paso" aria-live="polite">
        <p class="paso-titulo">
          {s ? <><b data-donde={s.where}>{PLACE[s.where]}</b> {s.title}</> : 'Visita terminada. Empiece de nuevo o cambie la hora'}
        </p>
        <p class="paso-ayuda">{notice ?? s?.hint ?? 'El servicio quedó reactivado y el tótem, libre para la siguiente persona.'}</p>
      </div>
      {layout.value === 'juntos' && (
        <button type="button" class="b" aria-expanded={panel.value} aria-controls="guion" onClick={() => (panel.value = !panel.value)}>Guion y códigos</button>
      )}
      <div class="hora" role="group" aria-label="Hora de la demostración">
        <button type="button" aria-pressed={mode === 'dia'} onClick={() => mode !== 'dia' && restart('dia')}><Sun size={20} />Es de día</button>
        <button type="button" aria-pressed={mode === 'noche'} onClick={() => mode !== 'noche' && restart('noche')}><Moon size={20} />Es de noche</button>
      </div>
      <button type="button" class="b" onClick={() => restart(mode)}><Refresh size={20} />Empezar de nuevo</button>
      <ol class="avance" aria-hidden="true">
        {steps.map((x, i) => <li key={x.id} class={n === null || i < n ? 'hecho' : i === n ? 'ahora' : ''} />)}
      </ol>
    </header>
  );
}

function Stage() {
  const s = step.value;
  return (
    <main class="escenario">
      <div class="pestanas" role="tablist" aria-label="Pantalla que se ve">
        {(['totem', 'asesor'] as const).map((w) => (
          <button key={w} type="button" role="tab" id={`tab-${w}`} aria-controls={`lado-${w}`} aria-selected={tab.value === w} onClick={() => (tab.value = w)}>
            {w === 'totem' ? 'Tótem' : 'Consola'}{s?.where === w && tab.value !== w && <span class="aqui">Sigue aquí</span>}
          </button>
        ))}
      </div>

      <section id="lado-totem" class="lado lado-totem" aria-label="El tótem" data-activo={s?.where === 'totem'}>
        <h2><span>Oficina de Gracias, sin personal</span></h2>
        <div class="mueble">
          <div class="cabezal"><i class="camara" /></div>
          <div class="pantalla">{mounted.value && <iframe title="Pantalla del tótem" src={kioskSrc.value} allow="camera; microphone; autoplay; fullscreen" />}</div>
          <div class="panza"><Logo alto={26} tone="claro" /><i class="rejilla" /></div>
          <div class="pata" />
          <CardReader r={track.value.reader} />
        </div>
      </section>

      <section id="lado-asesor" class="lado lado-asesor" aria-label="La consola del asesor" data-activo={s?.where === 'asesor'}>
        <h2><span>{mode === 'dia' ? 'El asesor, desde donde esté' : 'El asesor ya se fue a su casa'}</span></h2>
        <div class="monitor">
          {deskOpen.value
            ? mounted.value && <Fitted title="Consola del asesor" src={URLS.asesor} min={1080} />
            : (
              <div class="cerrada">
                <Moon size={56} />
                <p>Nadie en la consola. Lucía atiende sola.</p>
                <button type="button" class="b" onClick={() => (deskOpen.value = true)}>Abrir la consola de todos modos</button>
              </div>
            )}
        </div>
        <div class="cuello" />
        <div class="mesa" />
      </section>
    </main>
  );
}

/** Dibuja la página a un ancho cómodo y la reduce para que quepa. */
function Fitted({ title, src, min }: { title: string; src: string; min: number }) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSignal({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => (size.value = { w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { w, h } = size.value;
  // En un teléfono la consola se acomoda sola; reducirla la haría ilegible.
  const k = w >= 620 ? Math.min(1, w / min) : 1;
  return (
    <div class="ajuste" ref={box}>
      {w > 0 && <iframe title={title} src={src} allow="camera; microphone; autoplay; fullscreen" style={{ width: `${w / k}px`, height: `${h / k}px`, transform: k < 1 ? `scale(${k})` : 'none' }} />}
    </div>
  );
}

const READER_TEXT: Record<Reader['state'], string> = {
  esperando_tarjeta: 'Acerque su tarjeta',
  procesando: 'Hablando con el banco',
  aprobado: 'Aprobado',
  rechazado: 'No aprobada',
  cancelado: 'Cancelado',
  vencido: 'Se apagó',
};

/** El lector del mueble repite lo que el hub manda al tótem. Es un dibujo: no cobra. */
function CardReader({ r }: { r: Reader | null }) {
  return (
    <div class="lector" data-estado={r?.state ?? 'reposo'} aria-hidden="true">
      <div class="lector-brazo" />
      <div class="lector-cuerpo">
        <div class="lector-pantalla">
          {r ? <><b class="cifra">{formatMoney(r.amountCents)}</b><span>{READER_TEXT[r.state]}</span></> : <span>Lector en espera</span>}
        </div>
        <div class="lector-luces"><i /><i /><i /><i /></div>
        <Contactless size={26} />
        <div class="lector-teclas">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div>
      </div>
    </div>
  );
}

function Panel() {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (panel.value = false);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, []);
  return (
    <aside id="guion" class="guion" aria-label="Guion y códigos de ejemplo">
      <button ref={close} type="button" class="cerrar" aria-label="Cerrar el guion" onClick={() => (panel.value = false)}><X /></button>
      <Script />
      <Codes />
      {layout.value === 'juntos' && (
        <div class="opciones">
          <button type="button" class="b" onClick={() => setLayout('aparte')}><Screen size={20} />Abrir cada uno en su ventana</button>
          <button type="button" class="b" onClick={() => setMuted(!muted.value)}>{muted.value ? <><Volume size={20} />Activar el sonido del tótem</> : <><VolumeOff size={20} />Silenciar el tótem</>}</button>
          <p>Al cambiar el sonido, el tótem se apaga y hay que encenderlo otra vez.</p>
        </div>
      )}
    </aside>
  );
}

function Script() {
  const n = at.value;
  return (
    <section>
      <h2>{mode === 'dia' ? 'Visita de día, con una persona' : 'Visita de noche, solo con Lucía'}</h2>
      <p class="nota">Avanza solo. Toque un paso para ir a él.</p>
      <ol class="pasos">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button type="button" aria-current={i === n ? 'step' : undefined} class={n === null || i < n ? 'hecho' : ''} onClick={() => (track.value = jump(track.value, i))}>
              <span class="marca">{(n === null || i < n) && <Check size={18} />}</span>
              <span>{s.title}<small>{PLACE[s.where]}. {s.hint}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

const Codes = () => (
  <section>
    <h2>Códigos de cliente para probar</h2>
    <table>
      <tbody>
        {SAMPLES.map((c) => (
          <tr key={c.code}><th scope="row" class="cifra">{c.code}</th><td>{c.name}<small>{c.note}</small></td><td class="cifra">{c.owed ? formatMoney(c.owed) : 'Al día'}</td></tr>
        ))}
      </tbody>
    </table>
  </section>
);

/** Dos monitores: cada pantalla en su ventana y aquí, el guion en grande. */
function Apart() {
  return (
    <main class="aparte">
      <div class="aparte-abrir">
        <h1>Cada pantalla en su ventana</h1>
        <p>Abra las dos en este mismo navegador. Ponga el tótem en el monitor que ve el público y la consola en el suyo. Esta página lleva el guion.</p>
        <a class="grande" href={URLS.totem} target="ventanilla-totem">Abrir el tótem</a>
        <a class="grande" href={URLS.asesor} target="ventanilla-asesor">Abrir la consola</a>
        <button type="button" class="b" onClick={() => setLayout('juntos')}>Volver a verlos aquí, lado a lado</button>
      </div>
      <div class="aparte-guion"><Script /><Codes /></div>
    </main>
  );
}

// La primera vez se fija el mediodía, para que la visita sea la misma a cualquier hora.
if (demoClock() === 'real') resetDemo('dia');
else render(<Demo />, document.getElementById('app')!);
