import { computed, effect, signal, useSignal } from '@preact/signals';
import { formatMoney } from '@ventanilla/core';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '../styles/base.css';
import './demo.css';
import { BASE } from '../lib/config.ts';
import { DEMO_CHANNEL, demoClock, resetDemo, type DemoClock, type Frame } from '../lib/local-hub.ts';
import { Alert, Check, Moon, Refresh, Screen, Sun, Volume, VolumeOff, X } from '../ui/icons.tsx';
import { Logo, ONDAS } from '../ui/logo.tsx';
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

const SHEETS = { guion: 'Guion', codigos: 'Códigos', ajustes: 'Ajustes' } as const;
const sheet = signal<keyof typeof SHEETS>('guion');
/** El guion se abre del lado que no se está usando: así se puede leer el código mientras se escribe. */
const panelSide = signal<'totem' | 'asesor'>('asesor');
function togglePanel(): void {
  const s = step.peek();
  panelSide.value = s?.where === 'asesor' ? 'totem' : 'asesor';
  if (!panel.peek()) sheet.value = s?.id === 'busca' || s?.id === 'codigo' ? 'codigos' : 'guion';
  panel.value = !panel.peek();
}

function setMuted(on: boolean): void {
  sessionStorage.setItem('ventanilla.demo.silencio', on ? 'si' : 'no');
  muted.value = on;
  // Cambiar el sonido apaga el tótem: el guion vuelve a pedir que lo enciendan.
  const { done } = track.peek();
  if (done.has('prende')) track.value = { ...track.peek(), done: new Set([...done].filter((id) => id !== 'prende')) };
  closeSoundNote();
}
function closeSoundNote(): void {
  sessionStorage.setItem('ventanilla.demo.sonido', 'visto');
  soundNote.value = false;
}

/** «L 999.99» no se parte entre dos renglones. */
const whole = (text: string): string => text.replace(/\bL (?=\d)/g, 'L\u00a0');
const PLACE = { totem: 'En el tótem', asesor: 'En la consola' } as const;
const SIDE = { totem: 'Tótem', asesor: 'Consola' } as const;

/**
 * En un teléfono acostado el tótem es más alto que la pantalla, y sus botones están abajo.
 * Con cada paso, y al volver a este lado, la página baja hasta ellos.
 */
