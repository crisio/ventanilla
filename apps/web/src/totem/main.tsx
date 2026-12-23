import '../styles/base.css';
import './totem.css';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { KioskInfo } from '@ventanilla/core';
import { api_, ApiError, IS_LOCAL } from '../lib/config.ts';
import { linkKioskLocal, linkKioskRemote } from '../lib/link.ts';
import { BRIDGE_HELP, BridgePinpad, loadBridgeConfig, saveBridgeConfig } from '../pinpad/driver.ts';
import { Logo } from '../ui/logo.tsx';
import { Kiosk } from './kiosk.ts';
import { Screen } from './screen.tsx';

const KEY = 'ventanilla.totem';
const q = new URLSearchParams(location.search);
if (q.get('marco') === '0') document.body.classList.add('sin-marco');

const DEMO: KioskInfo = { id: 'demo-santa-rosa', name: 'Tótem de Santa Rosa', place: 'Oficina de Santa Rosa de Copán' };

interface Paired {
  token: string;
  kiosk: KioskInfo;
}
const saved = (): Paired | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Paired | null;
  } catch {
    return null;
  }
};

function boot(p: Paired | null): Kiosk {
  return new Kiosk({ link: p ? linkKioskRemote(p.token) : linkKioskLocal(DEMO), token: p?.token ?? null, muted: q.has('silencio') });
}

function App() {
  const [paired, setPaired] = useState<Paired | null>(saved);
  const [kiosk, setKiosk] = useState<Kiosk | null>(null);
  const [settings, setSettings] = useState(q.has('ajustes'));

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
      setKiosk(k);
      void k.powerOn();
    };
    // Un tótem ya vinculado arranca solo tras un corte de luz (Chrome en modo quiosco lo permite).
    if (!IS_LOCAL && q.has('auto')) queueMicrotask(on);
    return (
      <main class="escenario">
        <section class="encendido">
          <Logo alto="13cqw" tone="claro" />
          <h1>Encender la ventanilla</h1>
          <p>Vamos a pedir permiso para la cámara y el micrófono. La cámara solo nota si hay alguien enfrente; el video sale de aquí únicamente durante una llamada.</p>
          <button class="opcion primary" onClick={on}>Encender</button>
          <p class="nota">{IS_LOCAL ? 'Demostración: todo corre en este navegador, con clientes inventados.' : `${paired?.kiosk.name}, ${paired?.kiosk.place}`}</p>
          {!IS_LOCAL && <button class="enlace" onClick={() => setSettings(true)}>Ajustes del lector de tarjetas</button>}
        </section>
      </main>
    );
  }
  if (kiosk.status.value === 'no_autorizado') {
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
      <main class="escenario">
        <section class="encendido">
          <h1>Este tótem se abrió en otra pantalla</h1>
          <button class="opcion primary" onClick={() => location.reload()}>Usar esta pantalla</button>
        </section>
      </main>
    );
  }
  return <Screen k={kiosk} />;
}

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
    <main class="escenario">
      <form class="encendido" onSubmit={go}>
        <h1>Lector de tarjetas</h1>
        <p>El programa del lector corre en este mismo equipo. Al instalarlo muestra un puerto y una clave.</p>
        <label class="ajuste"><span>Puerto</span><input class="cifra" inputMode="numeric" value={port} onInput={(e) => setPort(e.currentTarget.value.replace(/\D/g, ''))} maxLength={5} autocomplete="off" /></label>
        <label class="ajuste"><span>Clave de la pantalla</span><input type="password" value={token} onInput={(e) => setToken(e.currentTarget.value)} autocomplete="off" spellcheck={false} /></label>
        <p class={ready ? 'lector-listo' : problem ? 'fallo' : 'nota'} role="status">
          {ready ? 'El lector contestó. Ya puede cobrar.' : problem ? BRIDGE_HELP[problem] : reader ? 'Buscando el lector…' : 'Nada de esto sale de este equipo.'}
        </p>
        <button class="opcion primary" disabled={!ok}>Conectar el lector</button>
        <button type="button" class="enlace" onClick={() => { reader?.dispose(); onDone(); }}>{ready ? 'Listo' : 'Volver'}</button>
      </form>
    </main>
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
    <main class="escenario">
      <form class="encendido" onSubmit={(e) => void go(e)}>
        <Logo alto="13cqw" tone="claro" />
        <h1>Vincular este tótem</h1>
        <p>En la consola del asesor, una supervisora crea el tótem y recibe un código de 8 caracteres.</p>
        <label>
          <span class="oculto">Código para vincular</span>
          <input value={code} onInput={(e) => setCode(e.currentTarget.value)} maxLength={9} autocomplete="off" autocapitalize="characters" spellcheck={false} placeholder="ABCD-2345" />
        </label>
        {error && <p class="fallo" role="alert">{error}</p>}
        <button class="opcion primary" disabled={busy || clean.length !== 8}>{busy ? 'Vinculando…' : 'Vincular'}</button>
      </form>
    </main>
  );
}

render(<App />, document.getElementById('app')!);
