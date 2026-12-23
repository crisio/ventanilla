/**
 * El script de despliegue contra una Cloudflare de mentira: la API contesta desde aquí y un
 * `npx` falso anota lo que se iba a publicar. Corre aparte de las demás, que viven en workerd.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

const has = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = ['bash', 'jq', 'curl'].every(has) ? false : 'hacen falta bash, jq y curl';

const script = resolve(import.meta.dirname, '../scripts/desplegar.sh');
const SITE = 'https://su-usuario.github.io';
const COMPANY = JSON.stringify({ name: 'Internet de Prueba', knowledge: 'Plan de 60 megas a L 700.', schedule: { timeZone: 'America/Tegucigalpa', days: [null, ...Array(6).fill({ open: 480, close: 1020 })] } });
const plain = (o) => Object.entries(o).map(([name, text]) => ({ name, text, type: 'plain_text' }));

let tmp, server, base;
/** Lo que contesta Cloudflare: `published` es lo que ya está arriba; `null`, que no hay nada. */
let published, broken, installed;
before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'desplegar-'));
  writeFileSync(join(tmp, 'npx'), `#!/usr/bin/env node
const { appendFileSync, copyFileSync, writeFileSync } = require('node:fs');
const a = process.argv.slice(2);
appendFileSync(process.env.HECHO, JSON.stringify(a) + '\\n');
if (a[1] === 'd1' && a[2] === 'list') {
  if (process.env.SIN_D1) { console.log('You are logged in with alguien@correo.prueba'); console.error('Authentication error [code: 10000]'); process.exit(1); }
  console.log('[{"name":"ventanilla","uuid":"id-de-la-base"}]');
}
const secrets = a.indexOf('--secrets-file');
if (secrets > 0) copyFileSync(a[secrets + 1], process.env.HECHO + '.secretos');
if (a[1] === 'deploy') writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, JSON.stringify({ type: 'deploy', targets: [process.env.SITIO] }));
`);
  // Un gh falso: DESPLIEGUES trae lo que GitHub tiene anotado, del más nuevo al más viejo.
  writeFileSync(join(tmp, 'gh'), `#!/usr/bin/env bash
[ -z "$GH_CAIDO" ] || { echo 'HTTP 502' >&2; exit 1; }
case "$2" in
  repos/su/repo/deployments\\?environment=servidor*) jq '[.[] | {id}]' <<<"$DESPLIEGUES" ;;
  repos/su/repo/deployments/*/statuses) id=\${2#*deployments/}; jq --argjson id "\${id%/statuses}" '.[] | select(.id == $id).statuses' <<<"$DESPLIEGUES" ;;
esac | jq -r "$4"
`);
  for (const f of ['npx', 'gh']) chmodSync(join(tmp, f), 0o755);
  server = createServer((q, r) => {
    const say = (status, o) => r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    const ok = (result) => say(200, { success: true, errors: [], result });
    if (q.url.startsWith('/accounts?')) return ok([{ id: 'cuenta' }]);
    if (q.url.endsWith('/workers/subdomain')) return ok({ subdomain: 'prueba' });
    if (q.url.endsWith('/scripts/ventanilla-api/settings')) {
      if (broken) return say(403, { success: false, errors: [{ code: 10000 }] });
      return published ? ok({ bindings: published }) : say(404, { success: false, errors: [{ code: 10007 }] });
    }
    if (q.url === '/api/estado') return say(200, { ok: true, installed });
    say(404, {});
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { published = null; broken = false; installed = true; });

let run = 0;
/** Corre el script solo con esas variables. `vars`: lo publicado, o `null` si no llegó a publicar. */
async function deploy(env = {}) {
  const did = join(tmp, `hecho-${++run}`);
  const p = spawn('bash', [script], { env: { PATH: `${tmp}${delimiter}${process.env.PATH}`, HOME: tmp, CLOUDFLARE_API_BASE_URL: base, CLOUDFLARE_API_TOKEN: 'falsa', PAUSA: '0', HECHO: did, SITIO: base, ...env } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((done) => p.on('close', done));
  const calls = existsSync(did) ? readFileSync(did, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  const sent = calls.find((c) => c[1] === 'deploy');
  const vars = sent && Object.fromEntries(sent.flatMap((x, i) => (sent[i - 1] === '--var' ? [[x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]] : [])));
  const secrets = existsSync(`${did}.secretos`) ? JSON.parse(readFileSync(`${did}.secretos`, 'utf8')) : {};
  return { code, out, calls, vars: vars ?? null, secrets };
}

test('la primera vez publica lo que se le da', { skip }, async () => {
  const r = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.vars, { ALLOWED_ORIGINS: SITE, COMPANY });
  assert.match(r.out, /API desplegada/);
});

test('sin variables, conserva el sitio, la empresa y el modo de cobro ya publicados', { skip }, async () => {
  published = plain({ ALLOWED_ORIGINS: SITE, COMPANY, PAYMENTS_MODE: 'puente' });
  const r = await deploy();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.vars, { ALLOWED_ORIGINS: SITE, COMPANY, PAYMENTS_MODE: 'puente' });
  assert.match(r.out, /Se conserva la dirección del sitio/);

  const other = await deploy({ ALLOWED_ORIGINS: 'https://totem.su-dominio.hn', COMPANY: '{}', PAYMENTS_MODE: 'simulado' });
  assert.deepEqual(other.vars, { ALLOWED_ORIGINS: 'https://totem.su-dominio.hn', COMPANY: '{}', PAYMENTS_MODE: 'simulado' });
  assert.doesNotMatch(other.out, /incompleta/);
});

test('sin sitio aquí ni publicado, se detiene antes de tocar nada', { skip }, async () => {
  for (const p of [null, [...plain({ ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173', PAYMENTS_MODE: 'simulado' }), { name: 'COMPANY', type: 'json', json: {} }]]) {
    published = p;
    const r = await deploy({ COMPANY });
    assert.equal(r.code, 1);
    assert.match(r.out, /Falta ALLOWED_ORIGINS/);
    assert.deepEqual(r.calls, []);
  }
});

test('si no se puede leer lo publicado, solo sigue con las tres variables', { skip }, async () => {
  broken = true;
  const all = { ALLOWED_ORIGINS: SITE, PAYMENTS_MODE: 'puente', COMPANY };
  for (const name of Object.keys(all)) {
    const r = await deploy({ ...all, [name]: '' });
    assert.equal(r.code, 1, name);
    assert.match(r.out, /No se pudo leer lo publicado/);
    assert.equal(r.vars, null);
  }
  assert.deepEqual((await deploy(all)).vars, all);
});

test('una empresa mal escrita no se publica', { skip }, async () => {
  const good = JSON.parse(COMPANY);
  const bad = [
    [COMPANY.replace('","', '" "'), /no es JSON válido/],
    [COMPANY.replace('Plan', 'Plan\n'), /no es JSON válido/],
    [`[${COMPANY}]`, /no es JSON válido/],
    [JSON.stringify({ ...good, schedule: { ...good.schedule, days: [null] } }), /Revise COMPANY\.schedule/],
    [JSON.stringify({ ...good, schedule: { ...good.schedule, timeZone: 'Honduras/Gracias' } }), /Revise COMPANY\.schedule/],
    [JSON.stringify({ ...good, name: '', knowledge: 'a'.repeat(8001) }), /Revise COMPANY\.name, COMPANY\.knowledge/],
  ];
  for (const [value, why] of bad) {
    const r = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY: value });
    assert.equal(r.code, 1, value.slice(0, 80));
    assert.match(r.out, why);
    assert.deepEqual(r.calls, []);
  }
  // Incompleta sí se vale, pero se avisa: esos precios saldrían de la demostración.
  const r = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY: '{"name":"Internet de Prueba"}' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /No trae schedule, knowledge/);
});

test('una dirección con ruta no se publica: ninguna página podría conectarse', { skip }, async () => {
  for (const value of ['https://su-usuario.github.io/ventanilla/', 'su-usuario.github.io', 'https://uno.hn;https://dos.hn', `${SITE},https://dos.hn/x`]) {
    const r = await deploy({ ALLOWED_ORIGINS: value, COMPANY });
    assert.equal(r.code, 1, value);
    assert.match(r.out, /ALLOWED_ORIGINS no sirve/);
    assert.deepEqual(r.calls, []);
  }
  const two = await deploy({ ALLOWED_ORIGINS: 'https://uno.hn, https://Dos.hn:8443/', COMPANY });
  assert.equal(two.code, 0, two.out);
});

test('un salto de línea pegado a la ficha no la echa a perder', { skip }, async () => {
  const r = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY, CLOUDFLARE_API_TOKEN: 'falsa\n' });
  assert.equal(r.code, 0, r.out);
});

test('a una ficha sin permiso de D1 se le dice cuál le falta, también en GitHub', { skip }, async () => {
  const r = await deploy({ ALLOWED_ORIGINS: SITE, SIN_D1: '1', GITHUB_ACTIONS: 'true' });
  assert.equal(r.code, 1);
  assert.match(r.out, /^::error title=No se pudo leer D1::.*Account → D1 → Edit/m);
  assert.match(r.out, /Authentication error/);
  // El registro de un repositorio público lo lee cualquiera.
  assert.doesNotMatch(r.out, /correo\.prueba/);
  assert.equal(r.vars, null);
});

test('la llave que protege las contraseñas se inventa sola, una vez y sin enseñarla', { skip }, async () => {
  const r = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY, SETUP_TOKEN: 'la-de-instalar' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.secrets.AUTH_PEPPER, /^[0-9a-f]{64}$/);
  assert.equal(r.secrets.SETUP_TOKEN, 'la-de-instalar');
  assert.ok(!r.out.includes(r.secrets.AUTH_PEPPER));
  const again = await deploy({ ALLOWED_ORIGINS: SITE, COMPANY, GITHUB_ACTIONS: 'true' });
  assert.notEqual(again.secrets.AUTH_PEPPER, r.secrets.AUTH_PEPPER);
  // En GitHub se tapa en el registro; esa es la única línea que la nombra.
  assert.deepEqual(again.out.split('\n').filter((l) => l.includes(again.secrets.AUTH_PEPPER)), [`::add-mask::${again.secrets.AUTH_PEPPER}`]);

  // Un Worker que ya la tiene: cambiarla dejaría a todos afuera.
  published = [...plain({ ALLOWED_ORIGINS: SITE }), { name: 'AUTH_PEPPER', type: 'secret_text' }];
  assert.deepEqual((await deploy({ COMPANY })).secrets, {});
  // Publicado sin ella: se le pone.
  published = plain({ ALLOWED_ORIGINS: SITE });
  assert.match((await deploy({ COMPANY })).secrets.AUTH_PEPPER, /^[0-9a-f]{64}$/);
  // La que viene de GitHub manda.
  assert.equal((await deploy({ COMPANY, AUTH_PEPPER: 'la-mia' })).secrets.AUTH_PEPPER, 'la-mia');
  // Sin saber qué hay publicado, no se toca.
  broken = true;
  const blind = await deploy({ ALLOWED_ORIGINS: SITE, PAYMENTS_MODE: 'puente', COMPANY });
  assert.equal(blind.code, 0, blind.out);
  assert.deepEqual(blind.secrets, {});
});

