import { describe, expect, it } from 'vitest';
import { toWav, Vad } from './vad.ts';

const frame = (amp: number) => Float32Array.from({ length: 320 }, (_, i) => amp * Math.sin(i / 3));
const feed = (v: Vad, amp: number, ms: number) => Array.from({ length: ms / 20 }, () => v.push(frame(amp))).filter((e) => e !== null);

describe('oído del tótem', () => {
  it('corta la frase al terminar de hablar y conserva el arranque', () => {
    const v = new Vad();
    expect(feed(v, 0.002, 1000)).toEqual([]);
    expect(feed(v, 0.2, 600).map((e) => e.type)).toEqual(['inicio']);
    const end = feed(v, 0.002, 1200);
    expect(end[0]!.type).toBe('fin');
    const ms = (end[0] as { samples: Float32Array }).samples.length / 16;
    expect(ms).toBeGreaterThan(600 + 850);
    expect(ms).toBeLessThan(600 + 850 + 500);
  });
  it('un golpe corto no cuenta como voz', () => {
    const v = new Vad();
    feed(v, 0.002, 400);
    expect([...feed(v, 0.3, 120), ...feed(v, 0.002, 1000)].map((e) => e.type)).toEqual(['inicio', 'descartado']);
  });
  it('aprende el ruido de un ventilador', () => {
    const v = new Vad();
    feed(v, 0.02, 12_000);
    v.reset();
    expect(feed(v, 0.02, 2000)).toEqual([]);
    expect(feed(v, 0.25, 200).map((e) => e.type)).toEqual(['inicio']);
  });
  it('arma un WAV válido', async () => {
    const b = new DataView(await toWav(new Float32Array(160), 16000).arrayBuffer());
    expect(b.byteLength).toBe(44 + 320);
    expect(b.getUint32(24, true)).toBe(16000);
  });
});
