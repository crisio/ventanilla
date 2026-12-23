/**
 * Decide si hay alguien frente al tótem a partir de las caras que ve la cámara.
 * Todo ocurre en el equipo: aquí solo entran cajas, nunca imágenes.
 */
export interface FaceBox {
  /** Centro y ancho, de 0 a 1 respecto al cuadro. */
  cx: number;
  cy: number;
  w: number;
}

export interface PresenceOptions {
  /** Ancho mínimo de la cara para contarla como "frente al tótem" (≈ 1.5 m). */
  enterWidth: number;
  /** Más pequeño que el de entrada: evita parpadeos en el borde. */
  stayWidth: number;
  enterMs: number;
  leaveMs: number;
}

export const DEFAULT_PRESENCE: PresenceOptions = { enterWidth: 0.11, stayWidth: 0.07, enterMs: 700, leaveMs: 6000 };

export class PresenceTracker {
  present = false;
  /** La cara más cercana, para que el avatar la siga con la mirada. */
  face: FaceBox | null = null;
  private since: number | null = null;
  private lastSeen = -Infinity;

  constructor(private readonly o: PresenceOptions = DEFAULT_PRESENCE) {}

  /** Devuelve true si cambió el estado de presencia. */
  update(faces: readonly FaceBox[], now: number): boolean {
    const min = this.present ? this.o.stayWidth : this.o.enterWidth;
    let near: FaceBox | null = null;
    for (const f of faces) if (f.w >= min && (!near || f.w > near.w)) near = f;
    this.face = near ?? faces.reduce<FaceBox | null>((a, b) => (!a || b.w > a.w ? b : a), null);

    if (near) {
      this.lastSeen = now;
      this.since ??= now;
      if (!this.present && now - this.since >= this.o.enterMs) {
        this.present = true;
        return true;
      }
      return false;
    }
    if (!this.present) {
      this.since = null;
      return false;
    }
    if (now - this.lastSeen >= this.o.leaveMs) {
      this.present = false;
      this.since = null;
      return true;
    }
    return false;
  }
}
