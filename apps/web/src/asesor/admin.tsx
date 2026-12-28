import { signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren, TargetedSubmitEvent } from 'preact';
import { ApiError, api_, page } from '../lib/config.ts';
import { Alert, Card, Check, Phone, Refresh, Shield, WifiOff, X } from '../ui/icons.tsx';
import { Field } from './access.tsx';
import { Spinner, useNow } from './bits.tsx';
import { accessWords, AgentActions, closedWords, Face, InviteCard } from './enlace.tsx';
import { Problem, Remove, Sure } from './preguntas.tsx';
import { atelier, Atelier, Faces } from './rostro.tsx';
import { Dot, Fibers, Kiosk, kioskState } from './scene.tsx';
import { admin, type AgentRow, type Invite, type KioskRow, type Pairing, type Pending, type PendingKind, type Role, type Session, type VaultKey, words } from './session.ts';
import { clock, goalWords, money, NOT_CHARGED, ofPlace, unbroken, UNCONFIRMED, ZONE } from './words.ts';

/** El servidor manda los 200 más viejos de cada lista y, aparte, cuántos hay. */
type Counted = Pending & { total?: Record<PendingKind, number> };
const KINDS: PendingKind[] = ['llamadas', 'fallas', 'cobros'];
const hidden = (p: Counted, kind: PendingKind): number => Math.max(0, (p.total?.[kind] ?? 0) - p[kind].length);

const pending = signal<Counted | null>(null);
export const pendingCount = signal(0);

export async function refreshPending(token: string): Promise<void> {
  try {
    const p: Counted = await admin(token).pending();
    pending.value = p;
    pendingCount.value = KINDS.reduce((n, kind) => n + p[kind].length + hidden(p, kind), 0);
  } catch {
    // Es un contador; si falla se vuelve a pedir después.
  }
}

const when = (at: number): string => unbroken(new Intl.DateTimeFormat('es-HN', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at));

type Tab = 'pendientes' | 'totems' | 'rostro' | 'asesores' | 'llaves';
const TABS: [Tab, string][] = [['pendientes', 'Pendientes'], ['totems', 'Tótems'], ['rostro', 'Rostro'], ['asesores', 'Asesores'], ['llaves', 'Llaves']];

/** Por dónde se entra: el menú de siempre, o directo a agregar el primer tótem. */
export type AdminDoor = 'menu' | 'totem';

