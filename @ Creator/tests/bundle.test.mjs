/*
 * Purpose: tests for the single-file Worker: the bundler's rules, that the stored file of the current version is fresh, that every
 *   older stored version is a complete module, and that the bundle passes the same end-to-end Worker tests as the source does.
 * Added: v1.1.2 (v1.2.1 layout: `worker/worker.js` is the latest, `worker/history/` keeps every version)
 * Notes: the last test starts a second Node test run with WORKER_BUNDLE=1 (see helpers/target.mjs), so the file the owner pastes into
 *   Cloudflare is what gets tested, not only the modules it was made from.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildBundle, WORKER_DIR, CREATOR_DIR, historyFile } from '../tools/bundle.mjs';
import { currentVersion, bundlePath } from './helpers/target.mjs';

function sourceDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-test-'));
  fs.writeFileSync(path.join(dir, 'version.js'), "export const VERSION = '9.9.9';\n");
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

test('bundler: modules keep their own scope (the same local name twice is fine), comments stay, aliases work', () => {
  const dir = sourceDir({
    'index.js': "import { a as first } from './one.js';\nimport { b } from './two.js';\n/* keep me */\nexport default { fetch() { return first + b; } };\n",
    'one.js': "import { VERSION } from './version.js';\nconst shared = 1;\nexport const a = shared + 1; // one\nexport function v() { return VERSION; }\n",
    'two.js': "const shared = 40;\nexport async function helper() { return shared; }\nexport class K {}\nexport const b = shared;\n",
  });
  const { version, code, modules } = buildBundle(dir);
  assert.equal(version, '9.9.9');
  assert.deepEqual(modules.at(-1), 'index.js');
  assert.ok(modules.indexOf('version.js') < modules.indexOf('one.js'));
  assert.ok(code.includes('/* keep me */') && code.includes('// one'));
  const file = path.join(dir, 'out.mjs');
  fs.writeFileSync(file, code);
  return import(`file://${file}`).then((m) => assert.equal(m.default.fetch(), 42));
});

test('bundler: the same source always gives the same bytes', () => {
  assert.equal(buildBundle().code, buildBundle().code);
});

test('bundler: unsupported syntax stops with a clear message', () => {
  assert.throws(() => buildBundle(sourceDir({ 'index.js': "import x from './a.js';\nexport default {};\n", 'a.js': 'export const y = 1;\n' })), /import form this bundler does not handle/);
  assert.throws(() => buildBundle(sourceDir({ 'index.js': "export { z };\nconst z = 1;\n" })), /export lists are not supported/);
  assert.throws(() => buildBundle(sourceDir({ 'index.js': "import { p } from './a.js';\nexport default {};\n", 'a.js': "import { q } from './index.js';\nexport const p = 1;\n" })), /import cycle/);
});

test('the stored single file of the current version is fresh and starts with its own instructions', () => {
  const stored = fs.readFileSync(bundlePath(), 'utf8');
  assert.equal(stored, buildBundle().code, 'run: node "@ Creator/tools/bundle.mjs"');
  assert.match(stored, new RegExp(`^/\\*\\n \\* SendTurzo Worker, version ${currentVersion().replace(/\./g, '\\.')}`));
  assert.match(stored, /export default __modules\['index\.js'\]\.default;\n$/);
  assert.ok(!/\bimport\s/.test(stored.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'no import statements are left');
});

test('the history copy of the current version is byte for byte the latest file', () => {
  assert.equal(fs.readFileSync(historyFile(currentVersion()), 'utf8'), fs.readFileSync(bundlePath(), 'utf8'));
});

test('every stored version is a complete single-file module with a default fetch handler', async () => {
  const files = fs.readdirSync(path.join(WORKER_DIR, 'history')).filter((name) => /^worker-v\d+\.\d+\.\d+\.js$/.test(name));
  assert.ok(files.includes(`worker-v${currentVersion()}.js`));
  for (const name of files) {
    const module = await import(`file://${path.join(WORKER_DIR, 'history', name)}`);
    assert.equal(typeof module.default.fetch, 'function', name);
    const res = await module.default.fetch(new Request('https://w.example/health'), { PUBLIC_SITE: 'https://x.example' });
    assert.equal((await res.json()).version, name.slice('worker-v'.length, -3), `${name} reports its own version`);
  }
});

test('the bundle passes the same end-to-end Worker tests as the source (WORKER_BUNDLE=1)', () => {
  const env = { ...process.env, WORKER_BUNDLE: '1' };
  delete env.NODE_TEST_CONTEXT; // let the child run as its own test run
  const here = path.join(CREATOR_DIR, 'tests');
  const res = spawnSync(process.execPath, ['--test', path.join(here, 'admin-flow.test.mjs'), path.join(here, 'worker.test.mjs')], { env, encoding: 'utf8' });
  const summary = (res.stdout.match(/^# (tests|pass|fail) \d+$/gm) || []).join(', ');
  assert.equal(res.status, 0, `bundle run failed (${summary})\n${res.stdout.split('\n').filter((l) => /^not ok|AssertionError|expected|actual/.test(l)).join('\n')}`);
  assert.match(summary, /# tests (2\d|[3-9]\d)/, 'the bundle run really executed the suites');
});
