import { signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { TargetedSubmitEvent } from 'preact';
import { ApiError, api_, page } from '../lib/config.ts';
import { Alert, Check, Shield, X } from '../ui/icons.tsx';
import { Field } from './access.tsx';
import { Spinner, useNow } from './bits.tsx';
import { deriveKey, passwordProblem } from './key.ts';
import { admin, type AgentRow, type KioskRow, type Pairing, type Pending, type PendingKind, type Role, type Session, type VaultKey } from './session.ts';
import { clock, goalWords, money, ofPlace, ZONE } from './words.ts';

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

const words = (e: unknown): string => (e instanceof ApiError ? e.message : 'No hay conexión con el servidor. Intente otra vez.');
const when = (at: number): string => new Intl.DateTimeFormat('es-HN', { timeZone: ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(at);

type Tab = 'pendientes' | 'totems' | 'asesores' | 'llaves';
const TABS: [Tab, string][] = [['pendientes', 'Pendientes'], ['totems', 'Tótems'], ['asesores', 'Asesores'], ['llaves', 'Llaves']];

export function Admin({ s, onClose }: { s: Session; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const tab = useSignal<Tab>('pendientes');
  const boss = s.role === 'supervisor';
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} class="cajon" aria-label={boss ? 'Administrar' : 'Pendientes'} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div class="cajon-caja">
        <header>
          <h1>{boss ? 'Administrar' : 'Pendientes'}</h1>
          <button type="button" class="boton boton-texto" onClick={() => ref.current?.close()}><X /><span>Cerrar</span></button>
        </header>
        {boss && (
          <div class="pestanas" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab.value === id} aria-controls="cajon-panel" onClick={() => { tab.value = id; }}>
                {label}{id === 'pendientes' && pendingCount.value > 0 && <b class="cuenta-n">{pendingCount.value}</b>}
              </button>
            ))}
          </div>
        )}
        <div class="cajon-panel" id="cajon-panel" {...(boss ? { role: 'tabpanel', 'aria-labelledby': `tab-${tab.value}` } : {})}>
          {tab.value === 'pendientes' ? <PendingList s={s} /> : tab.value === 'totems' ? <Kiosks s={s} /> : tab.value === 'asesores' ? <Agents s={s} /> : <Vault s={s} />}
        </div>
      </div>
    </dialog>
  );
}

const Problem = ({ text }: { text: string | null }) => <div role="alert">{text && <p class="problema"><Alert /> <span>{text}</span></p>}</div>;

