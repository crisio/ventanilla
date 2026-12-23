/* Entrega el micrófono en cuadros de 20 ms a 16 kHz, a la velocidad que venga: un iPhone lo da a 48. */
class Captura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(320);
    this.n = 0;
    this.step = sampleRate / 16000;
    this.at = 0;
    this.sum = 0;
    this.count = 0;
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (ch) {
      for (const v of ch) {
        // Cada muestra de salida es el promedio de las que le tocan.
        this.sum += v;
        this.count++;
        if (++this.at < this.step) continue;
        this.at -= this.step;
        this.buf[this.n++] = this.sum / this.count;
        this.sum = this.count = 0;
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
