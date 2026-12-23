export type MediaProblem = 'permiso' | 'sin_equipo' | 'ocupado' | 'no_soportado';

export interface LocalMedia {
  stream: MediaStream | null;
  problem: MediaProblem | null;
}

const AUDIO: MediaTrackConstraints = { echoCancellation: { ideal: true }, noiseSuppression: true, autoGainControl: true, channelCount: 1 };

/** Vertical de 1080 de alto: la persona sale de tamaño natural en una pantalla 9:16. */
const PORTRAIT: MediaTrackConstraints = { aspectRatio: { ideal: 9 / 16 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' };

/** Pide cámara y micrófono; si falta uno, sigue con lo que haya. */
export async function openMedia(devices: { cameraId?: string; micId?: string } = {}): Promise<LocalMedia> {
  if (!navigator.mediaDevices?.getUserMedia) return { stream: null, problem: 'no_soportado' };
  const video = { ...PORTRAIT, ...(devices.cameraId ? { deviceId: { ideal: devices.cameraId } } : {}) };
  const audio = { ...AUDIO, ...(devices.micId ? { deviceId: { ideal: devices.micId } } : {}) };
  let problem: MediaProblem | null = null;
  for (const c of [{ video, audio }, { audio }, { video }] satisfies MediaStreamConstraints[]) {
    try {
      return { stream: await navigator.mediaDevices.getUserMedia(c), problem };
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      problem ??= name === 'NotAllowedError' ? 'permiso' : name === 'NotReadableError' ? 'ocupado' : 'sin_equipo';
    }
  }
  return { stream: null, problem };
}

export const stopMedia = (s: MediaStream | null): void => s?.getTracks().forEach((t) => t.stop());
