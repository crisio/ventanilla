/**
 * Lo que una terminal de tarjetas tiene que saber hacer. Un banco nuevo es un archivo
 * nuevo en `terminales/`; el resto del puente no cambia.
 */

export interface SaleRequest {
  /** Id del cobro en Ventanilla. Mándelo a la terminal como referencia si el banco lo permite. */
  id: string;
  /** Centavos enteros. */
  amountCents: number;
  currency: 'HNL';
}

export type SaleResult =
  | { state: 'aprobado'; authCode: string; last4?: string; brand?: string }
  | { state: 'rechazado'; reason?: string; last4?: string; brand?: string }
  /** Es seguro que no se cobró nada: nadie puso tarjeta o se detuvo antes. */
  | { state: 'cancelado' }
  /** Se perdió la comunicación o se agotó el tiempo. NO es un rechazo: puede haber cobro. */
  | { state: 'incierto' };

export interface TerminalAdapter {
  readonly name: string;
  /** true = no mueve dinero de verdad. */
  readonly simulated: boolean;
  /** Abre el puerto o la conexión. Avisa cada vez que la terminal aparece o desaparece. */
  start(onReady: (ready: boolean) => void): Promise<void>;
  /**
   * Cobra. Llama a `onCard` en cuanto la terminal lee una tarjeta. Si `stop` se
   * dispara antes de la tarjeta, apaga la terminal y devuelve "cancelado"; si ya
   * había tarjeta, lo ignora y espera la respuesta del banco.
   * Una excepción se trata como "incierto".
   */
  sale(r: SaleRequest, onCard: () => void, stop: AbortSignal): Promise<SaleResult>;
  /**
   * Después de un apagón o de un "incierto": pregunta qué pasó con ese cobro (última
   * transacción, consulta o reverso confirmado). Devuelve "incierto" si aún no se sabe.
   */
  recover(r: SaleRequest): Promise<SaleResult>;
  stop(): Promise<void>;
}
