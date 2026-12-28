import '../styles/base.css';
import './totem.css';
import { render, type ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { localTime, packFiles, type HumanPack, type KioskInfo } from '@ventanilla/core';
import { api_, ApiError, APP, BASE, IS_LOCAL, ON_PHONE, SOLO } from '../lib/config.ts';
import { keepFresh } from '../lib/fresco.ts';
import { keepOffline } from '../lib/sin-red.ts';
import { linkKioskLocal, linkKioskRemote } from '../lib/link.ts';
import { demoClock, demoNow } from '../lib/local-hub.ts';
import { appKey } from '../pagar/llaves.ts';
import { BRIDGE_HELP, BridgePinpad, loadBridgeConfig, saveBridgeConfig } from '../pinpad/driver.ts';
import { Settings } from '../ui/icons.tsx';
import { Logo } from '../ui/logo.tsx';
import { warmEyes } from './eyes.ts';
import { warmUp } from './grabada.ts';
import { Kiosk } from './kiosk.ts';
import { Signal, Sky, skyVars } from './scene.tsx';
import { DemoBand, Motto, Screen } from './screen.tsx';

const KEY = 'ventanilla.totem';
const q = new URLSearchParams(location.search);
if (q.get('marco') === '0') document.body.classList.add('sin-marco');

const DEMO: KioskInfo = { id: 'demo-santa-rosa', name: 'Tótem de Santa Rosa', place: 'Oficina de Santa Rosa de Copán' };

interface Paired {
  token: string;
  kiosk: KioskInfo;
}
/** En la app nadie lo vincula: usa la llave que ya tiene el teléfono del cliente. */
const saved = (): Paired | null => {
  if (APP) {
    const k = appKey();
    return k && { token: k.token, kiosk: { id: 'app', name: 'App', place: k.name } };
  }
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Paired | null;
  } catch {
    return null;
  }
};

function boot(p: Paired | null): Kiosk {
  const k = new Kiosk({ link: p ? linkKioskRemote(p.token) : linkKioskLocal(DEMO), token: p?.token ?? null, muted: q.has('silencio') });
  if (SOLO && demoClock() === 'dia') {
    void import('./asesor-simulado.ts')
      .then(({ SimulatedAdviser }) => (k.adviser.value = new SimulatedAdviser(k)))
      .catch((e: unknown) => console.warn('[demo] sin asesor simulado; Lucía atiende sola', e));
  }
  return k;
}
/** Ya se tocó el botón: desde ahí la página no se recarga sola. */
let started = false;
keepFresh(() => !started);
keepOffline();
// Lo primero que va a decir, listo antes de que toquen el botón.
if (IS_LOCAL) void warmUp(demoClock() === 'noche' ? 'Buenas noches' : 'Buenas');
// Y con qué verle, cuando lo de la pantalla ya bajó.
if (ON_PHONE) setTimeout(() => void (started || warmEyes().catch(() => undefined)), 2500);

/** Antes de atender: el mismo cielo de la espera. Todas las oficinas están en Honduras. */
function Start({ children }: { children: ComponentChildren }) {
  return (
    <main class="escenario" data-fase="reposo" style={skyVars(localTime(IS_LOCAL ? demoNow() : Date.now(), 'America/Tegucigalpa').hour)}>
      <div class="encendido"><Sky />{children}</div>
      {IS_LOCAL && <DemoBand />}
    </main>
  );
}
/** Quien va a atender, en el mismo lugar donde aparece ya encendido: al tocar el botón solo cambian las palabras. */
function Face({ token }: { token: string | null }) {
  const [face, setFace] = useState<{ src: string; pack?: HumanPack } | null>(null);
  useEffect(() => {
    const gone = new AbortController();
    let mine = '';
    void (async () => {
      const { chooseAvatar } = await import('../avatar/index.ts');
      const who = await chooseAvatar(token);
      if (typeof who === 'string') return { src: `${import.meta.env.BASE_URL}avatar/lucia-poster.webp` };
      mine = URL.createObjectURL(await who.load(who.pack.poster, gone.signal));
      // Lo demás se va bajando mientras tanto: al tocar el botón ya puede hablar.
      for (const f of packFiles(who.pack)) void who.load(f, gone.signal).catch(() => undefined);
      return { src: mine, pack: who.pack };
    })()
      .then((f) => (gone.signal.aborted ? URL.revokeObjectURL(mine) : setFace(f)))
      // Sin retrato queda el círculo con sus ondas; el botón funciona igual.
      .catch(() => undefined);
    return () => {
      gone.abort();
      URL.revokeObjectURL(mine);
    };
  }, [token]);
  const p = face?.pack;
  return (
    <>
      <div class="ventana">
        {face && (p
          ? <img class="retrato" src={face.src} alt="" style={{ '--ojos': p.eyes[0] / p.width, '--corona': (p.face[1] - p.face[3] * 0.48) / p.height, '--forma': p.width / p.height }} />
          : <div class="avatar" data-quien="3d"><img src={face.src} alt="" /></div>)}
      </div>
      <Signal class="senal" />
    </>
  );
}
const Power = () => (
  <svg viewBox="0 0 24 24" style={{ width: '1.25em' }} fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
    <path d="M12 3v8M6.6 6.6a7.6 7.6 0 1 0 10.8 0" />
  </svg>
);

