/** Lo que comparten el rostro filmado y el de fotos: encuadre, luz del día y adelanto de la boca. */
import type { Box } from '@ventanilla/core';
import { clamp } from '../avatar/motion.ts';
import type { VisemeTimeline } from '../avatar/visemes-es.ts';

/** De cualquier paquete, lo que hace falta para encuadrarlo. */
export interface Framed {
  width: number;
  height: number;
  eyes: readonly [number, number];
  face: Box;
}

/** La pantalla del tótem. Más pixeles que esto no agregan nada a una imagen de 720 u 1080 de ancho. */
const MAX_HEIGHT = 1920;
export function canvasSize(el: HTMLElement): [width: number, height: number] {
  const scale = Math.min(window.devicePixelRatio || 1, MAX_HEIGHT / el.clientHeight);
  return [Math.max(1, Math.round(el.clientWidth * scale)), Math.max(1, Math.round(el.clientHeight * scale))];
}

/** Lo que tarda la boca en verse entera y la pantalla en mostrarla: se le pide antes. */
export const LEAD = 0.05;

/** Altura de los ojos desde el borde de arriba (0–1): la misma que Lucía en 3D. */
export const EYES = { medium: 0.385, close: 0.4 } as const;

/** Alto visible, en píxeles del video. La toma siempre cubre la pantalla entera. */
export function heightFor(p: Framed, aspect: number, framing: keyof typeof EYES): number {
  const eyes = EYES[framing];
  // Un pelo menos que el máximo: al seguir a la persona no se debe asomar el borde.
  const most = 0.985 * Math.min(p.height, p.width / aspect, p.eyes[1] / eyes, (p.height - p.eyes[1]) / (1 - eyes));
  return framing === 'medium' ? most : Math.min(most, Math.max(p.face[3] / 0.42, (p.face[2] * 1.2) / aspect));
}

export function viewFor(p: Framed, aspect: number, height: number, eyes: number): Box {
  const width = height * aspect;
  return [
    clamp(p.eyes[0] - width / 2, 0, Math.max(0, p.width - width)),
    clamp(p.eyes[1] - eyes * height, 0, Math.max(0, p.height - height)),
    width,
    height,
  ];
}

/** A qué altura del lienzo (0–1) queda la coronilla. El contorno de la cara llega a la frente: el cabello se estima. */
export function crownAt(p: Framed, aspect: number): number {
  const top = p.face[1] - p.face[3] * 0.48;
  return clamp(EYES.medium - (p.eyes[1] - top) / heightFor(p, aspect, 'medium'), 0, EYES.medium);
}

/** La hora se nota en la luz, pero la piel sigue siendo piel: cara y orillas, por separado. */
const HOURS: [hour: number, near: number[], far: number[]][] = [
  [0, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [4.8, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [6.4, [1.02, 0.98, 0.94], [0.95, 0.9, 0.88]],
  [8.5, [1, 1, 1], [1, 1, 1]],
  [16, [1, 1, 1], [1, 1, 1]],
  [17.8, [1.04, 0.985, 0.92], [0.98, 0.9, 0.84]],
  [19.2, [0.98, 0.93, 0.9], [0.76, 0.74, 0.84]],
  [21, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
  [24, [0.95, 0.91, 0.89], [0.62, 0.68, 0.84]],
];
/** Seis números: el tinte de la cara y el de las orillas. */
export function lightAt(hour: number): number[] {
  const h = ((hour % 24) + 24) % 24;
  const i = HOURS.findIndex(([at]) => at > h);
  const [a, b] = [HOURS[i - 1]!, HOURS[i]!];
  const t = (h - a[0]) / (b[0] - a[0]);
  const to = [...b[1], ...b[2]];
  return [...a[1], ...a[2]].map((v, k) => v + (to[k]! - v) * t);
}

/** Los mismos sonidos, un poco antes. Lo que dura la frase no cambia. */
export function sooner(tl: VisemeTimeline, by: number): VisemeTimeline {
  const move = <T extends { start: number; end: number }>(x: T): T => ({ ...x, start: x.start - by, end: x.end - by });
  return { ...tl, events: tl.events.map(move), pauses: tl.pauses.map(move) };
}
