import { describe, expect, it } from 'vitest';
import { DEFAULT_PERSONA } from '@ventanilla/core';
import { sketchOf } from './rostro-dibujo.tsx';

const of = (over: Partial<typeof DEFAULT_PERSONA>) => sketchOf({ ...DEFAULT_PERSONA, ...over });

describe('el dibujo sigue la descripción', () => {
  it('cabello, barba y edad', () => {
    expect(of({}).style).toBe('recogido');
    expect(of({ look: 'cabello negro rizado natural' })).toMatchObject({ style: 'rizado', hair: '#1f1a2c' });
    expect(of({ look: 'pelo corto, barba corta' })).toMatchObject({ style: 'corto', beard: true, moustache: false });
    expect(of({ look: 'sin barba, bigote cuidado' })).toMatchObject({ beard: false, moustache: true });
    expect(of({ age: 60, look: 'amable' })).toMatchObject({ lines: true, hair: '#c9c8c6' });
  });
  it('el color de la piel no se confunde con el del cabello', () => {
    const a = of({ look: 'piel morena, cabello negro' }).skin;
    expect(a).not.toEqual(of({ look: 'piel negra, cabello negro' }).skin);
    expect(a).toEqual(of({ look: 'morena, cabello blanco' }).skin);
  });
  it('distingue el saco de la blusa', () => {
    expect(of({ clothes: 'saco vino y blusa crema' })).toMatchObject({ coat: '#8a2d3c', shirt: '#efe3c8' });
    expect(of({ clothes: 'camisa celeste de manga larga' })).toMatchObject({ coat: null, shirt: '#a9c8ee' });
  });
  it('lo que no entiende no lo rompe', () => {
    expect(of({ look: '¿?', clothes: '¿?', wall: '¿?' })).toMatchObject({ coat: null, style: 'suelto' });
  });
});
