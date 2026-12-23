import type { SaleRequest, SaleResult, TerminalAdapter } from '../terminal.ts';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  VACÍO A PROPÓSITO. Aquí va el protocolo de la terminal del banco adquirente.
 *
 *  Ningún banco de Honduras lo publica: llega con el contrato de afiliación
 *  (manual, DLL o servicio local, número de terminal y ambiente de pruebas).
 *  Mientras no exista, este adaptador se niega a cobrar. No lo complete con lo que
 *  se encuentre en internet: un campo mal interpretado cobra dos veces.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Al llenarlo, lo que decide si está bien hecho:
 *   1. `sale` llama a `onCard` cuando la terminal avisa que leyó una tarjeta. Si el
 *      protocolo no lo avisa, llámelo ANTES de enviar la venta: perder la opción de
 *      cancelar es mejor que creer que no se cobró.
 *   2. Un tiempo agotado, un puerto que se cierra o una respuesta que no se entiende
 *      son `incierto`, nunca `rechazado`.
 *   3. `recover` consulta la última transacción o confirma un reverso con el banco. Si
 *      no puede confirmarlo, devuelve `incierto` y el puente vuelve a preguntar.
 *   4. De la tarjeta solo salen de aquí los últimos 4 dígitos y la marca. Ni el
 *      número completo, ni la banda, ni el PIN pueden pasar por este proceso.
 */
export class BankTerminal implements TerminalAdapter {
  readonly name = 'terminal del banco (sin protocolo)';
  readonly simulated = false;

  async start(onReady: (ready: boolean) => void): Promise<void> {
    // Pendiente: abrir USB, serie, TCP o el servicio local del banco y avisar cuando conteste.
    onReady(false);
  }

  async sale(_r: SaleRequest, _onCard: () => void, _stop: AbortSignal): Promise<SaleResult> {
    // Pendiente: mensaje de venta del banco. Hasta entonces no se enciende nada.
    return { state: 'cancelado' };
  }

  async recover(_r: SaleRequest): Promise<SaleResult> {
    // Pendiente: consulta de última transacción o reverso.
    return { state: 'incierto' };
  }

  async stop(): Promise<void> {
    // Pendiente: cerrar el puerto.
  }
}
