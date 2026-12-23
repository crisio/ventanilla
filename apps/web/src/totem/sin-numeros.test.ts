import { spellDigits } from '@ventanilla/core';
import { describe, expect, it } from 'vitest';
import { withoutDigits } from './sin-numeros.ts';

describe('la frase grabada, sin el número que alguien marcó', () => {
  it('quita el código que se repite en voz alta', () => {
    expect(withoutDigits(`${spellDigits('9047')}. Un momento, busco su cuenta.`)).toBe('Un momento, busco su cuenta.');
  });
  it('quita el teléfono', () => {
    expect(withoutDigits(`Anotado. Le van a llamar al ${spellDigits('9876')}. ${spellDigits('5432')}. ¿Le ayudo con algo más?`)).toBe('Anotado. ¿Le ayudo con algo más?');
  });
  it('no toca lo demás', () => {
    for (const s of ['Son dos. ¿Las pagamos?', 'Dígame su código de cliente. Son cuatro números y viene arriba en su recibo.']) expect(withoutDigits(s)).toBe(s);
  });
});
