import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createConfig, readConfig, saveSecret } from '../src/config.ts';

let dir: string;
let file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'puente-')); file = join(dir, 'puente.json'); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('puente.json', () => {
  it('nace con claves propias, solo para su dueño, y no se pisa', () => {
    const c = createConfig(file, ['https://totem.ejemplo.hn/totem/']);
    assert.deepEqual(c.origenes, ['https://totem.ejemplo.hn']);
    assert.match(c.token, /^[0-9a-f]{32}$/);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.throws(() => createConfig(file, ['https://totem.ejemplo.hn']), /Ya existe/);
  });

  it('solo acepta sitios con https, salvo el propio equipo', () => {
    for (const bad of ['http://totem.ejemplo.hn', 'totem.ejemplo.hn', '*', 'http://localhost.ejemplo.hn']) assert.throws(() => createConfig(file, [bad]), /no sirve como origen/);
    assert.deepEqual(createConfig(file, ['http://localhost:5173', 'http://totem.localhost:5173']).origenes, ['http://localhost:5173', 'http://totem.localhost:5173']);
  });

  it('cambia solo el secreto, y rechaza uno incompleto', () => {
    const before = createConfig(file, ['https://totem.ejemplo.hn']);
    writeFileSync(file, JSON.stringify({ ...before, terminal: 'banco' }), { mode: 0o600 });
    saveSecret(file, `  ${'ab'.repeat(32)}\n`);
    assert.deepEqual(readConfig(file), { ...before, terminal: 'banco', secreto: 'ab'.repeat(32) });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const kept = readFileSync(file, 'utf8');
    assert.throws(() => saveSecret(file, 'ab'.repeat(31)), /no está completo/);
    assert.equal(readFileSync(file, 'utf8'), kept);
  });
});
