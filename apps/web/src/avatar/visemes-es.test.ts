import { describe, expect, it } from 'vitest';
import {
  type Envelope,
  fitToDuration,
  fitToEnvelope,
  numberToWords,
  sampleVisemes,
  textToVisemes,
  VISEME_COUNT,
  VISEMES,
  type Viseme,
  voicedSegments,
} from './visemes-es.ts';

const seq = (text: string): Viseme[] => textToVisemes(text).events.map((e) => e.viseme);
const at = (weights: Float32Array, v: Viseme) => weights[VISEMES.indexOf(v)] ?? 0;

describe('ortografía', () => {
  it('lee dígrafos como un solo sonido', () => {
    expect(seq('leche')).toEqual(['nn', 'E', 'CH', 'E']);
    expect(seq('calle')).toEqual(['KK', 'aa', 'I', 'E']);
    expect(seq('carro')).toEqual(['KK', 'aa', 'RR', 'O']);
  });

  it('la u de que, qui, gue y gui es muda; la de güe no', () => {
    expect(seq('que')).toEqual(['KK', 'E']);
    expect(seq('quiero')).toEqual(['KK', 'I', 'E', 'RR', 'O']);
    expect(seq('pague')).toEqual(['PP', 'aa', 'KK', 'E']);
    expect(seq('guía')).toEqual(['KK', 'I', 'aa']);
    expect(seq('pingüino')).toEqual(['PP', 'I', 'nn', 'KK', 'U', 'I', 'nn', 'O']);
    expect(seq('agua')).toEqual(['aa', 'KK', 'U', 'aa']);
  });

  it('la h es muda, salvo en ch', () => {
    expect(seq('hola')).toEqual(['O', 'nn', 'aa']);
    expect(seq('ahora')).toEqual(['aa', 'O', 'RR', 'aa']);
  });

  it('c, z y s suenan igual ante e/i; c y qu son velares en lo demás', () => {
    expect(seq('cinco')).toEqual(['SS', 'I', 'nn', 'KK', 'O']);
    expect(seq('zona')[0]).toBe('SS');
    expect(seq('casa')).toEqual(['KK', 'aa', 'SS', 'aa']);
  });

  it('b y v cierran los labios igual', () => {
    expect(seq('vaca')).toEqual(seq('baca'));
    expect(seq('servicio')).toContain('PP');
  });

  it('la n se vuelve m ante bilabial, también entre palabras', () => {
    expect(seq('enviar').slice(0, 2)).toEqual(['E', 'PP']);
    expect(seq('un pago').slice(0, 2)).toEqual(['U', 'PP']);
    // Con una pausa de por medio no hay contacto.
    expect(seq('bien, pago').slice(0, 4)).toEqual(['PP', 'I', 'E', 'nn']);
  });

  it('y: vocal cuando va sola o al final, consonante ante vocal', () => {
    expect(seq('y')).toEqual(['I']);
    expect(seq('hoy')).toEqual(['O', 'I']);
    expect(seq('ya')).toEqual(['I', 'aa']);
  });

  it('las tildes no cambian la boca y marcan la sílaba fuerte', () => {
    const strong = (w: string) => textToVisemes(w).events.findIndex((e) => e.stressed);
    expect(strong('pagó')).toBe(3);
    expect(strong('pago')).toBe(1);
    expect(strong('internet')).toBe(6);
    expect(strong('atención')).toBe(6);
    expect(textToVisemes('el de la').events.some((e) => e.stressed)).toBe(false);
  });

  it('lee cantidades, códigos y símbolos', () => {
    expect(numberToWords(1650)).toBe('mil seiscientos cincuenta');
    expect(numberToWords(21_300)).toBe('veintiuno mil trescientos');
    expect(seq('L 650')).toEqual(seq('seiscientos cincuenta lempiras'));
    expect(seq('L1,250.50')).toEqual(seq('mil doscientos cincuenta con cincuenta lempiras'));
    expect(seq('007')).toEqual(seq('cero cero siete'));
  });

  it('no se rompe con texto vacío o solo signos', () => {
    for (const t of ['', '   ', '¿?', '...', '🙂']) {
      const tl = textToVisemes(t);
      expect(tl.events).toEqual([]);
      expect(tl.duration).toBe(0);
    }
  });
});

describe('tiempos', () => {
  const text = 'Buenos días, bienvenida. Soy Lucía y le ayudo con su internet.';

  it('va a unos 14–15 caracteres por segundo, con pausas en los signos', () => {
    const tl = textToVisemes(text);
    const paused = tl.pauses.reduce((s, p) => s + p.end - p.start, 0);
    const rate = text.length / (tl.duration - paused);
    expect(rate).toBeGreaterThan(13);
    expect(rate).toBeLessThan(16);
    expect(tl.pauses.map((p) => p.mark)).toEqual([',', '.']);
  });

  it('los eventos van en orden y no se pisan', () => {
    const { events } = textToVisemes(text);
    for (let i = 1; i < events.length; i++) {
      expect(events[i]!.start).toBeGreaterThanOrEqual(events[i - 1]!.end - 1e-9);
      expect(events[i]!.end).toBeGreaterThan(events[i]!.start);
    }
  });

  it('se estira a cualquier duración', () => {
    const tl = fitToDuration(textToVisemes(text), 9);
    expect(tl.duration).toBe(9);
    expect(tl.events[tl.events.length - 1]!.end).toBeCloseTo(9, 5);
  });
});

