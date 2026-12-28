export type MediaProblem = 'permiso' | 'sin_equipo' | 'ocupado' | 'no_soportado';

export interface LocalMedia {
  stream: MediaStream | null;
  problem: MediaProblem | null;
}

export const VOICE: MediaTrackConstraints = { echoCancellation: { ideal: true }, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

/** Vertical de 1080 de alto: la persona sale de tamaño natural en una pantalla 9:16. */
const PORTRAIT: MediaTrackConstraints = { aspectRatio: { ideal: 9 / 16 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' };

/** Para notar una cara en un teléfono basta con poco: así no se calienta. */
const SMALL: MediaTrackConstraints = { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 640 }, frameRate: { ideal: 15 } };

declare global {
  interface Window {
    /** La página que tiene adentro al tótem pide los permisos por él (`portada/solo.tsx`). */
    pedirSentidos?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  }
}

/**
 * Pide cámara o micrófono. En la demostración de un teléfono los pide la página de afuera: un iPhone
 * recuerda el permiso mientras esa página siga abierta, y el tótem de adentro se cambia en cada visita.
 */
export async function askSenses(c: MediaStreamConstraints): Promise<MediaStream> {
  let ask: Window['pedirSentidos'];
  try {
    ask = parent.pedirSentidos;
  } catch {
    // Está dentro de otro sitio: no se le puede preguntar nada.
  }
  if (ask) return ask(c);
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('sin cámara ni micrófono', 'NotSupportedError');
  return navigator.mediaDevices.getUserMedia(c);
}

/** Pide cámara y micrófono; si falta uno, sigue con lo que haya. */
export async function openMedia(devices: { cameraId?: string; micId?: string; small?: boolean; deaf?: boolean } = {}): Promise<LocalMedia> {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, problem: 'no_soportado' };
  const video = { ...(devices.small ? SMALL : PORTRAIT), ...(devices.cameraId ? { deviceId: { ideal: devices.cameraId } } : {}) };
  const audio = { ...VOICE, ...(devices.micId ? { deviceId: { ideal: devices.micId } } : {}) };
  let problem: MediaProblem | null = null;
  for (const c of (devices.deaf ? [{ video }] : [{ video, audio }, { audio }, { video }]) satisfies MediaStreamConstraints[]) {
    try {
      return { stream: await askSenses(c), problem };
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      problem ??= name === 'NotAllowedError' ? 'permiso' : name === 'NotReadableError' ? 'ocupado' : 'sin_equipo';
    }
  }
  return { stream: null, problem };
}

export const stopMedia = (s: MediaStream | null): void => s?.getTracks().forEach((t) => t.stop());
