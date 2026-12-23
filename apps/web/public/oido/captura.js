/* Entrega el micrófono en cuadros de 20 ms a 16 kHz. */
class Captura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(320);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (ch) {
      for (const v of ch) {
        this.buf[this.n++] = v;
        if (this.n === 320) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(320);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('captura', Captura);
