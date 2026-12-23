import { pbkdf2Sync } from 'node:crypto';
import { expect, it } from 'vitest';
import { deriveKey, passwordProblem } from './key.ts';

it('da la misma clave que el contrato, sin importar mayúsculas ni espacios del usuario', async () => {
  const want = pbkdf2Sync('una frase larga', 'ventanilla:v1:daniel', 600_000, 32, 'sha256').toString('hex');
  expect(await deriveKey('  Daniel ', 'una frase larga')).toBe(want);
});

it('explica qué le falta a la contraseña', () => {
  expect(passwordProblem('corta', 'daniel')).toMatch(/al menos/);
  expect(passwordProblem('daniel12345', 'Daniel')).toMatch(/usuario/);
  expect(passwordProblem('aaaaaaaaaaaa', 'daniel')).toMatch(/adivina/);
  expect(passwordProblem('café con rosquillas', 'daniel')).toBeNull();
});
