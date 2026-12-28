import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { effect, useComputed, useSignal } from '@preact/signals';
import { CODE_LENGTH, DEMO_CUSTOMERS, formatMoney, type Choice, type KioskPayment, type PublicAccount, type View } from '@ventanilla/core';
import QRCode from 'qrcode';
import type { AvatarStage } from '../avatar/types.ts';
import type { Human } from '../humano/find.ts';
import { APP, IS_LOCAL, ON_PHONE, SOLO } from '../lib/config.ts';
import { METHODS, TEST_LAST4, WALLETS, type Method } from '../pinpad/billeteras.ts';
import { receiptUrl, remoteReceiptUrl } from '../recibo/link.ts';
import { Backspace, Check, Contactless, Hangup, Mic, MicOff, Person, Receipt, Shield, Wifi, WifiOff, X } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import type { Kiosk } from './kiosk.ts';
import type { Hearing } from './oido-fono.ts';
import { Cable, Scene, Signal, Sky, skyVars } from './scene.tsx';

export function Screen({ k }: { k: Kiosk }) {
  const phase = k.phase.value;
  const el = useRef<HTMLElement>(null);
  const [size, setSize] = useState<[w: number, h: number, band: number]>([0, 0, 0]);
  // Quien atiende se acomoda en lo que el mostrador deja libre: la cara nunca queda tapada.
  const [counter, setCounter] = useState(0);
  const { portrait, brief } = usePortrait(k);
  useLayoutEffect(() => {
    const main = el.current!;
    const ro = new ResizeObserver(() => setSize([main.clientWidth, main.clientHeight, main.querySelector<HTMLElement>(':scope > .cinta')?.offsetHeight ?? 0]));
    ro.observe(main);
    return () => ro.disconnect();
  }, [k.simulated.value]);
  return (
    <main ref={el} class="escenario" data-encendido data-fase={phase} data-retrato={portrait} style={{ ...skyVars(k.hour.value), '--mostrador': `${phase === 'reposo' ? 0 : counter}px`, ...(portrait && counter ? circleVars(size, counter) : {}) }}>
      <Wall k={k} />
      <div class="ventana">
        <Scene hour={k.hour.value} />
        <AvatarHost k={k} />
        {k.call.value && <Remote k={k} />}
      </div>
      <p class="marca"><Logo alto="6.8cqw" /></p>
      <Signal class={k.status.value === 'conectado' ? 'senal' : 'senal sin-red'} />
      <Shutters k={k} />
      <Counter k={k} brief={brief} onHeight={setCounter} />
      <Corner k={k} />
      {ON_PHONE && <Mirror k={k} />}
      {k.simulated.value && <DemoBand />}
    </main>
  );
}

/** Con el logo de ASI puesto, nadie debe irse esperando una llamada ni creyendo que pagó. */
export const DemoBand = () => (
  <p class="cinta">
    {/* En la app sí contesta una persona: es la misma videollamada de los tótems. */}
    <span><b>Demostración:</b> nadie le va a {APP ? '' : 'llamar ni a '}cobrar.</span>
    <span>El sitio oficial es <b>asi.hn</b></span>
  </p>
);

/**
 * Con el teclado o la cuenta en pantalla la hoja sube y le taparía la boca a quien atiende:
 * pasa al círculo, con la cara entera. `brief`: dice algo de paso («busco su cuenta») y nada se mueve.
 */
function usePortrait(k: Kiosk): { portrait: boolean; brief: boolean } {
  const was = useRef(false);
  const say = k.say.value;
  const tall = !!k.payment.value || say?.view.kind === 'teclado' || say?.view.kind === 'cuenta';
  const brief = !tall && was.current && !!say && !say.choices.length && say.gesture !== 'wave';
  was.current = k.phase.value === 'avatar' && (tall || brief);
  return { portrait: was.current, brief: was.current && brief };
}

/** El círculo cabe en lo que deja la hoja, a la derecha y con sus ondas enteras; a la izquierda queda lugar para el lema. */
function circleVars([w, h, band]: [number, number, number], counter: number): Record<string, string | number> {
  const free = h - band - counter;
  // Cuando late, la onda de afuera mide 2.5 radios de alto y llega a 1.7 del centro.
  const r = Math.min(free / 2.5, w * 0.195);
  const x = Math.min(w * 0.67, w * 0.985 - r * 1.7);
  const u = Math.min(w / 100, (h - band) * 0.005625);
  return {
    '--px': `${x}px`, '--py': `${band + free / 2}px`, '--pr': `${r}px`,
    /** Tamaño de quien atiende dentro del círculo, y el del lema junto a él. */
    '--talla': (r / w) * 2.5, '--achica': Math.min(1, (x - r * 1.09 - w * 0.115) / (u * 60.7)),
  };
}

