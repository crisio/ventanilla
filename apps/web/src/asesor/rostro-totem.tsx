import { useSignal, type Signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { FRAME, type HumanPack, type ShotId } from '@ventanilla/core';
import type { AvatarStage } from '../avatar/types.ts';
import { Spinner } from './bits.tsx';
import type { Taller } from './rostro-taller.ts';

/** El tótem de la pared: ahí se ve a la persona, igual que la van a ver los clientes. */

/** Una dirección para mostrar un archivo que pide permiso. `''` mientras llega, `null` si no se pudo. */
export function useBlob(get: (() => Promise<Blob>) | null, key: unknown): string | null {
  const url = useSignal<string | null>('');
  useEffect(() => {
    let mine: string | null = null;
    let gone = false;
    url.value = '';
    get?.().then(
      (b) => { if (!gone) url.value = mine = URL.createObjectURL(b); },
      () => { if (!gone) url.value = null; },
    );
    return () => {
      gone = true;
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

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Una toma guardada. De la boca no hay video que ver: se muestran los labios que salieron de ella. */
export function TakeView({ t, id }: { t: Taller; id: ShotId }) {
  const k = t.kept.value[id]!;
  const url = useBlob(() => t.file(id), k.sha);
  if (url === null) return <p class="pantalla-falta">No se pudo traer esta toma.</p>;
  if (!url) return <p class="pantalla-falta"><Spinner /></p>;
  return id === 'boca'
    ? <div class="pantalla-bocas"><img src={url} alt={`${k.mouth?.count ?? ''} posiciones de los labios`} /></div>
    : <video class="pantalla-todo" src={url} autoplay={!still()} controls={still()} loop muted playsinline disablePictureInPicture />;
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
      const s: AvatarStage = new HumanStage({ pack: p, load: t.load }, p);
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

/** Los mismos postigos del tótem: se cierran cuando adentro están trabajando. */
export function Monitor({ shut = null, children }: { shut?: string | null; children: ComponentChildren }) {
  const last = useRef(shut);
  if (shut) last.current = shut;
  return (
    <div class="marco-totem">
      <div class="pantalla">
        {children}
        <Shutters shut={shut !== null}>{last.current && <p class="placa-taller" role="status">{shut ?? ''}</p>}</Shutters>
      </div>
    </div>
  );
}

export function Shutters({ shut, half = false, children }: { shut: boolean; half?: boolean; children?: ComponentChildren }) {
  return <div class="hojas" data-cerradas={shut} data-media={half}><i /><i />{children}</div>;
}