export function Admin({ s, door, onClose }: { s: Session; door: AdminDoor; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const boss = s.role === 'supervisor';
  const tab = useSignal<Tab>(door === 'totem' ? 'totems' : boss && atelier.peek() !== null ? 'rostro' : 'pendientes');
  /** Solo al llegar: si cambia de pestaña y vuelve, ve la lista. */
  const straight = useRef(door === 'totem');
  const studio = boss && tab.value === 'rostro' && atelier.value !== null;
  useEffect(() => ref.current?.showModal(), []);
  // En un teléfono angosto no caben todas, y se puede llegar a Llaves desde el taller.
  useEffect(() => ref.current?.querySelector(`#tab-${tab.value}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [tab.value]);
  return (
    <dialog ref={ref} class={`cajon ${studio ? 'cajon-taller' : ''}`} aria-label={studio ? 'Crear un rostro' : boss ? 'Administrar' : 'Pendientes'} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      {studio ? <Atelier s={s} onClose={() => ref.current?.close()} onKeys={() => { tab.value = 'llaves'; }} /> : <div class="cajon-caja">
        <header>
          <Fibers />
          <h1>{boss ? 'Administrar' : 'Pendientes'}</h1>
          <button type="button" class="boton boton-texto" onClick={() => ref.current?.close()}><X /><span>Cerrar</span></button>
        </header>
        {boss && (
          <div class="pestanas" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab.value === id} aria-controls="cajon-panel" onClick={() => { straight.current = false; tab.value = id; }}>
                {label}{id === 'pendientes' && pendingCount.value > 0 && <b class="cuenta-n">{pendingCount.value}</b>}
              </button>
            ))}
          </div>
        )}
        <div class="cajon-panel" id="cajon-panel" {...(boss ? { role: 'tabpanel', 'aria-labelledby': `tab-${tab.value}` } : {})}>
          {tab.value === 'pendientes' ? <PendingList s={s} /> : tab.value === 'totems' ? <Kiosks s={s} straight={straight.current} /> : tab.value === 'rostro' ? <Faces s={s} /> : tab.value === 'asesores' ? <Agents s={s} /> : <Vault s={s} />}
        </div>
      </div>}
    </dialog>
  );
}

/** Trae a la vista lo que acaba de salir: el botón que lo pidió puede estar muy lejos. */
function useSeen(what: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (what) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [what]);
  return ref;
}

/** Cómo salió lo que se pidió. */
const Answer = ({ error, done = null }: { error: string | null; done?: string | null }) => (
  <div class="enlace-respuesta" ref={useSeen(error ?? done)}>
    <Problem text={error} />
    <div role="status">{done && <p class="boveda-bien"><Check /> {done}</p>}</div>
  </div>
);

/* ───────── pendientes ───────── */

const More = ({ n }: { n: number }) => (n > 0 ? <p class="grupo-meta">Hay {n} más. {n === 1 ? 'Aparece' : 'Aparecen'} al resolver lo de esta lista.</p> : null);

function PendingList({ s }: { s: Session }) {
  const error = useSignal<string | null>(null);
  useEffect(() => void refreshPending(s.token), []);
  const p = pending.value;
  const done = async (kind: PendingKind, id: string, charged = false) => {
    error.value = null;
    try {
      await admin(s.token).resolve(kind, id, charged);
      await refreshPending(s.token);
    } catch (e) {
      error.value = words(e);
    }
  };
  if (!p) return <p class="hallazgos-nada"><Spinner /> Cargando los pendientes</p>;
  if (!pendingCount.value) return <div class="cajon-vacio"><Dot waves="no"><Check size="56%" /></Dot><h2>No hay nada pendiente</h2><p>Aquí aparecen quienes pidieron una llamada, las fallas reportadas y los cobros por revisar.</p></div>;
  return (
    <>
      <Answer error={error.value} />
      {p.llamadas.length > 0 && (
        <section class="grupo">
          <h2>Pidieron que les llamen</h2>
          <ul>
            {p.llamadas.map((c) => (
              <li key={c.id} class="renglon">
                <i class="renglon-marca"><Phone /></i>
                <div><a class="grupo-fono cifra" href={`tel:+504${c.phone}`}>{c.phone.replace(/^(\d{4})(\d{4})$/, '$1-$2')}</a><p>{goalWords(c.reason)}{c.customerCode ? `, código ${c.customerCode}` : ''}.</p><p class="grupo-meta">{c.kiosk.place || c.kiosk.name}, {when(c.at)}</p></div>
                <button type="button" class="boton" onClick={() => void done('llamadas', c.id)}>Ya le llamé</button>
              </li>
            ))}
          </ul>
          <More n={hidden(p, 'llamadas')} />
        </section>
      )}
      {p.fallas.length > 0 && (
        <section class="grupo">
          <h2>Fallas reportadas</h2>
          <ul>
            {p.fallas.map((f) => (
              <li key={f.id} class="renglon">
                <i class="renglon-marca"><WifiOff /></i>
                <div><b>{f.customerName ?? `Código ${f.customerCode}`}</b><p>Está al día y no tiene internet. Código {f.customerCode}.</p><p class="grupo-meta">{f.kiosk.place || f.kiosk.name}, {when(f.at)}</p></div>
                <button type="button" class="boton" onClick={() => void done('fallas', f.id)}>Ya se atendió</button>
              </li>
            ))}
          </ul>
          <More n={hidden(p, 'fallas')} />
        </section>
      )}
      {p.cobros.length > 0 && (
        <section class="grupo">
          <h2>Cobros por revisar</h2>
          <ul>
            {p.cobros.map((c) => (
              <li key={c.id} class="renglon">
                <i class="renglon-marca"><Card /></i>
                <div><b class="cifra">{money(c.amountCents)}</b><p>{c.state === 'aprobado' ? 'El banco cobró, pero la factura ya no estaba pendiente o la respuesta llegó tarde.' : UNCONFIRMED} Código {c.customerCode}{c.authCode ? `, autorización ${c.authCode}` : ''}.</p><p class="grupo-meta">{c.kiosk ? `${c.kiosk.place || c.kiosk.name}, ` : ''}{when(c.decidedAt ?? c.createdAt)}{c.simulated ? ' Simulado.' : ''}</p></div>
                {c.state === 'aprobado' ? <button type="button" class="boton" onClick={() => void done('cobros', c.id)}>Ya lo revisé</button> : (
                  <div class="grupo-botones">
                    {s.role === 'supervisor' && <Remove label="Sí se cobró" ask="¿El reporte del banco dice que sí se cobró? La factura queda pagada y el servicio se reactiva." yes="Sí, marcarla pagada" calmo onYes={() => void done('cobros', c.id, true)} />}
                    <Remove label="No se cobró" ask={NOT_CHARGED} yes="No se cobró" onYes={() => void done('cobros', c.id)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <More n={hidden(p, 'cobros')} />
        </section>
      )}
    </>
  );
}

/* ───────── tótems ───────── */

function Kiosks({ s, straight }: { s: Session; straight: boolean }) {
  const list = useSignal<KioskRow[] | null>(null);
  const error = useSignal<string | null>(null);
  const pairing = useSignal<(Pairing & { name: string }) | null>(null);
  const secret = useSignal<{ name: string; value: string } | null>(null);
  const adding = useSignal(false);
  /** El tótem que no se dejó quitar porque tiene un cobro abierto. */
  const charging = useSignal<string | null>(null);
  const f = useSignal({ name: '', place: '' });
  const code = useSeen(pairing.value);
  const reader = useSeen(secret.value);
  const api = admin(s.token);
  const status = new Map(s.desk.kiosks.value?.map((k) => [k.id, k]));
  const drawn = (k: KioskRow) => { const now = status.get(k.id); return now ? kioskState(now) : k.online ? 'solo' : 'apagado'; };
  const stateOf = (k: KioskRow): string => ((status.get(k.id)?.online ?? k.online) ? 'Conectado' : k.paired ? 'Sin conexión' : k.codeExpiresAt ? 'Esperando que escriban su código' : 'Falta vincularlo con un código');

  const attempt = async (fn: () => Promise<void>) => {
    error.value = null;
    try {
      await fn();
      list.value = await api.kiosks();
    } catch (e) {
      error.value = words(e);
    }
  };
  useEffect(() => {
    // Si ya hay uno esperando su código, primero se ve ese: quizás solo falta vincularlo.
    void attempt(async () => undefined).then(() => { if (straight && list.value?.length === 0) adding.value = true; });
  }, []);
  const add = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void attempt(async () => {
      const r = await api.addKiosk({ name: f.value.name.trim(), place: f.value.place.trim() });
      pairing.value = { code: r.code, expiresAt: r.expiresAt, name: `${r.kiosk.place}, ${r.kiosk.name}` };
      f.value = { name: '', place: '' };
      adding.value = false;
    });
  };

  const remove = (id: string, force = false) => attempt(async () => {
    charging.value = null;
    try {
      await (force ? api_(`/api/totems/${encodeURIComponent(id)}?forzar=1`, { token: s.token, method: 'DELETE' }) : api.removeKiosk(id));
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'cobro_en_curso')) throw e;
      charging.value = id;
    }
  });

  return (
    <>
      <Answer error={error.value} />
      {pairing.value && <div ref={code}><PairingCode s={s} pairing={pairing.value} onClose={() => { pairing.value = null; }} /></div>}
      {secret.value && (
        <section class="codigo" aria-label="Secreto del lector" ref={reader}>
          <Fibers />
          <h2>Lector de {secret.value.name}</h2>
          <p class="codigo-secreto">{secret.value.value}</p>
          <p>Péguelo en el programa del lector, en la computadora de ese tótem, cuando pida el secreto. Con él se firman los pagos. No lo guardamos a la vista: al cerrar este aviso ya no se puede volver a ver.</p>
          <button type="button" class="boton boton-claro" onClick={() => { secret.value = null; }}>Ya lo copié</button>
        </section>
      )}
      {!list.value && !error.value && <p class="hallazgos-nada"><Spinner /> Cargando los tótems</p>}
      {list.value?.length === 0 && !adding.value && <p class="cajon-nota">Todavía no hay tótems. Agregue el primero y le daremos un código para escribirlo en la pantalla del tótem.</p>}
      <ul class="grupo">
        {list.value?.map((k) => (
          <li key={k.id} class="renglon">
            <Kiosk state={drawn(k)} />
            <div><b>{k.place}</b><p>{k.name}. {stateOf(k)}.</p></div>
            {charging.value === k.id ? (
              <Sure ask={`El tótem ${ofPlace(k.place)} tiene un cobro en curso. Lo normal es esperar unos minutos. Si se lo robaron, quítelo ya: si alguien había puesto su tarjeta, ese cobro queda en Pendientes.`}
                yes="Quitarlo de todos modos" onYes={() => void remove(k.id, true)} onNo={() => { charging.value = null; }} />
            ) : <div class="grupo-botones">
              <button type="button" class="boton" onClick={() => void attempt(async () => { pairing.value = { ...(await api.pair(k.id)), name: `${k.place}, ${k.name}` }; })}>Dar código nuevo</button>
              <Remove label={k.bridge ? 'Cambiar secreto del lector' : 'Conectar lector'} ask={k.bridge ? '¿Crear otro secreto? El actual deja de servir y habrá que ponerlo en el lector.' : '¿Crear el secreto para firmar los pagos de este lector?'} yes="Sí, crearlo" calmo={!k.bridge} onYes={() => void attempt(async () => { secret.value = { name: k.place, value: await api.bridgeSecret(k.id) }; })} />
              <Remove label="Quitar" ask={`¿Quitar el tótem ${ofPlace(k.place)}? Se desconecta enseguida.`} yes="Sí, quitarlo" onYes={() => void remove(k.id)} />
            </div>}
          </li>
        ))}
      </ul>
      {adding.value ? (
        <form class="cajon-forma" onSubmit={add}>
          <h2>Agregar un tótem</h2>
          <Field label="Lugar" value={f.value.place} onInput={(place) => { f.value = { ...f.value, place }; }} maxLength={60} placeholder="Santa Rosa de Copán" autofocus hint="Así aparece cuando alguien espera." />
          <Field label="Nombre" value={f.value.name} onInput={(name) => { f.value = { ...f.value, name }; }} maxLength={40} placeholder="Tótem de la entrada" />
          <div class="grupo-botones"><button class="boton boton-principal">Agregar y ver el código</button><button type="button" class="boton" onClick={() => { adding.value = false; }}>Cancelar</button></div>
        </form>
      ) : <button type="button" class="boton boton-principal" onClick={() => { adding.value = true; }}>Agregar un tótem</button>}
    </>
  );
}

function PairingCode({ s, pairing, onClose }: { s: Session; pairing: Pairing & { name: string }; onClose(): void }) {
  const now = useNow(s.desk);
  const left = pairing.expiresAt - now;
  const code = pairing.code.replace(/[^A-Za-z0-9]/g, '');
  return (
    <section class="codigo" aria-label={`Código para ${pairing.name}`}>
      <Fibers />
      <h2>{pairing.name}</h2>
      {left > 0 ? (
        <>
          <p class="codigo-n cifra" aria-label={[...code].join(' ')}><span>{code.slice(0, 4)}</span><span>{code.slice(4)}</span></p>
          <p>En la pantalla del tótem abra <b>{location.host}{page('totem/')}</b> y escriba este código. Sirve una sola vez y vence en <b class="cifra">{clock(left)}</b>.</p>
          <p>Si ese tótem ya estaba conectado en otro equipo, el anterior se desconecta.</p>
        </>
      ) : <p>Este código ya venció. Pida uno nuevo en la lista.</p>}
      <button type="button" class="boton boton-claro" onClick={onClose}>Listo</button>
    </section>
  );
}

/* ───────── asesores ───────── */

function Agents({ s }: { s: Session }) {
  const list = useSignal<AgentRow[] | null>(null);
  const error = useSignal<string | null>(null);
  /** Dónde se tocó: la fila de alguien o el formulario. Ahí mismo se contesta, porque la lista puede ser larga. */
  const at = useSignal<string | null>(null);
  const adding = useSignal(false);
  const busy = useSignal(false);
  const made = useSignal<{ id: string; name: string; invite: Invite } | null>(null);
  const closed = useSignal<string | null>(null);
  const blank = { name: '', title: 'Asesor', user: '', role: 'asesor' as Role };
  const f = useSignal(blank);
  const api = admin(s.token);
  const attempt = async (where: string | null, fn: () => Promise<void>) => {
    at.value = where;
    error.value = null;
    closed.value = null;
    try {
      await fn();
      list.value = await api.agents();
    } catch (e) {
      error.value = words(e);
    }
  };
  useEffect(() => void attempt(null, async () => undefined), []);
  const set = (p: Partial<typeof f.value>) => { f.value = { ...f.value, ...p }; };
  const add = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy.value) return;
    busy.value = true;
    void attempt('forma', async () => {
      const v = f.value;
      const agent = await api.addAgent({ user: v.user.trim().toLowerCase(), name: v.name.trim(), title: v.title.trim(), role: v.role });
      // Ya existe: si el enlace falla, se le hace otro desde la lista.
      f.value = blank;
      adding.value = false;
      at.value = null;
      list.value = await api.agents();
      await newInvite(agent, false);
    }).finally(() => { busy.value = false; });
  };
  /** El enlace que está a la vista deja de servir. */
  const drop = (id: string) => { if (made.value?.id === id) made.value = null; };
  const newInvite = async (a: { id: string; name: string }, always: boolean) => {
    drop(a.id);
    made.value = { id: a.id, name: a.name, invite: await api.invite(a.id, always) };
  };
  const v = f.value;
  const me = s.desk.operator.id;
  const answer = <Answer error={error.value} done={closed.value} />;
  return (
    <>
      {at.value === null && answer}
      {made.value && <InviteCard key={made.value.invite.token} name={made.value.name} mine={made.value.id === me} invite={made.value.invite} onClose={() => { made.value = null; }} />}
      {!list.value && !error.value && <p class="hallazgos-nada"><Spinner /> Cargando los asesores</p>}
      <ul class="grupo">
        {list.value?.map((a) => (
          <li key={a.user} class="renglon">
            <Face name={a.name} on={a.devices > 0} />
            <div><b>{a.name}</b>{a.id === me && ' (usted)'}<p>{a.title}. Usuario {a.user}{a.role === 'supervisor' ? ', supervisa' : ''}.</p><p class="grupo-meta">{accessWords(a)}</p></div>
            <AgentActions a={a} mine={a.id === me} onInvite={(always) => void attempt(a.id, () => newInvite(a, always))}
              onClose={() => void attempt(a.id, async () => { drop(a.id); closed.value = closedWords(a, await api.closeDevices(a.id), a.id === me); })}
              onRemove={() => void attempt(a.id, async () => { drop(a.id); await api.removeAgent(a.id); })} />
            {at.value === a.id && answer}
          </li>
        ))}
      </ul>
      {adding.value ? (
        <form class="cajon-forma" onSubmit={add}>
          <h2>Agregar un asesor</h2>
          <div class="campos-2">
            <Field label="Nombre y apellido" value={v.name} onInput={(name) => set({ name })} maxLength={40} autocomplete="off" autofocus />
            <Field label="Puesto" value={v.title} onInput={(title) => set({ title })} maxLength={30} autocomplete="off" hint="Lo ve el cliente." />
          </div>
          <div class="campos-2">
            <Field label="Usuario o correo" value={v.user} onInput={(user) => set({ user })} maxLength={60} autocomplete="off" spellcheck={false} />
            <div class="campo"><label for="rol">Puede</label><select id="rol" value={v.role} onChange={(e) => set({ role: e.currentTarget.value as Role })}><option value="asesor">Atender clientes</option><option value="supervisor">Atender y administrar</option></select></div>
          </div>
          <p class="campo-nota">Entra con un enlace, sin contraseña. Se lo damos enseguida para que usted se lo mande.</p>
          {at.value === 'forma' && answer}
          <div class="grupo-botones"><button class="boton boton-principal" aria-disabled={busy.value}>{busy.value ? <><Spinner /> Creando el enlace</> : 'Agregar y ver su enlace'}</button><button type="button" class="boton" onClick={() => { adding.value = false; }}>Cancelar</button></div>
        </form>
      ) : <button type="button" class="boton boton-principal" onClick={() => { adding.value = true; }}>Agregar un asesor</button>}
    </>
  );
}

/* ───────── llaves ───────── */

interface KeyKind {
  title: string;
  why: string;
  none: string;
  write: string;
  /** Quién la comprueba. */
  who: string;
  works: string;
  drop: string;
  how: ComponentChildren;
  /** Lo que se escribe, en orden. */
  fields: { label: string; hint?: string; masked?: true }[];
  save(typed: string[]): Promise<VaultKey>;
  /** Probarla. Si hace falta decir con qué, `trial` lo pregunta antes. */
  test(on: string): Promise<unknown>;
  trial?: { title: string; note: string; label: string; send: string; sending: string; sent(on: string): string };
  remove(): Promise<VaultKey>;
  read(): Promise<VaultKey>;
}

function Vault({ s }: { s: Session }) {
  const keys = useSignal<{ turn: VaultKey; sms?: VaultKey; higgsfield?: VaultKey } | null>(null);
  const error = useSignal<string | null>(null);
  const api = admin(s.token);
  const load = () => {
    error.value = null;
    api.vault().then((v) => { keys.value = v; }, (e: unknown) => { error.value = words(e); });
  };
  useEffect(load, []);
  const k = keys.value;
  return (
    <>
      <div class="boveda-nota">
        <Shield size={32} />
        <p><b>Lo que guarde aquí nadie lo puede volver a ver, ni usted.</b> Queda cifrado en el servidor. Se puede probar, cambiar o borrar.</p>
      </div>
      <Problem text={error.value} />
      {!k && (error.value ? <button type="button" class="boton" onClick={load}><Refresh /> Intentar otra vez</button> : <p class="hallazgos-nada"><Spinner /> Abriendo la bóveda</p>)}
      {k && <VaultCard first={k.turn} kind={{
        title: 'Videollamadas en redes cerradas',
        why: 'Algunas redes de oficina no dejan pasar el video directo. Con esta llave, llamada TURN, pasa por Cloudflare. Sin ella, la llamada conecta en la mayoría de las redes, pero no en todas.',
        none: 'Todavía no hay llave',
        write: 'Escribir la llave',
        who: 'Cloudflare',
        works: 'Cloudflare la aceptó. Ya se usa en la próxima llamada.',
        drop: '¿Borrar esta llave? Las llamadas en redes cerradas pueden dejar de conectar.',
        how: <>En el panel de Cloudflare abra <b>Realtime</b>, luego <b>TURN Server</b>, y cree uno. Ahí salen los dos datos; el segundo se muestra una sola vez.</>,
        fields: [{ label: 'Identificador', hint: 'En Cloudflare se llama Turn Token ID.' }, { label: 'Llave', hint: 'En Cloudflare se llama API Token.', masked: true }],
        save: ([id = '', token = '']) => api.saveTurnKey({ id, token }),
        test: api.testTurnKey,
        remove: api.dropTurnKey,
        read: async () => (await api.vault()).turn,
      }} />}
      {k?.sms && <VaultCard first={k.sms} kind={{
        title: 'Código por SMS para entrar a la app',
        why: 'Con esta llave, Twilio le manda al cliente el código que comprueba que es él, al teléfono que ustedes ya tienen anotado. Sin ella, en la app solo entran los clientes de prueba. Cada mensaje cuesta.',
        none: 'Falta la de Twilio',
        write: 'Agregar la de Twilio',
        who: 'Twilio',
        works: 'Twilio la aceptó. Toque «Probar» para mandarse un mensaje.',
        drop: '¿Borrar la llave de Twilio? Los teléfonos que ya entraron siguen adentro, pero no podrá entrar nadie nuevo.',
        how: <>En Twilio abra <b>Verify</b>, luego <b>Services</b>, y cree uno con el nombre de la empresa: es el que sale en el mensaje. Deje el código en 6 números y active SMS. Después, en <b>API keys</b>, cree una llave de tipo <b>Standard</b>.</>,
        fields: [{ label: 'Service SID', hint: 'El del servicio de Verify. Empieza con VA.' }, { label: 'API Key SID', hint: 'Empieza con SK.' }, { label: 'API Key Secret', hint: 'Se muestra una sola vez.', masked: true }],
        save: ([service = '', id = '', secret = '']) => api.saveSmsKey({ service, id, secret }),
        test: api.testSmsKey,
        trial: { title: 'Mandar un mensaje de prueba', note: 'Es un SMS de verdad y se cobra. Con una cuenta de prueba de Twilio, solo llega a los teléfonos que verificó ahí.', label: 'Celular de Honduras', send: 'Mandar', sending: 'Mandando', sent: (to) => `Twilio lo mandó al ${to}. Debe llegar en unos segundos.` },
        remove: api.dropSmsKey,
        read: async () => (await api.vault()).sms!,
      }} />}
      {k?.higgsfield && <VaultCard first={k.higgsfield} kind={{
        title: 'Rostros realistas',
        why: 'Con esta llave, Higgsfield hace los retratos y las fotos de un rostro realista. La API tiene su propio saldo en dólares, aparte de la suscripción de higgsfield.ai. Sin ella puede hacerlas a mano y subirlas.',
        none: 'Falta la de Higgsfield',
        write: 'Agregar la de Higgsfield',
        who: 'Higgsfield',
        works: 'Higgsfield la aceptó. Ya puede crear un rostro.',
        drop: '¿Borrar la llave de Higgsfield? Los rostros ya hechos siguen funcionando, pero no se podrán pedir fotos desde aquí.',
        how: <>Entre a <b>cloud.higgsfield.ai</b>, abra las llaves de la API y cree una. Ahí salen los dos datos; el segundo se muestra una sola vez.</>,
        fields: [{ label: 'Key ID' }, { label: 'Key Secret', masked: true }],
        save: ([id = '', secret = '']) => api.saveHiggsfieldKey({ id, secret }),
        test: api.testHiggsfieldKey,
        remove: api.dropHiggsfieldKey,
        read: async () => (await api.vault()).higgsfield!,
      }} />}
    </>
  );
}

function VaultCard({ first, kind }: { first: VaultKey; kind: KeyKind }) {
  const key = useSignal(first);
  const error = useSignal<string | null>(null);
  /** Lo que se está esperando de quien la comprueba, o cómo salió la prueba. */
  const busy = useSignal<'guardar' | 'probar' | 'borrar' | null>(null);
  const works = useSignal('');
  const open = useSignal<'escribir' | 'probar' | null>(null);
  const f = useSignal<string[]>([]);
  const attempt = async (what: 'guardar' | 'probar' | 'borrar', fn: () => Promise<void>) => {
    if (busy.value) return;
    error.value = null;
    works.value = '';
    busy.value = what;
    try {
      await fn();
    } catch (e) {
      error.value = words(e);
      // 404: otra persona la borró. La pantalla no puede seguir diciendo que hay una.
      if (e instanceof ApiError && e.status === 404) key.value = await kind.read().catch(() => key.value);
    } finally {
      busy.value = null;
    }
  };
  const close = () => {
    // Ya salió para el servidor: decir que se canceló sería mentira.
    if (busy.value) return;
    clear();
  };
  const clear = () => {
    open.value = null;
    error.value = null;
    f.value = [];
  };
  const show = (what: 'escribir' | 'probar') => {
    clear();
    works.value = '';
    open.value = what;
  };
  const type = (i: number) => (v: string) => { f.value = Object.assign([...f.value], { [i]: v }); };
  const save = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void attempt('guardar', async () => {
      key.value = await kind.save(f.value.map((v) => v.trim()));
      works.value = kind.works;
      clear();
    });
  };
  const test = (on = '') => void attempt('probar', async () => {
    await kind.test(on);
    works.value = kind.trial?.sent(on) ?? kind.works;
    clear();
  });
  const k = key.value;
  const has = k.source !== 'ninguna';
  return (
    <>
      <section class="grupo">
        <h2>{kind.title}</h2>
        <p class="cajon-nota">{kind.why}</p>
        {!open.value && <Problem text={error.value} />}
        {!open.value && (
          <ul>
            <li>
              <div>
                <b>{has ? 'Llave guardada' : kind.none}</b>
                {k.source === 'boveda' && <p>Su identificador termina en <span class="cifra">{k.hint}</span>.</p>}
                {k.source === 'despliegue' && <p>La puso quien montó el servidor. Si escribe otra aquí, se usa la suya.</p>}
                {k.unreadable && <p class="problema"><Alert /> <span>La que estaba en la bóveda ya no abre, porque cambió la clave maestra del servidor. Escríbala otra vez.</span></p>}
                {k.savedAt && <p class="grupo-meta">La guardó {k.savedBy ?? 'alguien que ya no está'}, {when(k.savedAt)}</p>}
              </div>
              <div class="grupo-botones">
                {has && <button type="button" class="boton" aria-disabled={busy.value !== null} onClick={() => (kind.trial ? show('probar') : test())}>{busy.value === 'probar' ? <><Spinner /> Probando</> : 'Probar'}</button>}
                <button type="button" class={`boton ${has ? '' : 'boton-principal'}`} onClick={() => show('escribir')}>{has ? 'Cambiar' : kind.write}</button>
                {busy.value === 'borrar' ? <p class="grupo-meta" role="status"><Spinner /> Borrando</p> : (k.source === 'boveda' || k.unreadable) && !busy.value && <Remove label="Borrar" ask={kind.drop} yes="Sí, borrarla" onYes={() => void attempt('borrar', async () => { key.value = await kind.remove(); })} />}
              </div>
            </li>
          </ul>
        )}
        <div role="status">{works.value && <p class="boveda-bien"><Check /> {works.value}</p>}</div>
      </section>
      {open.value === 'escribir' && (
        <form class="cajon-forma" onSubmit={save} autocomplete="off">
          <h2>{has ? 'Cambiar la llave' : kind.write}</h2>
          <p>{kind.how}</p>
          {kind.fields.map((x, i) => <Field key={x.label} value={f.value[i] ?? ''} onInput={type(i)} maxLength={x.masked ? 512 : 128} autocomplete="off" spellcheck={false} autofocus={i === 0} {...x} />)}
          <Problem text={error.value} />
          <div class="grupo-botones"><button class="boton boton-principal" aria-disabled={busy.value !== null}>{busy.value === 'guardar' ? <><Spinner /> Comprobando con {kind.who}</> : 'Comprobar y guardar'}</button><button type="button" class="boton" aria-disabled={busy.value === 'guardar'} onClick={close}>Cancelar</button></div>
        </form>
      )}
      {open.value === 'probar' && kind.trial && (
        <form class="cajon-forma" onSubmit={(e) => { e.preventDefault(); test((f.value[0] ?? '').trim()); }}>
          <h2>{kind.trial.title}</h2>
          <p>{kind.trial.note}</p>
          <Field label={kind.trial.label} value={f.value[0] ?? ''} onInput={type(0)} inputMode="tel" maxLength={20} autocomplete="off" autofocus />
          <Problem text={error.value} />
          <div class="grupo-botones"><button class="boton boton-principal" aria-disabled={busy.value !== null}>{busy.value === 'probar' ? <><Spinner /> {kind.trial.sending}</> : kind.trial.send}</button><button type="button" class="boton" aria-disabled={busy.value !== null} onClick={close}>Cancelar</button></div>
        </form>
      )}
    </>
  );
}
