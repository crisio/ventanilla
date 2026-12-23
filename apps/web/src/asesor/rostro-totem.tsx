import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useId, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { FRAME, type HumanPack, type StillId } from '@ventanilla/core';
import type { AvatarStage } from '../avatar/types.ts';
import { Logo, ONDAS } from '../ui/logo.tsx';
import { Spinner } from './bits.tsx';
import { refused, type Taller } from './rostro-taller.ts';
import { titleOf } from './rostro-words.ts';

/** El tótem de la izquierda: ahí se ve a la persona, igual que la van a ver los clientes. */

/** Una dirección para mostrar un archivo que pide permiso. `''` mientras llega, `null` si no se pudo: si fue la red, sigue intentando. */
export function useBlob(get: (() => Promise<Blob>) | null, key: unknown): string | null {
  const url = useSignal<string | null>('');
  useEffect(() => {
    let mine: string | null = null;
    let gone = false;
    let again = 0;
    url.value = '';
    const bring = () => void get?.().then(
      (b) => { if (!gone) url.value = mine = URL.createObjectURL(b); },
      (e: unknown) => {
        if (gone) return;
        url.value = null;
        if (!refused(e)) again = window.setTimeout(bring, 5000);
      },
    );
    bring();
    return () => {
      gone = true;
      clearTimeout(again);
      if (mine) URL.revokeObjectURL(mine);
    };
  }, [key]);
  return url.value;
}

export function Photo({ get, id, alt }: { get: () => Promise<Blob>; id: unknown; alt: string }) {
  const url = useBlob(get, id);
  if (url === null) return <p class="pantalla-falta">No se pudo traer la imagen.</p>;
  return url ? <img class="pantalla-todo" src={url} alt={alt} width={FRAME.width} height={FRAME.height} /> : <p class="pantalla-falta"><Spinner /></p>;
}

/** Una foto en su lugar sobre la base, con la orilla difuminada: así la mezcla el tótem. De una a otra solo cambia la cara. */
export function StillView({ t, id }: { t: Taller; id: StillId }) {
  const kept = t.kept.value;
  const mask = useId();
  const base = useBlob(() => t.file('base'), kept.base?.sha);
  const over = useBlob(id === 'base' ? null : () => t.file(id), kept[id]?.sha);
  if (base === null || over === null) return <p class="pantalla-falta">No se pudo traer esta foto. Se vuelve a intentar sola.</p>;
  if (!base) return <p class="pantalla-falta"><Spinner /></p>;
  const [x, y, width, height] = kept.base?.portrait?.crop ?? [0, 0, FRAME.width, FRAME.height];
  return (
    <svg class="pantalla-todo" viewBox={`0 0 ${FRAME.width} ${FRAME.height}`} preserveAspectRatio="xMidYMid slice" role="img" aria-label={titleOf(id)}>
      <radialGradient id={mask}><stop offset="0.8" stop-color="#fff" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></radialGradient>
      <mask id={`${mask}-m`}><ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} fill={`url(#${mask})`} /></mask>
      <image href={base} width={FRAME.width} height={FRAME.height} />
      {over && <image key={over} class="aparece" href={over} x={x} y={y} width={width} height={height} preserveAspectRatio="none" mask={`url(#${mask}-m)`} />}
    </svg>
  );
}

/** El mismo escenario que usa el tótem, con lo que hay hasta ahora. */
export function LiveView({ t, pack, stage }: { t: Taller; pack: Signal<HumanPack | null>; stage: Signal<AvatarStage | null> }) {
  const el = useRef<HTMLDivElement>(null);
  const ratio = useSignal(0);
  const error = useSignal<string | null>(null);
  const round = useSignal(0);
  useEffect(() => {
    let gone = false;
    let made: AvatarStage | null = null;
    const ro = new ResizeObserver(() => made?.resize());
    error.value = null;
    ratio.value = 0;
    void (async () => {
      const [{ HumanStage }, p] = await Promise.all([import('../humano/stage.ts'), t.pack()]);
      if (gone) return;
      const s: AvatarStage = new HumanStage({ pack: p, load: t.load });
      made = s;
      await s.mount(el.current!, (r) => { ratio.value = r; });
      if (gone) return;
      s.setFraming('medium');
      s.setHour(12);
      s.setMood('warm');
      s.setActive(true);
      ro.observe(el.current!);
      ratio.value = 1;
      pack.value = p;
      stage.value = s;
    })().catch((e: unknown) => {
      if (gone) return;
      console.warn('[rostro] no se pudo mostrar', e);
      error.value = e instanceof Error && t.stuck.peek() === null && e.message ? e.message : 'No se pudo poner en movimiento.';
    });
    return () => {
      gone = true;
      ro.disconnect();
      stage.value = null;
      pack.value = null;
      made?.dispose();
    };
  }, [round.value]);
  return (
    <>
      <div class="pantalla-viva" ref={el} data-lista={stage.value !== null} />
      {error.value ? (
        <div class="pantalla-falta"><p>{error.value}</p><button type="button" class="boton" onClick={() => { round.value++; }}>Intentar otra vez</button></div>
      ) : !stage.value && <p class="pantalla-falta" role="status"><Spinner /> Preparándose {Math.round(ratio.value * 100)}&nbsp;%</p>}
    </>
  );
}

/** El tótem de verdad: marco marino y base blanca con el logo. `waves`: ya hay alguien adentro y transmite. */
export function Monitor({ shut = null, waves = false, children }: { shut?: string | null; waves?: boolean; children: ComponentChildren }) {
  const last = useRef(shut);
  if (shut) last.current = shut;
  return (
    <div class="marco-totem">
      <div class="marco-cuerpo">
        <div class="pantalla">
          {children}
          <Shutters shut={shut !== null} busy>{last.current && <p class="placa-taller" role="status">{shut ?? ''}</p>}</Shutters>
        </div>
        <div class="marco-base"><Logo alto={15} /></div>
        {waves && <svg class="marco-ondas" viewBox="0 -120 78 240" aria-hidden="true"><path d="M8-78A150 150 0 0 1 8 78" /><path d="M42-112A206 206 0 0 1 42 112" /></svg>}
      </div>
    </div>
  );
}

/**
 * Las dos hojas azules del tótem, con el punto del logo al centro. Cerradas: todavía no hay nadie.
 * `busy`: adentro están trabajando, y el punto se enciende. `half`: ya casi.
 */
export function Shutters({ shut, half = false, busy = false, children }: { shut: boolean; half?: boolean; busy?: boolean; children?: ComponentChildren }) {
  return (
    <div class="hojas" data-cerradas={shut} data-media={half} data-ocupada={busy}>
      <i /><i />
      <svg class="hojas-punto" viewBox="265.2 -96.3 400 400" aria-hidden="true"><circle cx="465.2" cy="103.7" r="25.5" />{ONDAS.map((d) => <path key={d} d={d} />)}</svg>
      {children}
    </div>
  );
}