effect(() => {
  if (tab.value !== 'totem' || at.value === 0) return;
  requestAnimationFrame(() => {
    const { scrollHeight, clientHeight } = document.documentElement;
    // Por unos pixeles no se mueve nada: es el margen de abajo del tótem.
    if (scrollHeight - clientHeight > 20) scrollTo({ top: scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
});

/* ───────── pantallas ───────── */

function Demo() {
  return (
    <div class="demo" data-hora={mode} data-lado={tab.value} data-llamada={track.value.call}>
      <Bar />
      <div class="cuerpo">
        {layout.value === 'juntos' ? <Stage /> : <Apart />}
        {panel.value && <Panel />}
      </div>
      <p class="simulacro">
        <span class="largo"><b>Es una demostración.</b> Los clientes son inventados y los cobros, simulados. El sitio oficial de ASI Network es asi.hn.</span>
        <span class="corto"><b>Clientes y cobros simulados.</b> Oficial: asi.hn</span>
      </p>
    </div>
  );
}

const DayNight = () => (
  <div class="hora" data-sigue={at.value === null} role="group" aria-label="Hora de la demostración">
    <button type="button" aria-pressed={mode === 'dia'} onClick={() => mode !== 'dia' && restart('dia')}><Sun size={20} /><span><i>Es de </i><u>día</u></span></button>
    <button type="button" aria-pressed={mode === 'noche'} onClick={() => mode !== 'noche' && restart('noche')}><Moon size={20} /><span><i>Es de </i><u>noche</u></span></button>
  </div>
);
const Again = () => <button type="button" class="b b-nuevo" onClick={() => restart(mode)}><Refresh size={20} /><span>Empezar de nuevo</span></button>;

/** En un teléfono es el pie del tótem: el logo, el paso al otro lado y el guion. */
function Bar() {
  const s = step.value;
  const other = tab.value === 'totem' ? 'asesor' : 'totem';
  const n = at.value;
  const { notice } = track.value;
  return (
    <header class="barra">
      <a class="casa" href={BASE} aria-label="ASI, volver a la portada"><Logo alto="100%" tone="claro" /></a>
      <div class="paso" aria-live="polite">
        <p class="paso-lugar"><b>{s ? PLACE[s.where] : 'Listo'}</b>{n !== null && <span>Paso {n + 1} de {steps.length}</span>}</p>
        <p class="paso-titulo">{s ? s.title : 'La visita terminó bien'}</p>
        {notice
          ? <p class="paso-ayuda paso-ojo"><Alert size={20} />{notice}</p>
          : <p class="paso-ayuda">{(s && whole(s.hint)) ?? (mode === 'dia' ? 'Ahora véala de noche, con Lucía sola.' : 'Ahora véala de día, con una persona.')}</p>}
      </div>
      {layout.value === 'juntos' && (
        <button type="button" class="b b-ir" data-sigue={s?.where !== other ? undefined : s.id === 'disponible' ? 'luego' : 'ya'} onClick={() => (tab.value = other)}>
          {s?.id === 'contesta' && other === 'asesor' ? 'Contestar' : SIDE[other]}{s?.where === other && <span class="oculto">, el paso que sigue es ahí</span>}
        </button>
      )}
      <DayNight />
      {layout.value === 'juntos' && (
        <button type="button" class="b b-guion" aria-expanded={panel.value} aria-controls={panel.value ? 'guion' : undefined} onClick={togglePanel}><span>Guion<i> y códigos</i></span></button>
      )}
      <Again />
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
      <h1 class="oculto">Demostración de Ventanilla</h1>
      <div class="pestanas" role="tablist" aria-label="Pantalla que se ve">
        {(['totem', 'asesor'] as const).map((w) => (
          <button key={w} type="button" role="tab" id={`tab-${w}`} aria-controls={`lado-${w}`} aria-selected={tab.value === w} onClick={() => (tab.value = w)}>
            {SIDE[w]}{s?.where === w && tab.value !== w && <span class="aqui">Sigue aquí</span>}
          </button>
        ))}
      </div>

      <div class="fondo-tienda" />
      <div class="fondo-puesto" />
      <Fibers />

      {/* De noche la consola está cerrada: no hay quien se oiga del otro lado. */}
      {soundNote.value && deskOpen.value && (
        <div class="sonido">
          <VolumeOff size={26} />
          <p><b>Los dos lados se oyen entre sí.</b> <span>Use audífonos o silencie el tótem.</span></p>
          <button type="button" class="b b-si" onClick={() => setMuted(true)}>Silenciar el tótem</button>
          <button type="button" class="b" onClick={closeSoundNote}>Tengo audífonos</button>
        </div>
      )}

      <section id="lado-totem" class="lado lado-totem" aria-label="El tótem" data-activo={s?.where === 'totem'}>
        <div class="franja">
          <div class="letrero">
            <Logo alto="auto" tone="claro" />
            <h2>Oficina de Santa Rosa de Copán</h2>
          </div>
        </div>
        <WallClock />
        <div class="mueble">
          <div class="marco">
            <i class="camara" />
            <div class="pantalla">{mounted.value && <iframe title="Pantalla del tótem" src={kioskSrc.value} allow="camera; microphone; autoplay; fullscreen" />}</div>
          </div>
          <div class="base"><Logo alto="54%" /></div>
          <div class="pie" />
          <CardReader r={track.value.reader} />
        </div>
      </section>

      <section id="lado-asesor" class="lado lado-asesor" aria-label="La consola del asesor" data-activo={s?.where === 'asesor'}>
        <h2>{deskOpen.value ? 'El asesor, desde donde esté' : 'El asesor ya se fue a su casa'}</h2>
        <div class="monitor" data-apagado={!deskOpen.value}>
          {deskOpen.value
            ? mounted.value && <Fitted title="Consola del asesor" src={URLS.asesor} />
            : (
              <div class="cerrada">
                <span class="cerrada-luna"><Moon size={44} /></span>
                <p class="cerrada-titulo">Son las 8:15 de la noche. <em>Lucía atiende sola.</em></p>
                <p>La oficina cerró a las 5 y no hay asesores conectados. Todo pasa en el tótem.</p>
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

/** El reloj de la pared marca la hora que tiene la demostración, no la de la computadora. */
function WallClock() {
  const [h, m] = mode === 'dia' ? [12, 20] : [8, 15];
  return (
    <figure class="reloj">
      <svg viewBox="-50 -50 100 100" aria-hidden="true">
        <circle r="46" class="reloj-cara" />
        {Array.from({ length: 12 }, (_, i) => <path key={i} d="M0-38v5" transform={`rotate(${i * 30})`} />)}
        <path class="reloj-hora" d="M0 0v-20" transform={`rotate(${h * 30 + m / 2})`} />
        <path class="reloj-minuto" d="M0 0v-31" transform={`rotate(${m * 6})`} />
        <circle r="5" class="reloj-punto" />
      </svg>
      <figcaption class="cifra">{h}:{m} p. m.</figcaption>
    </figure>
  );
}

/** Los hilos de fibra que unen la oficina con el asesor. Durante la llamada, la luz corre por ellos. */
function Fibers() {
  const box = useRef<SVGSVGElement>(null);
  const size = useSignal({ w: 0, h: 0, x: 0 });
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => {
      const left = el.parentElement!.querySelector('.fondo-tienda')!.clientWidth;
      size.value = { w: el.clientWidth, h: el.clientHeight, x: left };
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { w, h, x } = size.value;
  const strands = [0, 1, 2, 3, 4].map((i) => {
    const d = i * 9;
    return `M-10 ${h * 0.86 - d * 1.6} C${x * 0.45} ${h * 0.9 - d * 3} ${x - 130} ${h * 0.47 + 48 + d} ${x} ${h * 0.47 + d * 0.7} S${x + (w - x) * 0.7} ${h * 0.16 + d} ${w + 10} ${-h * 0.1 + d * 2.6}`;
  });
  return (
    <svg class="hilos" ref={box} aria-hidden="true" width="100%" height="100%">
      <defs>
        <linearGradient id="luz" gradientUnits="userSpaceOnUse" x1="0" x2={w || 1} y1="0" y2="0">
          <stop offset="0" class="luz-a" /><stop offset={w ? x / w : 0.4} class="luz-b" /><stop offset="1" class="luz-c" />
        </linearGradient>
      </defs>
      {w > 0 && strands.map((d, i) => <path key={i} d={d} class={`hilo hilo-${i}`} />)}
      {w > 0 && strands.map((d, i) => <path key={i} d={d} class="pulso" pathLength={100} style={{ animationDelay: `${i * -0.55}s` }} />)}
    </svg>
  );
}

/** Con menos que esto la consola aprieta sus columnas o deja algo debajo del borde. */
const DESK = { minWidth: 1120, maxWidth: 1500, minHeight: 770 };

/** Dibuja la consola con el tamaño de un monitor y la reduce, o la agranda en un televisor, para que se vea completa. */
function Fitted({ title, src }: { title: string; src: string }) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSignal({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => (size.value = { w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { w, h } = size.value;
  // En un teléfono, también acostado, la consola se acomoda sola; reducirla la haría ilegible.
  const fit = Math.min(w / Math.min(DESK.maxWidth, Math.max(DESK.minWidth, w)), h / DESK.minHeight);
  const k = w >= 560 && fit >= 0.4 ? fit : 1;
  return (
    <div class="ajuste" ref={box}>
      {w > 0 && <iframe title={title} src={src} allow="camera; microphone; autoplay; fullscreen" onLoad={(e) => fromTop(e.currentTarget.contentWindow)} style={{ width: `${w / k}px`, height: `${h / k}px`, transform: k === 1 ? 'none' : `scale(${k})` }} />}
    </div>
  );
}

/** El primer campo de la consola pide el foco y el navegador se desplaza hasta él: mientras abre, se queda arriba. */
function fromTop(win: Window | null): void {
  if (!win) return;
  const top = () => win.scrollTo(0, 0);
  const until = new AbortController();
  const options = { capture: true, passive: true, signal: until.signal };
  for (const t of ['pointerdown', 'wheel', 'touchmove', 'keydown']) win.addEventListener(t, () => until.abort(), options);
  win.addEventListener('scroll', top, options);
  setTimeout(() => until.abort(), 1500);
  top();
}

const READER_TEXT: Record<Reader['state'], string> = {
  esperando_tarjeta: 'Acerque su tarjeta',
  procesando: 'Un momento',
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
        <svg class="lector-ondas" viewBox="430 -8 172 228"><circle cx="465.2" cy="103.7" r="25.5" />{ONDAS.map((d) => <path key={d} d={d} />)}</svg>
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
    <aside id="guion" class="guion" data-lado={panelSide.value} aria-label="Guion y códigos de ejemplo">
      <div class="hojas" role="group" aria-label="Qué se muestra">
        {(Object.keys(SHEETS) as (keyof typeof SHEETS)[]).map((id) => (
          <button key={id} type="button" aria-pressed={sheet.value === id} onClick={() => (sheet.value = id)}>{SHEETS[id]}</button>
        ))}
        <button ref={close} type="button" class="cerrar" aria-label="Cerrar el guion" onClick={() => (panel.value = false)}><X /></button>
      </div>
      {/* En un teléfono no caben en la barra. */}
      <div class="mando"><DayNight /><Again /></div>
      <div class="guion-hoja" key={sheet.value}>
        {sheet.value === 'guion' && <Script />}
        {sheet.value === 'codigos' && <Codes />}
        {sheet.value === 'ajustes' && (
          <section class="opciones">
            <h2>Sonido <em>y ventanas</em></h2>
            <button type="button" class="b" onClick={() => setMuted(!muted.value)}>{muted.value ? <><Volume size={20} />Activar el sonido del tótem</> : <><VolumeOff size={20} />Silenciar el tótem</>}</button>
            <p class="nota">El tótem se apaga y hay que encenderlo otra vez.</p>
            <button type="button" class="b" onClick={() => setLayout('aparte')}><Screen size={20} />Abrir cada pantalla en su ventana</button>
            <p class="nota">Para presentar con dos monitores: uno para el público y otro para usted.</p>
          </section>
        )}
      </div>
    </aside>
  );
}

function Script() {
  const n = at.value;
  return (
    <section>
      <h2>{mode === 'dia' ? <>Visita de día, <em>con una persona</em></> : <>Visita de noche, <em>solo con Lucía</em></>}</h2>
      <p class="nota">Avanza solo. Si se adelanta o se pierde, toque un paso para ir a él.</p>
      <ol class="pasos">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button type="button" aria-current={i === n ? 'step' : undefined} class={n === null || i < n ? 'hecho' : ''} onClick={() => (track.value = jump(track.value, i))}>
              <span class="marca cifra">{n === null || i < n ? <Check size={18} /> : i + 1}</span>
              <span>{s.title}<small><b>{PLACE[s.where]}.</b> {whole(s.hint)}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

const Codes = () => (
  <section>
    <h2>Códigos <em>para probar</em></h2>
    <p class="nota">Son clientes inventados. Quien ya pagó vuelve a deber al empezar de nuevo.</p>
    <ul class="clientes">
      {SAMPLES.map((c) => (
        <li key={c.code} data-activo={c.active}>
          <b class="clientes-codigo cifra">{c.code}</b>
          <div>
            <p class="clientes-nombre">{c.name}<span>{c.active ? 'Activo' : 'Suspendido'}</span></p>
            <p>{c.plan}</p>
            <p class="clientes-nota">{c.note}</p>
          </div>
          <p class="clientes-debe">{c.owed ? <><span>Debe</span> <b class="cifra">{formatMoney(c.owed)}</b></> : <b>Al día</b>}</p>
        </li>
      ))}
    </ul>
  </section>
);

/** Dos monitores: cada pantalla en su ventana y aquí, el guion en grande. */
function Apart() {
  return (
    <main class="aparte">
      <div class="aparte-abrir">
        <svg class="aparte-ondas" viewBox="430 -8 172 228" aria-hidden="true">{ONDAS.map((d) => <path key={d} d={d} />)}</svg>
        <h1>Cada pantalla <em>en su ventana</em></h1>
        <p>Abra las dos en este mismo navegador. Ponga el tótem en el monitor que ve el público y la consola en el suyo. Aquí se queda el guion.</p>
        <a class="grande" href={URLS.totem} target="ventanilla-totem">Abrir el tótem</a>
        <a class="grande grande-2" href={URLS.asesor} target="ventanilla-asesor">Abrir la consola</a>
        <button type="button" class="b" onClick={() => setLayout('juntos')}>Volver a verlas aquí, lado a lado</button>
      </div>
      <div class="aparte-guion"><Script /><Codes /></div>
    </main>
  );
}

// La primera vez se fija el mediodía, para que la visita sea la misma a cualquier hora.
if (demoClock() === 'real') resetDemo('dia');
else render(<Demo />, document.getElementById('app')!);