test('sin nadie instalado, dice si falta SETUP_TOKEN o si ya se puede entrar', { skip }, async () => {
  installed = false;
  assert.match((await deploy({ ALLOWED_ORIGINS: SITE, COMPANY })).out, /Falta SETUP_TOKEN/);
  assert.match((await deploy({ ALLOWED_ORIGINS: SITE, COMPANY, SETUP_TOKEN: 'x' })).out, /Falta crear a la supervisora/);
  published = [...plain({ ALLOWED_ORIGINS: SITE }), { name: 'SETUP_TOKEN', type: 'secret_text' }];
  assert.match((await deploy({ COMPANY })).out, /Falta crear a la supervisora/);
});

test('el sitio encuentra la API en los despliegues anotados', { skip }, () => {
  const where = (list, env = {}) => execFileSync('bash', [resolve(import.meta.dirname, '../scripts/direccion.sh')], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: `${tmp}${delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'su/repo', DESPLIEGUES: JSON.stringify(list), ...env },
  });
  const ok = (id, environment_url) => ({ id, statuses: [{ state: 'inactive', environment_url }, { state: 'success', environment_url }, { state: 'in_progress', environment_url: '' }] });
  assert.equal(where([]), '');
  assert.equal(where([ok(7, 'https://api.uno.workers.dev/')]), 'https://api.uno.workers.dev\n');
  // El último falló o no dejó dirección: vale el anterior.
  assert.equal(where([{ id: 9, statuses: [{ state: 'failure', environment_url: 'https://no.workers.dev' }] }, ok(8, ''), ok(7, 'https://api.uno.workers.dev')]), 'https://api.uno.workers.dev\n');
  // GitHub caído: se detiene en vez de publicar la demostración encima del sitio de verdad.
  assert.throws(() => where([], { GH_CAIDO: '1' }));
});