function App() {
  const [paired, setPaired] = useState<Paired | null>(saved);
  const [kiosk, setKiosk] = useState<Kiosk | null>(null);
  const [settings, setSettings] = useState(q.has('ajustes'));

  if (APP && !paired) return <Reenter />;
  if (!IS_LOCAL && !paired) {
    return (
      <Pair
        onDone={(p) => {
          localStorage.setItem(KEY, JSON.stringify(p));
          setPaired(p);
        }}
      />
    );
  }
  if (settings) return <ReaderSettings onDone={() => setSettings(false)} />;
  if (!kiosk) {
    const on = () => {
      const k = boot(IS_LOCAL ? null : paired);
      started = true;
      window.despedirse = () => k.leave();
      setKiosk(k);
      void k.powerOn();
      if (IS_LOCAL) void warmUp();
    };
    // Un tótem ya vinculado arranca solo tras un corte de luz (Chrome en modo quiosco lo permite).
    if (!IS_LOCAL && q.has('auto')) queueMicrotask(on);
    return (
      <Start>
        <Motto />
        <Face token={paired?.token ?? null} />
        <div class="encender-texto">
          {ON_PHONE ? (
            <>
              <h1>{q.has('persona') ? <>Le comunico con <b>una persona</b></> : <>Hola, soy <b>Lucía</b></>}</h1>
              <button class="encender" onClick={on}>Empezar</button>
              <p><b>Suba el volumen</b> y permita la cámara y el micrófono: así le {q.has('persona') ? 'ven y le escuchan' : 'veo y le escucho'}. No se guarda nada.{SOLO && demoClock() === 'noche' && ' De noche atiendo yo sola.'}</p>
            </>
          ) : (
            <>
              <h1>Esta es su <b>ventanilla</b></h1>
              <button class="encender" onClick={on}><Power />Encender</button>
              <p>Pediremos permiso para la cámara y el micrófono. La cámara solo nota si hay alguien; el video sale de aquí solo durante una llamada.</p>
            </>
          )}
          {!IS_LOCAL && !APP && <p class="nota">{paired?.kiosk.name}, {paired?.kiosk.place}</p>}
        </div>
        {!IS_LOCAL && !APP && <button class="instalar" aria-label="Lector de tarjetas" title="Lector de tarjetas" onClick={() => setSettings(true)}><Settings size="55%" /></button>}
      </Start>
    );
  }
  if (kiosk.status.value === 'no_autorizado') {
    if (APP) return <Reenter />;
    return (
      <Pair
        note="Este tótem fue desvinculado. Pida un código nuevo a su supervisor."
        onDone={(p) => {
          localStorage.setItem(KEY, JSON.stringify(p));
          location.reload();
        }}
      />
    );
  }
  if (kiosk.status.value === 'reemplazado') {
    return (
      <Start>
        <div class="encendido-hoja">
          <Logo alto="17cqw" tone="claro" />
          <section class="ficha">
            <h1>{APP ? 'La app' : 'Este tótem'} se abrió en <b>otra pantalla</b></h1>
            <p>Solo una puede atender a la vez.</p>
            <button class="opcion primary" onClick={() => location.reload()}>Usar esta pantalla</button>
          </section>
        </div>
      </Start>
    );
  }
  return <Screen k={kiosk} />;
}