/* ─────────────── pared: nadie enfrente ─────────────── */

/** ASI ME CONECTO: el logo hace de «ASI» y el resto va debajo, al mismo ancho. */
export const Motto = () => (
  <p class="lema">
    <Logo alto="var(--lema)" tone="claro" />
    <span>ME CONECTO</span>
  </p>
);

function Wall({ k }: { k: Kiosk }) {
  const online = k.status.value === 'conectado';
  const soon = !online || k.greeting.value;
  return (
    <div class="pared" aria-hidden={k.phase.value !== 'reposo'}>
      <Sky />
      <Motto />
      <button class="invitacion" data-red={!soon} onClick={() => k.start()} disabled={soon || k.phase.value !== 'reposo'}>
        <span class="invitacion-grande">{soon ? 'Un momento' : '¿Le ayudo?'}</span>
        {k.asking.value && <span class="invitacion-chica permiso">Permita la cámara y el micrófono</span>}
        {!k.greeting.value && <span class="invitacion-chica">{!online ? 'Estamos recuperando la conexión' : ON_PHONE ? 'Toque para empezar' : 'Acérquese o toque la pantalla'}</span>}
      </button>
      <div class="aviso">
        <Shield size="6.4cqw" />
        <p>{(!ON_PHONE || k.media.value) && <>La cámara solo nota que hay alguien enfrente. No graba ni reconoce a nadie.<br /></>}{k.simulated.value && <><b>Los clientes y los pagos son inventados.</b></>}</p>
      </div>
    </div>
  );
}

/** Cada cuánto se le vuelve a preguntar al servidor si cambió el rostro. */
const LOOK_AGAIN = 10 * 60_000;
/** Si se cae la tarjeta gráfica, el navegador casi siempre la devuelve enseguida. Si no, se monta otro escenario; Chrome puede negarlo unos 2 minutos. */
const GPU_WAIT = 5000;
const GPU_AGAIN = 2 * 60_000;

function AvatarHost({ k }: { k: Kiosk }) {
  const el = useRef<HTMLDivElement>(null);
  /** `null` mientras se averigua: si hay un rostro realista, no se asoma antes la cara de otra. */
  const [who, setWho] = useState<'humano' | '3d' | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const host = el.current;
    if (!host) return;
    let gone = false;
    let stage: AvatarStage | null = null;
    /** El que se está mostrando: la clave del rostro, o `3d`. */
    let shown = '';
    let mine: Human | null = null;
    /** Cuándo volver a montarlo porque se cayó la tarjeta gráfica. */
    let retryAt = Infinity;
    const live = (on: boolean) => {
      // Mientras tanto se ve un retrato, no una ventana en blanco.
      setReady(on);
      retryAt = on ? Infinity : performance.now() + GPU_WAIT;
    };
    let busy = true;
    let asked = performance.now();
    const ro = new ResizeObserver(() => stage?.resize());
    ro.observe(host);

    const put = async (human: Human | null): Promise<void> => {
      const [{ createAvatarStage }, { crownAt }] = await Promise.all([import('../avatar/index.ts'), import('../humano/view.ts')]);
      const next = await createAvatarStage(human);
      let on = true;
      next.onLive = (v) => {
        on = v;
        if (stage === next) live(on);
      };
      try {
        if (gone) return;
        // Ya montada se le avisa la hora con cada cambio; así también su retrato sale con esta luz.
        next.setHour(k.hour.peek());
        await next.mount(host);
        // Nadie cambia de cara a media conversación.
        if (stage && !gone && k.phase.peek() !== 'reposo') {
          next.setActive(false);
          await until(() => gone || k.phase.value === 'reposo');
        }
        if (gone) return;
        k.stage.value = null;
        stage?.dispose();
        stage = next;
        mine = human;
        shown = human?.key ?? '3d';
        if (human) host.parentElement?.style.setProperty('--coronilla', String(crownAt(human.pack, host.clientWidth / host.clientHeight || 9 / 16)));
        next.resize();
        next.setFraming('medium');
        k.stage.value = next;
        setWho(human ? 'humano' : '3d');
        live(on);
      } finally {
        if (stage !== next) next.dispose();
      }
    };

    const first = async () => {
      const { chooseAvatar } = await import('../avatar/index.ts');
      const pick = await chooseAvatar(k.token);
      if (gone) return;
      if (typeof pick !== 'string') {
        // Desde ya se ve su propio retrato, que dibuja el mismo escenario.
        setWho('humano');
        try {
          return await put(pick);
        } catch (e) {
          if (gone) return;
          console.warn('[avatar] falló el rostro realista; atiende Lucía en 3D', e);
        }
      }
      setWho('3d');
      // `?avatar=fijo`: para equipos sin tarjeta gráfica, el retrato en lugar del modelo 3D.
      if (pick !== 'fijo') await put(null);
    };
    void first()
      // Sin WebGL queda el retrato fijo: la atención funciona igual.
      .catch((e: unknown) => console.warn('[avatar] se usa el retrato fijo', e))
      .finally(() => (busy = false));

    const again = async (token: string) => {
      const { askServer } = await import('../humano/find.ts');
      const human = await askServer(token);
      if (!gone && (human?.key ?? '3d') !== shown) await put(human);
    };
    const timer = setInterval(() => {
      if (busy || k.phase.peek() !== 'reposo') return;
      const { token } = k;
      const query = new URLSearchParams(location.search);
      const now = performance.now();
      let job: Promise<void>;
      if (now >= retryAt) {
        retryAt = now + GPU_AGAIN;
        job = put(mine);
      } else if (token && now - asked >= LOOK_AGAIN && !query.has('avatar') && !query.has('humano')) {
        asked = now;
        job = again(token);
      } else return;
      busy = true;
      job
        .catch((e: unknown) => console.warn('[avatar] sigue el mismo rostro', e))
        .finally(() => (busy = false));
    }, 5000);
    return () => {
      gone = true;
      clearInterval(timer);
      ro.disconnect();
      k.stage.value = null;
      stage?.dispose();
    };
  }, [k]);
  return (
    <div class="avatar" data-lista={ready} data-quien={who}>
      {who === '3d' && <img src={`${import.meta.env.BASE_URL}avatar/lucia-poster.webp`} alt="" />}
      <div class="avatar-3d" ref={el} />
    </div>
  );
}

