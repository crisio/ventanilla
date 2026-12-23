import { PresenceTracker, type FaceBox } from '@ventanilla/core';

const WHERE = `${import.meta.env.BASE_URL}vision`;

/** Baja el detector antes de que haga falta. Pesa: la primera vez tardaría más que el saludo. */
export async function warmEyes(): Promise<void> {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  void import('@mediapipe/tasks-vision').catch(() => undefined);
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm', 'face.tflite']) await fetch(`${WHERE}/${f}`, { priority: 'low' }).then((r) => r.arrayBuffer());
}

/** Mira por la cámara y solo cuenta caras. Las imágenes no salen de este equipo ni se guardan. */
export class Eyes {
  private readonly tracker = new PresenceTracker();
  private readonly video = document.createElement('video');
  private timer = 0;
  private stopped = false;
  ok = false;

  constructor(private readonly on: { presence(present: boolean): void; face(f: FaceBox | null): void }) {}

  get present(): boolean {
    return this.tracker.present;
  }

  async start(stream: MediaStream): Promise<void> {
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const base = new URL(WHERE, location.origin).href;
    const files = await FilesetResolver.forVisionTasks(base);
    const detector = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${base}/face.tflite`, delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.6,
    });
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream([track]);
    await this.video.play().catch(() => undefined);
    this.ok = true;
    let last = 0;
    const tick = () => {
      if (this.stopped) return detector.close();
      const { videoWidth: w, videoHeight: h, readyState } = this.video;
      if (readyState >= 2 && w && h) {
        last = Math.max(performance.now(), last + 1);
        const faces = detector.detectForVideo(this.video, last).detections.flatMap(({ boundingBox: b }) =>
          b ? [{ cx: (b.originX + b.width / 2) / w, cy: (b.originY + b.height / 2) / h, w: b.width / w }] : [],
        );
        if (this.tracker.update(faces, last)) this.on.presence(this.tracker.present);
        this.on.face(this.tracker.face);
      }
      this.timer = window.setTimeout(tick, this.tracker.present ? 110 : 180);
    };
    tick();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.video.srcObject = null;
  }
}