/** Pregunta una vez antes de borrar, en el mismo lugar del botón. */
function Remove({ label, ask, yes, onYes }: { label: string; ask: string; yes: string; onYes(): void }) {
  const sure = useSignal(false);
  if (!sure.value) return <button type="button" class="boton boton-texto" onClick={() => { sure.value = true; }}>{label}</button>;
  return <Sure ask={ask} yes={yes} onYes={() => { sure.value = false; onYes(); }} onNo={() => { sure.value = false; }} />;
}
function Sure({ ask, yes, onYes, onNo }: { ask: string; yes: string; onYes(): void; onNo(): void }) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => no.current?.focus(), []);
  return (
    <div class="seguro" role="group" aria-label={ask}>
      <p>{ask}</p>
      <button type="button" class="boton boton-peligro" onClick={onYes}>{yes}</button>
      <button type="button" class="boton" ref={no} onClick={onNo}>No, dejarlo</button>
    </div>
  );
}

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
  if (!pendingCount.value) return <div class="cajon-vacio"><Check size={40} /><h2>No hay nada pendiente</h2><p>Aquí aparecen quienes pidieron una llamada, las fallas reportadas y los cobros por revisar.</p></div>;
  return (
    <>
      <Problem text={error.value} />
      {p.llamadas.length > 0 && (
        <section class="grupo">
          <h2>Pidieron que les llamen</h2>
          <ul>
            {p.llamadas.map((c) => (
              <li key={c.id}>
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
              <li key={f.id}>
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
              <li key={c.id}>
                <div><b class="cifra">{money(c.amountCents)}</b><p>{c.state === 'aprobado' ? 'El banco cobró, pero la factura ya no estaba pendiente o la respuesta llegó tarde.' : 'El cliente puso la tarjeta y el banco nunca confirmó. Búsquelo en el reporte del banco: mientras tanto esa factura no se puede cobrar.'} Código {c.customerCode}{c.authCode ? `, autorización ${c.authCode}` : ''}.</p><p class="grupo-meta">{c.kiosk ? `${c.kiosk.place || c.kiosk.name}, ` : ''}{when(c.decidedAt ?? c.createdAt)}{c.simulated ? '. Simulado' : ''}</p></div>
                {c.state === 'aprobado' ? <button type="button" class="boton" onClick={() => void done('cobros', c.id)}>Ya lo revisé</button> : (
                  <div class="grupo-botones">
                    {s.role === 'supervisor' && <Remove label="Sí se cobró" ask="¿El reporte del banco dice que sí se cobró? La factura queda pagada y el servicio se reactiva." yes="Sí, marcarla pagada" onYes={() => void done('cobros', c.id, true)} />}
                    <Remove label="No se cobró" ask="¿Está seguro de que el banco no lo cobró? La factura se podrá cobrar otra vez." yes="No se cobró" onYes={() => void done('cobros', c.id)} />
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

function Kiosks({ s }: { s: Session }) {
  const list = useSignal<KioskRow[] | null>(null);
  const error = useSignal<string | null>(null);
  const pairing = useSignal<(Pairing & { name: string }) | null>(null);
  const secret = useSignal<{ name: string; value: string } | null>(null);
  const adding = useSignal(false);
  /** El tótem que no se dejó quitar porque tiene un cobro abierto. */
  const charging = useSignal<string | null>(null);
  const f = useSignal({ name: '', place: '' });
  const api = admin(s.token);
  const status = new Map(s.desk.kiosks.value?.map((k) => [k.id, k.online]));
  const stateOf = (k: KioskRow): string => ((status.get(k.id) ?? k.online) ? 'Conectado' : k.paired ? 'Sin conexión' : k.codeExpiresAt ? 'Esperando que escriban su código' : 'Falta vincularlo con un código');

  const attempt = async (fn: () => Promise<void>) => {
    error.value = null;
    try {
      await fn();
      list.value = await api.kiosks();
    } catch (e) {
      error.value = words(e);
    }
  };
  useEffect(() => void attempt(async () => undefined), []);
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
      <Problem text={error.value} />
      {pairing.value && <PairingCode s={s} pairing={pairing.value} onClose={() => { pairing.value = null; }} />}
      {secret.value && (
        <section class="codigo" aria-label="Secreto del lector">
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
          <li key={k.id}>
            <div><b>{k.place}</b><p>{k.name}. {stateOf(k)}.</p></div>
            {charging.value === k.id ? (
              <Sure ask={`El tótem ${ofPlace(k.place)} tiene un cobro en curso. Lo normal es esperar unos minutos. Si se lo robaron, quítelo ya: si alguien había puesto su tarjeta, ese cobro queda en Pendientes.`}
                yes="Quitarlo de todos modos" onYes={() => void remove(k.id, true)} onNo={() => { charging.value = null; }} />
            ) : <div class="grupo-botones">
              <button type="button" class="boton" onClick={() => void attempt(async () => { pairing.value = { ...(await api.pair(k.id)), name: `${k.place}, ${k.name}` }; })}>Dar código nuevo</button>
              <Remove label={k.bridge ? 'Cambiar secreto del lector' : 'Conectar lector'} ask={k.bridge ? '¿Crear otro secreto? El actual deja de servir y habrá que ponerlo en el lector.' : '¿Crear el secreto para firmar los pagos de este lector?'} yes="Sí, crearlo" onYes={() => void attempt(async () => { secret.value = { name: k.place, value: await api.bridgeSecret(k.id) }; })} />
              <Remove label="Quitar" ask={`¿Quitar el tótem ${ofPlace(k.place)}? Se desconecta enseguida.`} yes="Sí, quitarlo" onYes={() => void remove(k.id)} />
            </div>}
          </li>
        ))}
      </ul>
      {adding.value ? (
        <form class="cajon-forma" onSubmit={add}>
          <h2>Agregar un tótem</h2>
          <Field label="Lugar" value={f.value.place} onInput={(place) => { f.value = { ...f.value, place }; }} maxLength={60} placeholder="Gracias, Lempira" autofocus hint="Así aparece cuando alguien espera." />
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

/** Tres grupos de cuatro, sin letras que se confundan al dictarlas. */
function newPassword(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const out: string[] = [];
  while (out.length < 12) {
    const n = crypto.getRandomValues(new Uint8Array(1))[0]!;
    if (n < abc.length * 8) out.push(abc[n % abc.length]!);
  }
  return [0, 4, 8].map((i) => out.slice(i, i + 4).join('')).join('-');
}

function Agents({ s }: { s: Session }) {
  const list = useSignal<AgentRow[] | null>(null);
  const error = useSignal<string | null>(null);
  const adding = useSignal(false);
  const busy = useSignal(false);
  const made = useSignal<{ name: string; user: string; password: string } | null>(null);
  const blank = () => ({ name: '', title: 'Asesor', user: '', role: 'asesor' as Role, password: newPassword() });
  const f = useSignal(blank());
  const api = admin(s.token);
  const attempt = async (fn: () => Promise<void>) => {
    error.value = null;
    try {
      await fn();
      list.value = await api.agents();
    } catch (e) {
      error.value = words(e);
    }
  };
  useEffect(() => void attempt(async () => undefined), []);
  const set = (p: Partial<typeof f.value>) => { f.value = { ...f.value, ...p }; };
  const add = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = f.value;
    const weak = passwordProblem(v.password, v.user);
    if (weak) {
      error.value = weak;
      return;
    }
    if (busy.value) return;
    busy.value = true;
    void attempt(async () => {
      const user = v.user.trim().toLowerCase();
      await api.addAgent({ user, name: v.name.trim(), title: v.title.trim(), role: v.role, key: await deriveKey(user, v.password) });
      made.value = { name: v.name.trim(), user, password: v.password };
      f.value = blank();
      adding.value = false;
    }).finally(() => { busy.value = false; });
  };
  const v = f.value;
  return (
    <>
      <Problem text={error.value} />
      {made.value && (
        <section class="codigo" aria-label="Datos para entrar">
          <h2>{made.value.name} ya puede entrar</h2>
          <p>Usuario <b>{made.value.user}</b></p>
          <p class="codigo-n codigo-clave">{made.value.password}</p>
          <p>Entréguele la contraseña en persona. No la guardamos: al cerrar este aviso ya no se puede volver a ver.</p>
          <button type="button" class="boton boton-claro" onClick={() => { made.value = null; }}>Ya la anoté</button>
        </section>
      )}
      {!list.value && !error.value && <p class="hallazgos-nada"><Spinner /> Cargando los asesores</p>}
      <ul class="grupo">
        {list.value?.map((a) => (
          <li key={a.user}>
            <div><b>{a.name}</b><p>{a.title}. Usuario {a.user}{a.role === 'supervisor' ? ', supervisa' : ''}.</p></div>
            {a.id === s.desk.operator.id ? <p class="grupo-meta">Es usted</p>
              : <Remove label="Quitar" ask={`¿Quitar a ${a.name}? Se cierra su sesión enseguida.`} yes="Sí, quitar" onYes={() => void attempt(async () => { await api.removeAgent(a.id); })} />}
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
            <Field label="Usuario" value={v.user} onInput={(user) => set({ user })} maxLength={40} autocomplete="off" spellcheck={false} />
            <div class="campo"><label for="rol">Puede</label><select id="rol" value={v.role} onChange={(e) => set({ role: e.currentTarget.value as Role })}><option value="asesor">Atender clientes</option><option value="supervisor">Atender y administrar</option></select></div>
          </div>
          <Field label="Contraseña" value={v.password} onInput={(password) => set({ password })} maxLength={128} autocomplete="off" spellcheck={false} hint="Le propusimos una segura. Puede cambiarla." />
          <div class="grupo-botones"><button class="boton boton-principal" aria-disabled={busy.value}>{busy.value ? <><Spinner /> Creando el usuario</> : 'Crear el usuario'}</button><button type="button" class="boton" onClick={() => { adding.value = false; }}>Cancelar</button></div>
        </form>
      ) : <button type="button" class="boton boton-principal" onClick={() => { adding.value = true; }}>Agregar un asesor</button>}
    </>
  );
}

/* ───────── llaves ───────── */

function Vault({ s }: { s: Session }) {
  const key = useSignal<VaultKey | null>(null);
  const error = useSignal<string | null>(null);
  /** Lo que se está esperando de Cloudflare, o cómo salió la prueba. */
  const busy = useSignal<'guardar' | 'probar' | 'borrar' | null>(null);
  const works = useSignal(false);
  const editing = useSignal(false);
  const f = useSignal({ id: '', token: '' });
  const api = admin(s.token);
  const attempt = async (what: 'guardar' | 'probar' | 'borrar' | null, fn: () => Promise<void>) => {
    if (busy.value) return;
    error.value = null;
    works.value = false;
    busy.value = what;
    try {
      await fn();
    } catch (e) {
      error.value = words(e);
      // 404: otra persona la borró. La pantalla no puede seguir diciendo que hay una.
      if (e instanceof ApiError && e.status === 404) key.value = await api.turnKey().catch(() => key.value);
    } finally {
      busy.value = null;
    }
  };
  useEffect(() => void attempt(null, async () => { key.value = await api.turnKey(); }), []);
  const close = () => {
    // Ya salió para el servidor: decir que se canceló sería mentira.
    if (busy.value === 'guardar') return;
    clear();
  };
  const clear = () => {
    editing.value = false;
    f.value = { id: '', token: '' };
  };
  const save = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void attempt('guardar', async () => {
      key.value = await api.saveTurnKey({ id: f.value.id.trim(), token: f.value.token.trim() });
      works.value = true;
      clear();
    });
  };
  const k = key.value;
  const has = k && k.source !== 'ninguna';
  return (
    <>
      <div class="boveda-nota">
        <Shield size={32} />
        <p><b>Lo que guarde aquí nadie lo puede volver a ver, ni usted.</b> Queda cifrado en el servidor. Se puede probar, cambiar o borrar.</p>
      </div>
      {!editing.value && <Problem text={error.value} />}
      {!k && !error.value && <p class="hallazgos-nada"><Spinner /> Abriendo la bóveda</p>}
      {k && (
        <section class="grupo">
          <h2>Videollamadas en redes cerradas</h2>
          <p class="cajon-nota">Algunas redes de oficina no dejan pasar el video directo. Con esta llave, llamada TURN, pasa por Cloudflare. Sin ella, la llamada conecta en la mayoría de las redes, pero no en todas.</p>
          {!editing.value && (
            <ul>
              <li>
                <div>
                  <b>{has ? 'Llave guardada' : 'Todavía no hay llave'}</b>
                  {k.source === 'boveda' && <p>Su identificador termina en <span class="cifra">{k.hint}</span>.</p>}
                  {k.source === 'despliegue' && <p>La puso quien montó el servidor. Si escribe otra aquí, se usa la suya.</p>}
                  {k.unreadable && <p class="problema"><Alert /> <span>La que estaba en la bóveda ya no abre, porque cambió la clave maestra del servidor. Escríbala otra vez.</span></p>}
                  {k.savedAt && <p class="grupo-meta">La guardó {k.savedBy ?? 'alguien que ya no está'}, {when(k.savedAt)}</p>}
                </div>
                <div class="grupo-botones">
                  {has && <button type="button" class="boton" aria-disabled={busy.value !== null} onClick={() => void attempt('probar', async () => { await api.testTurnKey(); works.value = true; })}>{busy.value === 'probar' ? <><Spinner /> Probando</> : 'Probar'}</button>}
                  <button type="button" class={`boton ${has ? '' : 'boton-principal'}`} onClick={() => { editing.value = true; works.value = false; error.value = null; }}>{has ? 'Cambiar' : 'Escribir la llave'}</button>
                  {busy.value === 'borrar' ? <p class="grupo-meta" role="status"><Spinner /> Borrando</p> : (k.source === 'boveda' || k.unreadable) && !busy.value && <Remove label="Borrar" ask="¿Borrar esta llave? Las llamadas en redes cerradas pueden dejar de conectar." yes="Sí, borrarla" onYes={() => void attempt('borrar', async () => { key.value = await api.dropTurnKey(); })} />}
                </div>
              </li>
            </ul>
          )}
          <div role="status">{works.value && <p class="boveda-bien"><Check /> Cloudflare la aceptó. Ya se usa en la próxima llamada.</p>}</div>
        </section>
      )}
      {editing.value && (
        <form class="cajon-forma" onSubmit={save} autocomplete="off">
          <h2>{has ? 'Cambiar la llave' : 'Escribir la llave'}</h2>
          <p>En el panel de Cloudflare abra <b>Realtime</b>, luego <b>TURN Server</b>, y cree uno. Ahí salen los dos datos; el segundo se muestra una sola vez.</p>
          <Field label="Identificador" value={f.value.id} onInput={(id) => { f.value = { ...f.value, id }; }} maxLength={128} autocomplete="off" spellcheck={false} autofocus hint="En Cloudflare se llama Turn Token ID." />
          <Field label="Llave" masked value={f.value.token} onInput={(token) => { f.value = { ...f.value, token }; }} maxLength={512} autocomplete="off" spellcheck={false} hint="En Cloudflare se llama API Token." />
          <Problem text={error.value} />
          <div class="grupo-botones"><button class="boton boton-principal" aria-disabled={busy.value !== null}>{busy.value === 'guardar' ? <><Spinner /> Comprobando con Cloudflare</> : 'Comprobar y guardar'}</button><button type="button" class="boton" aria-disabled={busy.value === 'guardar'} onClick={close}>Cancelar</button></div>
        </form>
      )}
    </>
  );
}