const until = (ok: () => boolean) =>
  new Promise<void>((done) => {
    const stop = effect(() => {
      if (!ok()) return;
      done();
      queueMicrotask(() => stop());
    });
  });

function Remote({ k }: { k: Kiosk }) {
  const v = useRef<HTMLVideoElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const call = k.call.value;
  const adviser = k.adviser.value;
  const stream = call?.remote.value ?? null;
  useEffect(() => (adviser && face.current ? adviser.mount(face.current) : undefined), [adviser]);
  useEffect(() => {
    if (v.current && v.current.srcObject !== stream) {
      v.current.srcObject = stream;
      void v.current.play().catch(() => undefined);
    }
  }, [stream]);
  const cam = call?.remoteMedia.value.video ?? true;
  if (adviser) return <div class="persona" ref={face} />;
  return (
    <div class="persona">
      <video ref={v} autoplay playsInline muted={k.muted.value} />
      {!cam && (
        <div class="persona-sin-video">
          <Person size="30cqw" />
        </div>
      )}
    </div>
  );
}

/** Dos hojas azules se cierran, el hilo queda conectado, y se abren cuando ya hay alguien del otro lado. */
function Shutters({ k }: { k: Kiosk }) {
  const text = k.plaque.value;
  const name = k.operator.value?.name;
  const at = name ? text.indexOf(name) : -1;
  return (
    <div class="postigos" data-cerrados={k.shut.value} aria-hidden={!k.shut.value}>
      <div class="postigo izq"><Cable /></div>
      <div class="postigo der"><Cable /></div>
      <div class="enlazando">
        <div class="enlazando-punto"><Signal solid class="pulso" /><Person size="13cqw" /></div>
        <p class="placa" role="status">{at < 0 ? text : <>{text.slice(0, at)}<b>{text.slice(at)}</b></>}</p>
      </div>
    </div>
  );
}

/* ─────────────── mostrador: todo lo que se toca ─────────────── */

