/**
 * Contrato del avatar. La pantalla del tótem solo conoce esta interfaz: la cumplen
 * la Lucía en 3D de esta carpeta y el rostro de fotos de `humano/`.
 */

export type AvatarMood =
  | 'neutral'
  /** Sonrisa suave, la cara de "bienvenido". */
  | 'warm'
  /** Escuchando: cejas apenas arriba, cabeza un poco inclinada. */
  | 'attentive'
  /** Buscando un dato: mirada que se va un momento y vuelve. */
  | 'thinking'
  /** Algo salió mal y le importa. */
  | 'concerned'
  /** Pago aprobado, servicio reactivado. */
  | 'joy';

export type AvatarGesture = 'wave' | 'nod' | 'present' | 'thanks';

export interface SpeakInput {
  /** Lo que dice. Se usa para los visemas y para los subtítulos. */
  text: string;
  /**
   * Audio ya decodificado. Si falta, la voz la pone otro (speechSynthesis) y el
   * avatar mueve la boca estimando la duración a partir del texto.
   */
  audio?: AudioBuffer;
  /** Nodo al que se conecta el audio; por defecto, la salida del contexto. */
  destination?: AudioNode;
  /** Avance de 0 a 1 para sincronizar subtítulos. */
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

export interface AvatarStage {
  /** Carga el modelo dentro del elemento. `onProgress` va de 0 a 1 con bytes reales. */
  mount(el: HTMLElement, onProgress?: (ratio: number) => void): Promise<void>;
  /** Termina cuando deja de hablar (o se aborta). Interrumpe lo anterior. */
  speak(input: SpeakInput): Promise<void>;
  stopSpeaking(): void;
  readonly speaking: boolean;
  /** El cliente está hablando: asiente de vez en cuando y no lo interrumpe. */
  setListening(on: boolean): void;
  /** Volumen del cliente (0–1) mientras habla, para que la escucha se sienta viva. */
  setListeningLevel(level: number): void;
  setMood(mood: AvatarMood): void;
  gesture(name: AvatarGesture): void;
  /**
   * Dónde está la cara del cliente según la cámara, normalizado: x de -1
   * (izquierda de la pantalla, vista por el cliente) a 1, y de -1 (abajo) a 1.
   * `null` = no hay nadie. El avatar lo sigue con los ojos y un poco la cabeza.
   */
  lookAt(target: { x: number; y: number; distance?: number } | null): void;
  /** Hora local decimal (0–24): cambia la luz con la que se ve al avatar. */
  setHour(hour: number): void;
  /** Encuadre: rostro y hombros, o medio cuerpo. */
  setFraming(framing: 'close' | 'medium'): void;
  /** Pausa el render cuando el avatar no está en pantalla (videollamada). */
  setActive(on: boolean): void;
  resize(): void;
  /**
   * Lo pone quien lo monta. `false`: la tarjeta gráfica se cayó y ya no se mueve; `true`: volvió.
   * El navegador no siempre la devuelve: si tarda, hay que montar otro.
   */
  onLive?: (live: boolean) => void;
  dispose(): void;
}