/** Voz sintética: tramos sonoros [inicio, fin] en segundos. */
function envelope(duration: number, voiced: [number, number][]): Envelope {
  const hop = 0.01;
  const values = new Float32Array(Math.round(duration / hop));
  for (const [a, b] of voiced) for (let i = Math.round(a / hop); i < Math.round(b / hop); i++) values[i] = 0.6;
  return { values, hop };
}

describe('ajuste a la voz', () => {
  it('encuentra los tramos con voz y une los huecos de las oclusivas', () => {
    const segs = voicedSegments(envelope(3, [[0.2, 0.8], [0.86, 1.4], [2, 2.7]]));
    expect(segs).toHaveLength(2);
    expect(segs[0]![0]).toBeCloseTo(0.2, 5);
    expect(segs[0]![1]).toBeCloseTo(1.4, 5);
  });

  it('nadie habla durante los silencios', () => {
    const tl = fitToEnvelope(textToVisemes('Buenos días. ¿Quiere pagar su internet?'), envelope(4, [[0.3, 1.1], [1.9, 3.7]]), 4);
    for (const e of tl.events) {
      expect(e.start).toBeGreaterThanOrEqual(0.299);
      expect(e.start >= 1.101 && e.start <= 1.899).toBe(false);
    }
  });

  it('empareja la pausa del texto con la del audio aunque el ritmo no sea parejo', () => {
    // La primera frase va lenta: por proporción pura, la segunda empezaría dentro del primer tramo.
    const src = textToVisemes('Buenos días. ¿Quiere pagar su internet?');
    const tl = fitToEnvelope(src, envelope(4.4, [[0.2, 1.5], [2.2, 4]]), 4.4);
    const second = src.events.findIndex((e) => e.start >= src.pauses[0]!.end - 1e-6);
    expect(tl.events[second - 1]!.start).toBeLessThan(1.5);
    expect(tl.events[second]!.start).toBeCloseTo(2.2, 1);
  });

  it('sin voz detectable, reparte por duración', () => {
    const tl = fitToEnvelope(textToVisemes('hola'), envelope(2, []), 2);
    expect(tl.duration).toBe(2);
    expect(tl.events).toHaveLength(3);
  });
});

describe('coarticulación', () => {
  const out = new Float32Array(VISEME_COUNT);

  it('p, b y m cierran por completo y callan a las demás', () => {
    for (const word of ['papá', 'mamá', 'cabo', 'tiempo']) {
      const tl = textToVisemes(word);
      for (const e of tl.events.filter((x) => x.viseme === 'PP')) {
        sampleVisemes(tl, (e.start + e.end) / 2, out);
        expect(at(out, 'PP')).toBeGreaterThan(0.98);
        expect(at(out, 'aa') + at(out, 'O') + at(out, 'E')).toBeLessThan(0.02);
      }
    }
  });

  it('la boca se adelanta al sonido unos 60–80 ms', () => {
    const tl = fitToEnvelope(textToVisemes('hola'), envelope(1.5, [[0.5, 1.2]]), 1.5);
    const start = tl.events[0]!.start;
    expect(at(sampleVisemes(tl, start - 0.09, out), 'O')).toBe(0);
    expect(at(sampleVisemes(tl, start - 0.03, out), 'O')).toBeGreaterThan(0.15);
  });

  it('los pesos nunca suman más de uno y en silencio la boca descansa', () => {
    const tl = textToVisemes('Muchas gracias, que tenga un feliz día.');
    for (let t = -0.2; t < tl.duration + 0.4; t += 0.007) {
      sampleVisemes(tl, t, out);
      let sum = 0;
      for (const v of out) {
        expect(v).toBeGreaterThanOrEqual(0);
        sum += v;
      }
      expect(sum).toBeLessThanOrEqual(1.0001);
    }
    expect(at(sampleVisemes(tl, tl.duration + 0.3, out), 'sil')).toBe(1);
  });

  it('no da saltos entre cuadros', () => {
    const tl = textToVisemes('El problema del pago ya quedó resuelto.');
    const prev = sampleVisemes(tl, 0, new Float32Array(VISEME_COUNT)).slice();
    for (let t = 1 / 120; t < tl.duration; t += 1 / 120) {
      sampleVisemes(tl, t, out);
      for (let k = 0; k < VISEME_COUNT; k++) expect(Math.abs((out[k] ?? 0) - (prev[k] ?? 0))).toBeLessThan(0.4);
      prev.set(out);
    }
  });
});