function Counter({ k, brief, onHeight }: { k: Kiosk; brief: boolean; onHeight(px: number): void }) {
  const el = useRef<HTMLElement>(null);
  /** Lo que medía la hoja antes de una frase de paso. */
  const tall = useRef(0);
  const phase = k.phase.value;
  const idle = phase === 'reposo';
  useLayoutEffect(() => {
    if (!el.current) return;
    const ro = new ResizeObserver(([e]) => {
      const px = Math.round(e!.borderBoxSize[0]!.blockSize);
      if (!el.current?.style.minHeight) tall.current = px;
      onHeight(px);
    });
    ro.observe(el.current);
    return () => ro.disconnect();
  }, [idle]);
  const pay = k.payment.value;
  if (idle) return null;
  const inCall = phase === 'llamada';
  const say = k.say.value;
  const queued = k.position.value !== null && !inCall;
  // El recibo ya pagado se quita mientras la conversación necesita el teclado o la cuenta, y después vuelve.
  const view = !inCall && !k.paying.value && (say?.view.kind === 'teclado' || say?.view.kind === 'cuenta') ? say.view : null;
  return (
    <section ref={el} class="mostrador" data-llamada={inCall} data-fila={queued} data-vista={view ? view.kind : pay ? 'cobro' : inCall ? 'llamada' : say?.view.kind} style={{ minHeight: brief ? `${tall.current}px` : undefined }}>
      {queued && <Queue k={k} />}
      {inCall ? <CallBar k={k} /> : say && <Caption k={k} />}
      {view ? <ViewPanel k={k} view={view} short={queued} /> : pay && <Payment k={k} pay={pay} />}
      {!inCall && say && !k.paying.value && <Choices k={k} choices={say.choices} />}
      {brief && <div class="buscando"><Signal solid class="pulso" /></div>}
    </section>
  );
}

function Caption({ k }: { k: Kiosk }) {
  // "L 899.00" no se parte entre dos renglones.
  const text = (k.say.value?.text ?? '').replace(/\bL (?=\d)/g, 'L\u00a0');
  const p = k.speaking.value ? k.mouth.progress.value : 1;
  const words = text.split(' ');
  let seen = 0;
  const cut = Math.ceil(p * text.length);
  const long = text.length > 120;
  return (
    <div class="dialogo">
      <Ears k={k} />
      <p class="subtitulo" data-largo={long} aria-live="polite">
        {words.map((w, i) => {
          const on = seen < cut || p === 1;
          seen += w.length + 1;
          return (
            <Fragment key={i}>
              <span class={on ? 'dicha' : ''}>{w}</span>{' '}
            </Fragment>
          );
        })}
      </p>
    </div>
  );
}

function Ears({ k }: { k: Kiosk }) {
  const mode = k.speaking.value ? 'habla' : k.listening.value ? 'escucha' : 'piensa';
  const heard = k.heard.value;
  const hearing = k.hearing.value;
  if (k.status.value !== 'conectado') return <p class="oido" data-modo="piensa" role="status">Se fue la conexión. Espere un momento, por favor.</p>;
  const light = <span class="oido-senal" style={{ '--nivel': k.level.value }} aria-hidden="true"><Signal solid class="pulso" /></span>;
  if (mode === 'escucha' && !heard && hearing === 'descansa') return <button class="oido" data-modo="escucha" onClick={() => k.talk()}>{light}<Mic size="4.6cqw" />Toque aquí para hablar</button>;
  const waiting = mode === 'piensa' || (!heard && (hearing === 'entiende' || hearing === 'abre'));
  return (
    <p class="oido" data-modo={mode === 'escucha' && waiting ? 'piensa' : mode}>
      {light}
      {heard && mode !== 'habla' ? <span class="oido-dijo">«{heard}»</span> : mode === 'habla' ? `${k.company.value.assistantName}, asistente virtual` : waiting ? 'Un momento…' : HEARING[hearing]}
    </p>
  );
}
const HEARING: Partial<Record<Hearing, string>> = { oye: 'Le escucho. Hable o toque una opción.', otra: 'No le escuché bien. Dígalo otra vez.', sin: 'Toque una opción.' };

function Queue({ k }: { k: Kiosk }) {
  const n = k.position.value ?? 1;
  const gone = k.availability.value?.online === 0;
  return (
    <div class="fila">
      <span class="fila-pulso" aria-hidden="true"><Person size="6cqw" /></span>
      <p>
        <strong>{gone ? 'Ya no hay asesores conectados' : n === 1 ? 'Usted es el siguiente' : `Hay ${n - 1} ${n === 2 ? 'persona' : 'personas'} antes que usted`}</strong>
        <small>{gone ? 'Le guardamos su lugar por si vuelve alguno.' : 'Le estamos avisando a un asesor.'}</small>
      </p>
      <button class="enlace" onClick={() => k.stopWaiting()}>Ya no esperar</button>
    </div>
  );
}

function Choices({ k, choices }: { k: Kiosk; choices: Choice[] }) {
  if (!choices.length) return null;
  const rest = choices.filter((c) => c.kind !== 'primary').length;
  return (
    <div class="opciones" data-impar={rest % 2 === 1}>
      {choices.map((c) => (
        <button key={c.id} class={`opcion ${c.kind}`} onClick={() => k.choose(c.id)}>
          {c.kind === 'person' && <Person size="6.6cqw" />}
          <span>{c.label}</span>
        </button>
      ))}
    </div>
  );
}