/** La llave del teléfono ya no sirve: se vuelve a la app, que la pide de nuevo. */
const Reenter = () => (
  <Start>
    <div class="encendido-hoja">
      <Logo alto="17cqw" tone="claro" />
      <section class="ficha">
        <h1>Compruebe otra vez que <b>es usted</b></h1>
        <p>Por seguridad, su sesión en este teléfono terminó.</p>
        <a class="opcion primary" href={`${BASE}pagar/`} target="_top">Entrar a la app</a>
      </section>
    </div>
  </Start>
);

/** Para quien instala: conecta esta pantalla con el programa del lector que corre en el mismo equipo. */
function ReaderSettings({ onDone }: { onDone(): void }) {
  const now = loadBridgeConfig();
  const [port, setPort] = useState(String(now?.port ?? 47611));
  const [token, setToken] = useState(now?.token ?? '');
  const [reader, setReader] = useState<BridgePinpad | null>(null);
  const n = Number(port);
  const ok = Number.isInteger(n) && n > 0 && n < 65536 && token.trim().length > 0;
  const problem = reader?.problem.value;
  const ready = reader?.status.value === 'listo' || reader?.status.value === 'ocupado';
  const go = (e: Event) => {
    e.preventDefault();
    const c = { port: n, token: token.trim() };
    saveBridgeConfig(c);
    reader?.dispose();
    const next = new BridgePinpad(c);
    // Va dentro del toque para que Chrome pueda mostrar su permiso.
    next.requestAccess();
    setReader(next);
  };
  return (
    <Start>
      <div class="encendido-hoja">
        <Logo alto="17cqw" tone="claro" />
        <form class="ficha" onSubmit={go}>
          <h1>Lector de <b>tarjetas</b></h1>
          <p>El programa del lector corre en este mismo equipo. Al instalarlo muestra un puerto y una clave.</p>
          <label class="ajuste"><span>Puerto</span><input class="cifra" inputMode="numeric" value={port} onInput={(e) => setPort(e.currentTarget.value.replace(/\D/g, ''))} maxLength={5} autocomplete="off" /></label>
          <label class="ajuste"><span>Clave de la pantalla</span><input type="password" value={token} onInput={(e) => setToken(e.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
          <p class={ready ? 'lector-listo' : problem ? 'fallo' : 'nota'} role="status">
            {ready ? 'El lector contestó. Ya puede cobrar.' : problem ? BRIDGE_HELP[problem] : reader ? 'Buscando el lector…' : 'Nada de esto sale de este equipo.'}
          </p>
          <button class="opcion primary" disabled={!ok}>Conectar el lector</button>
          <button type="button" class="enlace" onClick={() => { reader?.dispose(); onDone(); }}>{ready ? 'Listo' : 'Volver'}</button>
        </form>
      </div>
    </Start>
  );
}

function Pair({ onDone, note }: { onDone(p: Paired): void; note?: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(note ?? '');
  const clean = code.replace(/[^a-z0-9]/gi, '').toUpperCase();
  const go = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onDone(await api_<Paired>('/api/totems/vincular', { body: { code: clean } }));
    } catch (x) {
      setError(x instanceof ApiError ? x.message : 'No hay conexión con el servidor. Revise el cable de red e intente de nuevo.');
      setBusy(false);
    }
  };
  return (
    <Start>
      <div class="encendido-hoja">
        <Logo alto="17cqw" tone="claro" />
        <form class="ficha" onSubmit={(e) => void go(e)}>
          <h1>Vincular este <b>tótem</b></h1>
          <p>En la consola del asesor, una supervisora crea el tótem y recibe un código de 8 caracteres.</p>
          <label>
            <span class="oculto">Código para vincular</span>
            <input value={code} onInput={(e) => setCode(e.currentTarget.value)} maxLength={9} autocomplete="off" autocapitalize="characters" spellcheck={false} placeholder="Por ejemplo: ABCD-2345" />
          </label>
          {error && <p class="fallo" role="alert">{error}</p>}
          <button class="opcion primary" disabled={busy || clean.length !== 8}>{busy ? 'Vinculando…' : 'Vincular'}</button>
        </form>
      </div>
    </Start>
  );
}

render(<App />, document.getElementById('app')!);
