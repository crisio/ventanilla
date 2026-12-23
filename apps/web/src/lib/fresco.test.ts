import { describe, expect, it } from 'vitest';
import { isNewer } from './fresco.ts';

const page = (js: string, css: string) => `<link rel="stylesheet" href="/ventanilla/assets/${css}"><script type="module" crossorigin src="/ventanilla/assets/${js}"></script>`;

describe('saber si hay una versión nueva', () => {
  const mine = `<html>${page('demo-a1.js', 'demo-b2.css')}<link rel="modulepreload" href="/ventanilla/assets/extra-c3.js"></html>`;
  it('la misma página no es nueva, aunque la de aquí ya haya cargado más cosas', () => expect(isNewer(page('demo-a1.js', 'demo-b2.css'), mine)).toBe(false));
  it('se nota si cambió el código o solo los estilos', () => {
    expect(isNewer(page('demo-z9.js', 'demo-b2.css'), mine)).toBe(true);
    expect(isNewer(page('demo-a1.js', 'demo-z9.css'), mine)).toBe(true);
  });
  it('un wifi que contesta con su propia página no cuenta', () => expect(isNewer('<h1>Regístrese</h1>', mine)).toBe(false));
});