function ViewPanel({ k, view, short }: { k: Kiosk; view: View; short: boolean }) {
  if (view.kind === 'teclado') return <Keypad key={view.what} k={k} what={view.what} length={view.length} />;
  if (view.kind === 'cuenta') return <Account k={k} a={view.account} short={short} />;
  return null;
}

/** Quien prueba la demostración no tiene un código a mano: una tecla escribe el de un cliente inventado, cada vez el de otro. */
const SAMPLES = DEMO_CUSTOMERS.filter((c) => c.invoices.some((i) => i.status === 'pendiente')).map((c) => c.code);
// Abierto desde la app de pagos, primero el de quien la tiene (`pagar/main.tsx`).
const owner = SOLO && new URLSearchParams(location.search).get('cuenta');
if (owner && DEMO_CUSTOMERS.some((c) => c.code === owner)) SAMPLES.unshift(owner);
const tried = new Set<string>();

function Keypad({ k, what, length }: { k: Kiosk; what: 'codigo' | 'telefono'; length: number }) {
  const v = useSignal('');
  const sent = useSignal(false);
  const trial = SAMPLES.find((c) => !tried.has(c)) ?? SAMPLES[0]!;
  // Si Lucía vuelve a preguntar es que el número no llegó: el teclado tiene que servir otra vez.
  const asked = k.say.value;
  useEffect(() => {
    if (sent.peek()) v.value = '';
    sent.value = false;
  }, [asked]);
  const press = (d: string) => {
    if (sent.value || v.value.length >= length) return;
    v.value += d;
    // El código se envía solo al completarse; el teléfono se confirma, para poder revisarlo.
    if (v.value.length === length && what === 'codigo') {
      sent.value = true;
      setTimeout(() => k.choose('codigo', v.value), 260);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      if (e.key === 'Backspace') v.value = v.value.slice(0, -1);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
  return (
    <div class="teclado" data-que={what}>
      <output class="visor" aria-label={v.value || 'Sin números'}>
        {Array.from({ length }, (_, i) => (
          <b key={i} data-lleno={i < v.value.length} data-turno={i === v.value.length}>{v.value[i] ?? ''}</b>
        ))}
      </output>
      <div class="teclas">
        {'123456789'.split('').map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
        <button class="borrar" onClick={() => (v.value = v.value.slice(0, -1))} aria-label="Borrar el último número"><Backspace size="6.4cqw" /></button>
        <button onClick={() => press('0')}>0</button>
        {IS_LOCAL && what === 'codigo' && <button class="prueba" disabled={sent.value} onClick={() => { v.value = trial; tried.add(trial); sent.value = true; setTimeout(() => k.choose('codigo', trial), 420); }}><small>Usar el</small>{trial}</button>}
        {what === 'telefono' && <button class="listo" disabled={v.value.length < length || sent.value} onClick={() => { sent.value = true; k.choose('telefono', v.value); }}>Listo</button>}
      </div>
    </div>
  );
}

const date = (p: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-HN', { ...o, timeZone: 'UTC' }).format(new Date(`${p}-15T12:00:00Z`)).replace(' de ', ' ');
const month = (p: string) => date(p, { month: 'long', year: 'numeric' });

/** Varias facturas en un renglón: "septiembre a diciembre". Si falta un mes en medio, solo cuántas son. */
function months(periods: string[]): string {
  const p = [...periods].sort();
  const first = p[0]!;
  const last = p.at(-1)!;
  const n = (x: string) => Number(x.slice(0, 4)) * 12 + Number(x.slice(5));
  if (n(last) - n(first) !== p.length - 1) return `${p.length} facturas`;
  const same = first.slice(0, 4) === last.slice(0, 4);
  const name = (x: string) => date(x, same ? { month: 'long' } : { month: 'short', year: 'numeric' });
  return `${name(first)} ${p.length === 2 ? 'y' : 'a'} ${name(last)}`;
}

/** `short`: en la fila hay menos lugar. Los botones siempre tienen que caber enteros. */
function Account({ k, a, short }: { k: Kiosk; a: PublicAccount; short: boolean }) {
  const on = a.status === 'activo';
  const rows = a.pending.length > (short ? 1 : 2)
    ? [{ id: 'todas', name: months(a.pending.map((i) => i.period)), cents: a.pendingCents }]
    : a.pending.map((i) => ({ id: i.id, name: month(i.period), cents: i.amountCents }));
  // «Pareja Esencial 250 Mbps»: el nombre y la velocidad van aparte, como en las tarjetas de planes de ASI.
  const [, plan = a.plan, speed] = /^(.+?)\s+([\d,.]+ [MG]bps)$/.exec(a.plan) ?? [];
  return (
    <div class="cuenta" data-activo={on}>
      <div class="cuenta-plan">
        <p>{plan}{speed && <strong class="cifra">{speed}</strong>}</p>
        <p class="cuenta-estado">{on ? <Wifi size="6.4cqw" /> : <WifiOff size="6.4cqw" />}<span>{on ? 'Internet activo' : 'Internet suspendido'}</span></p>
      </div>
      <div class="cuenta-quien">
        <p>Cuenta de <strong>{a.displayName}</strong></p>
        <button class="enlace" onClick={() => k.choose('otra_cuenta')}>No es mi cuenta</button>
      </div>
      {rows.length > 0 && (
        <ul>
          {rows.map((r) => <li key={r.id}><span>{r.name}</span><span class="cifra">{formatMoney(r.cents)}</span></li>)}
        </ul>
      )}
    </div>
  );
}

/* ─────────────── llamada ─────────────── */

function CallBar({ k }: { k: Kiosk }) {
  const op = k.operator.value;
  const call = k.call.value;
  const st = call?.state.value;
  const mic = call?.micOn.value ?? true;
  const adviser = k.adviser.value;
  return (
    <div class="llamada">
      <div class="letrero">
        <Signal solid class="pulso" />
        <div>
          <p class="letrero-nombre">{op?.name}</p>
          <p>{adviser ? op?.title : `${op?.title} en vivo`}</p>
        </div>
      </div>
      <p class={adviser ? 'llamada-estado llamada-dice' : 'llamada-estado'} role="status">
        {adviser ? adviser.words.value || 'Conectando…' : APP && k.mediaProblem.value && !k.media.value?.getAudioTracks().length ? 'No le oyen: su teléfono no nos dejó usar el micrófono.' : st === 'inestable' ? 'La conexión está débil. Un momento, por favor.' : st === 'perdida' || st === 'conectando' ? 'Conectando…' : 'Esta llamada no se graba.'}
      </p>
      {!adviser && <button class="redondo" aria-pressed={!mic} onClick={() => call?.setMic(!mic)} aria-label={mic ? 'Apagar mi micrófono' : 'Encender mi micrófono'}>{mic ? <Mic size="6cqw" /> : <MicOff size="6cqw" />}</button>}
      <button class="colgar" onClick={() => k.hangUp()}><Hangup size="7cqw" />Terminar</button>
    </div>
  );
}

function Corner({ k }: { k: Kiosk }) {
  const v = useRef<HTMLVideoElement>(null);
  const stream = k.media.value;
  const show = k.phase.value === 'llamada' && !k.shut.value;
  const cam = k.call.value?.camOn.value ?? true;
  useEffect(() => {
    if (v.current) v.current.srcObject = stream;
  }, [stream, show]);
  if (!show || !stream?.getVideoTracks().length) return null;
  return (
    <figure class="yo">
      <video ref={v} autoplay playsInline muted />
      {!cam && <span class="yo-pausa"><Shield size="8.4cqw" />Video en pausa</span>}
      <figcaption>Usted</figcaption>
    </figure>
  );
}

/** En un teléfono, que se note que le ve: su cara en chiquito y, cuando la encuentra, el aro amarillo. */
function Mirror({ k }: { k: Kiosk }) {
  const v = useRef<HTMLVideoElement>(null);
  const stream = k.media.value;
  const show = !!stream && k.phase.value !== 'llamada' && !k.shut.value;
  useEffect(() => {
    if (v.current) v.current.srcObject = stream;
  }, [stream, show]);
  if (!show) return null;
  const sees = k.sees.value;
  return (
    <figure class="yo yo-chico" data-ve={sees}>
      <video ref={v} autoplay playsInline muted />
      <figcaption>{sees ? 'Le veo' : 'Usted'}</figcaption>
    </figure>
  );
}

/* ─────────────── cobro ─────────────── */

function Payment({ k, pay }: { k: Kiosk; pay: KioskPayment }) {
  if (pay.state === 'aprobado') return <Approved k={k} pay={pay} />;
  if (pay.state === 'esperando_tarjeta' || pay.state === 'procesando') return APP ? <Wallets k={k} pay={pay} /> : <Pinpad k={k} pay={pay} />;
  if (pay.uncertain) {
    return (
      <div class="cobro-no cobro-duda" role="status">
        <span><Shield size="9cqw" /></span>
        <p><strong>El banco todavía no confirma</strong><br />No pague otra vez. Lo vamos a revisar para que no se le cobre dos veces.</p>
      </div>
    );
  }
  const text = pay.state === 'rechazado' ? (pay.declineReason ?? 'El banco no aprobó la tarjeta') : pay.state === 'vencido' ? 'Se acabó el tiempo' : (pay.declineReason ?? 'Cobro cancelado');
  return (
    <div class="cobro-no" role="status">
      <span><X size="9cqw" /></span>
      <p><strong>{text}</strong><br />No se le cobró nada.</p>
    </div>
  );
}

function Pinpad({ k, pay }: { k: Kiosk; pay: KioskPayment }) {
  const [now, setNow] = useState(k.now());
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setNow(k.now()), 500);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Math.ceil((pay.expiresAt - now) / 1000));
  const busy = pay.state === 'procesando';
  const reader = k.pinpad.value;
  const sim = reader?.kind === 'simulado' ? reader : null;
  const tap = (kind: 'aprobada' | 'rechazada') => {
    setTapped(true);
    sim?.tap(kind);
  };
  return (
    <div class="cobro" data-paso={busy ? 'banco' : tapped ? 'tarjeta' : 'espera'}>
      <div class="cobro-datos">
        <p class="cobro-que">{k.paymentFor.value}{pay.customerName && <> de <strong>{pay.customerName}</strong></>}</p>
        <p class="cobro-monto cifra" style={{ '--letras': formatMoney(pay.amountCents).length }}>{formatMoney(pay.amountCents)}</p>
        <p class="cobro-paso">{busy ? 'Hablando con el banco. No retire su tarjeta.' : 'Acerque, inserte o deslice su tarjeta en el lector.'}</p>
        {k.phase.value === 'llamada' && <p class="cobro-privado"><Shield size="5cqw" />El asesor no ve su tarjeta ni su clave.</p>}
        {!busy && !tapped && <button class="opcion" onClick={() => k.cancelPayment()}>No pagar ahora{left <= 30 && <small class="cifra">{left} s</small>}</button>}
      </div>
      <div class="lector">
        <div class="lector-pantalla">
          <span class="cifra" style={{ '--letras': formatMoney(pay.amountCents).length }}>{formatMoney(pay.amountCents)}</span>
          <small>{busy ? 'Un momento' : 'Acerque la tarjeta'}</small>
          {busy ? <span class="puntos"><i /><i /><i /></span> : <Contactless size="9cqw" />}
        </div>
        <div class="lector-teclas" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</div>
        {sim && (
          <button class="tarjeta" disabled={busy || tapped} onClick={() => tap('aprobada')} aria-label="Simular pago con tarjeta">
            <Signal solid class="tarjeta-ondas" /><i /><span>{busy || tapped ? 'Tarjeta de prueba' : 'Toque para simular el pago'}</span>
          </button>
        )}
      </div>
      {sim && !busy && !tapped && <p class="simulado">Lector simulado. No se cobra dinero real. <button class="enlace" onClick={() => tap('rechazada')}>Probar un rechazo</button></p>}
    </div>
  );
}

/** En su propio teléfono no hay lector: se paga con la billetera que ya trae. */
function Wallets({ k, pay }: { k: Kiosk; pay: KioskPayment }) {
  const [with_, setWith] = useState<Method | null>(null);
  const reader = k.pinpad.value;
  const busy = pay.state === 'procesando';
  const tap = (m: Method, ok = true) => {
    if (reader?.kind === 'simulado' && reader.tap(ok ? 'aprobada' : 'rechazada', { brand: METHODS[m].brand, last4: TEST_LAST4 })) setWith(m);
  };
  return (
    <div class="cobro cobro-app" data-paso={busy ? 'banco' : with_ ? 'tarjeta' : 'espera'}>
      <p class="cobro-que">{k.paymentFor.value}{pay.customerName && <> de <strong>{pay.customerName}</strong></>}</p>
      <p class="cobro-monto cifra" style={{ '--letras': formatMoney(pay.amountCents).length }}>{formatMoney(pay.amountCents)}</p>
      {busy || with_ ? (
        <p class="cobro-paso" role="status"><span class="puntos"><i /><i /><i /></span>{busy ? 'Hablando con el banco' : 'Aquí su teléfono le pide la cara o la huella'}</p>
      ) : (
        <>
          <div class="billeteras">
            {WALLETS.map((m) => <button key={m} class="billetera" aria-label={`Pagar con ${METHODS[m].name}`} onClick={() => tap(m)}><small>Pagar con</small>{METHODS[m].name}</button>)}
            <button class="opcion" onClick={() => tap('tarjeta')}>Tarjeta de prueba</button>
            <button class="opcion" onClick={() => k.cancelPayment()}>No pagar ahora</button>
          </div>
          {k.phase.value === 'llamada' && <p class="cobro-privado"><Shield size="5cqw" />El asesor no ve su tarjeta.</p>}
          <p class="simulado">Pago simulado. No se cobra dinero real. <button class="enlace" onClick={() => tap(WALLETS[0]!, false)}>Probar un rechazo</button></p>
        </>
      )}
    </div>
  );
}

function Approved({ k, pay }: { k: Kiosk; pay: KioskPayment }) {
  const [qr, setQr] = useState('');
  const link = useComputed(() => {
    const say = k.say.value;
    void say;
    return buildReceipt(k, pay);
  });
  useEffect(() => {
    void QRCode.toString(link.value, { type: 'svg', margin: 0, errorCorrectionLevel: 'L', color: { dark: '#0b1b5e', light: '#0000' } }).then(setQr).catch(() => setQr(''));
  }, [link.value]);
  return (
    <div class="aprobado" role="status">
      <Party />
      <div>
        <p class="aprobado-titulo"><span class="aprobado-sello"><Check size="7.6cqw" /></span>Pago aprobado</p>
        <p class="aprobado-monto cifra" style={{ '--letras': formatMoney(pay.amountCents).length }}>{formatMoney(pay.amountCents)}</p>
        {pay.serviceActive && <p class="aprobado-red"><Wifi size="5.2cqw" />Internet activo</p>}
        <p class="aprobado-detalle">{[[pay.brand, pay.last4 && `•••• ${pay.last4}`].filter(Boolean).join(' '), pay.authCode && `Autorización ${pay.authCode}`].filter(Boolean).map((t) => <span key={t}>{t}</span>)}{pay.simulated && <b>Pago simulado</b>}</p>
      </div>
      {APP && <a class="aprobado-recibo" href={link.value} target="_blank" rel="noopener"><Receipt size="8cqw" />Ver mi recibo</a>}
      {qr && !APP && (
        <figure class="aprobado-qr" data-enlace={link.value}>
          {/* SVG generado aquí mismo a partir de nuestra propia dirección */}
          <span dangerouslySetInnerHTML={{ __html: qr }} />
          <figcaption>Su recibo</figcaption>
        </figure>
      )}
    </div>
  );
}

/** Una fiesta sobria: papelitos que salen del sello una sola vez y caen donde no hay letra. En cqw; `y` negativa es desde abajo. */
const PAPERS: [x: number, y: number, turn: number][] = [
  [25, 1.4, 70], [34, 1.2, -75], [43, 1.8, 60], [51, 5.6, 10], [57.5, 2.8, -20], [63, 5.2, 45], [70, 2.4, 80], [76, 5.4, -50], [81.5, 3, 15], [85, 8, -10],
  [3, 5, 30], [2.4, 26, -40], [85.4, 24, 70], [85, 41, -30], [55, -3.4, 30], [60.5, -6, -25], [66, -3, 75], [72, -5.8, 5], [78, -3.2, -60], [84, -6, 40], [48, -5.6, -15],
];
const Party = () => (
  <span class="papelitos" aria-hidden="true">
    {PAPERS.map(([x, y, turn], i) => (
      <i key={i} style={{ '--x': `${x}cqw`, '--y': `${Math.abs(y)}cqw`, '--gira': `${turn}deg`, '--n': i % 6, left: `${x}cqw`, [y < 0 ? 'bottom' : 'top']: `${Math.abs(y)}cqw` }} />
    ))}
  </span>
);

function buildReceipt(k: Kiosk, pay: KioskPayment): string {
  if (!IS_LOCAL && pay.receiptKey) return remoteReceiptUrl(pay.id, pay.receiptKey);
  const periods = pay.invoiceIds.map((id) => id.replace(/^.*-(\d{4})(\d{2})$/, '$1-$2'));
  const v = k.say.value?.view;
  const name = pay.customerName ?? (v?.kind === 'cuenta' ? v.account.displayName : `Cliente ${pay.customerCode.slice(0, CODE_LENGTH)}`);
  return receiptUrl(
    {
      company: k.company.value.name, amountCents: pay.amountCents, currency: 'HNL', authCode: pay.authCode ?? '', brand: pay.brand ?? '', last4: pay.last4 ?? '',
      decidedAt: pay.decidedAt ?? k.now(), customer: { code: pay.customerCode, displayName: name }, periods, simulated: pay.simulated,
    },
    location.origin,
  );
}
