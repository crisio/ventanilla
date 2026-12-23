import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { audioReady, watchLevel } from './audio.ts';
import type { Desk } from './desk.ts';

/** Vuelve a pintar cada tanto y da la hora del hub. */
export function useNow(desk: Desk, every = 1000): number {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), every);
    return () => clearInterval(t);
  }, [every]);
  return desk.now();
}

/** El propio asesor, en espejo y recortado igual que en el tótem. */
export function SelfView({ stream, guide = false, class: cls = '', children }: { stream: MediaStream | null; guide?: boolean; class?: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLVideoElement>(null);
  const video = stream?.getVideoTracks().length ? stream : null;
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== video) ref.current.srcObject = video;
  }, [video]);
  return (
    <div class={`espejo ${cls}`}>
      <video ref={ref} autoplay playsinline muted disablePictureInPicture hidden={!video} />
      {guide && video && <EyeGuide />}
      {children}
    </div>
  );
}

/** Ojos al 38 % de la altura: ahí quedan los de una persona de pie frente al tótem. */
export function EyeGuide() {
  return (
    <svg class="guia" viewBox="0 0 90 160" preserveAspectRatio="none" aria-hidden="true">
      <path class="guia-silueta" d="M45 38.500c10.500 0 16.500 8.500 16.500 20.500 0 9-3.200 16-7.200 20.200v8.300c0 4 3 6 8 7.800 13 4.500 20.700 11 22.700 24.700v40M45 38.500c-10.500 0-16.500 8.500-16.500 20.500 0 9 3.200 16 7.200 20.200v8.300c0 4-3 6-8 7.800-13 4.500-20.700 11-22.700 24.700v40" vector-effect="non-scaling-stroke" />
      <path class="guia-ojos" d="M0 60.800h22M68 60.800h22" vector-effect="non-scaling-stroke" />
    </svg>
  );
}

/** Barras que se llenan con la voz. Avisa si pasa un rato sin oír nada. */
export function LevelMeter({ stream, onHeard }: { stream: MediaStream | null; onHeard?: (heard: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const ready = audioReady.value;
  useEffect(() => {
    if (!stream?.getAudioTracks().length) return;
    const bars = [...(box.current?.children ?? [])] as HTMLElement[];
    let heard = false;
    onHeard?.(false);
    return watchLevel(stream, (level) => {
      if (!heard && level > 0.32) {
        heard = true;
        onHeard?.(true);
      }
      const on = Math.round(level * bars.length);
      bars.forEach((b, i) => b.toggleAttribute('data-on', i < on));
    });
  }, [stream, ready]);
  return (
    <div class="nivel" ref={box} role="img" aria-label="Volumen del micrófono">
      {[...Array(24)].map((_, i) => <i key={i} />)}
    </div>
  );
}

export function Spinner() {
  return <span class="giro" aria-hidden="true" />;
}

/** La flecha de los botones de asi.hn. */
export function Arrow() {
  return (
    <svg class="flecha" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4.500 12h15M13 5.500l6.500 6.500-6.500 6.500" />
    </svg>
  );
}
