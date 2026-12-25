/*
 * Purpose: unit tests for the pure gate rules in tools/gate/rules.mjs.
 * Added: v1.0.0
 * Notes: sample secrets and emoji are built from pieces so this file itself stays clean for the gate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../tools/gate/rules.mjs';

const ALLOW = { storage: new Set(['public/js/core/store.js']), logging: new Set(['public/js/core/log.js']) };

test('lineOf counts lines from 1', () => {
  assert.equal(R.lineOf('a\nb\nc', 0), 1);
  assert.equal(R.lineOf('a\nb\nc', 4), 3);
});

test('emoji: finds pictographs, ignores symbols and Bangla', () => {
  const grin = String.fromCodePoint(0x1f600);
  assert.equal(R.findEmoji(`ok\nbad ${grin}`)[0].line, 2);
  assert.equal(R.findEmoji('arrow \u2192 check \u2713 copyright \u00a9 \u09ac\u09be\u0982\u09b2\u09be').length, 0);
});

test('secrets: detects known token shapes only', () => {
  assert.equal(R.findSecrets('key = "' + 'AIza' + 'x'.repeat(35) + '"').length, 1);
  assert.equal(R.findSecrets('-----BEGIN ' + 'PRIVATE KEY-----').length, 1);
  assert.equal(R.findSecrets('{"type": "service' + '_account"}').length, 1);
  assert.equal(R.findSecrets('ya29.' + 'a'.repeat(30)).length, 1);
  assert.equal(R.findSecrets('1:' + '1'.repeat(10) + ':web:' + 'a'.repeat(16)).length, 1);
  assert.equal(R.findSecrets('const note = "no secrets in this line"').length, 0);
});

test('env: parse, filter and match private values', () => {
  const env = R.parseEnv('# c\nA=short\nB="a-long-private-value-1"\nC=<placeholder-value-here>\nWORKER_URL=https://example.workers.dev/x\n\nD = spaced-private-value-22');
  assert.equal(env.B, 'a-long-private-value-1');
  const values = R.privateValuesFrom(env);
  assert.deepEqual(values.map((v) => v.key).sort(), ['B', 'D']);
  assert.equal(R.findPrivateValues('x\nuse a-long-private-value-1 here', values)[0].line, 2);
  assert.equal(R.findPrivateValues('nothing', values).length, 0);
});

test('forbidden APIs: flagged in code, ignored in comments', () => {
  const bad = 'el.' + 'innerHTML = x;';
  assert.equal(R.findForbiddenApis(bad, 'public/js/a.js', ALLOW).length, 1);
  assert.equal(R.findForbiddenApis('// do not use ' + bad + '\nconst a = 1;', 'public/js/a.js', ALLOW).length, 0);
  assert.equal(R.findForbiddenApis('/* ' + bad + ' */ const a = 1;', 'public/js/a.js', ALLOW).length, 0);
  assert.equal(R.findForbiddenApis('ev' + 'al("1")', 'public/js/a.js', ALLOW).length, 1);
  assert.equal(R.findForbiddenApis('retrieval(1)', 'public/js/a.js', ALLOW).length, 0);
  assert.equal(R.findForbiddenApis('setTimeout(() => 1, 5)', 'public/js/a.js', ALLOW).length, 0);
});

test('forbidden APIs: storage and console only in their allowed files', () => {
  const storage = 'local' + 'Storage.getItem("a")';
  assert.equal(R.findForbiddenApis(storage, 'public/js/a.js', ALLOW).length, 1);
  assert.equal(R.findForbiddenApis(storage, 'public/js/core/store.js', ALLOW).length, 0);
  assert.equal(R.findForbiddenApis('console.log(1)', 'worker/src/a.js', ALLOW).length, 1);
  assert.equal(R.findForbiddenApis('console.log(1)', 'public/js/core/log.js', ALLOW).length, 0);
});

test('header comment: needs Purpose and a version', () => {
  assert.equal(R.checkHeader('/*\n * Purpose: x\n * Added: v1.0.0\n */\nconst a = 1;', 'a.js'), null);
  assert.equal(R.checkHeader('// Purpose: x. Added: v1.0.0\n// Notes: y\nconst a = 1;', 'a.mjs'), null);
  assert.equal(R.checkHeader('#!/usr/bin/env bash\n# Purpose: x\n# Added: v1.0.0\nset -e', 'a.sh'), null);
  assert.equal(R.checkHeader('<!doctype html>\n<!-- Purpose: x. Added: v1.0.0 -->\n<html>', 'a.html'), null);
  assert.match(R.checkHeader('const a = 1;', 'a.js'), /missing header/);
  assert.match(R.checkHeader('/* Added: v1.0.0 */', 'a.css'), /Purpose/);
  assert.match(R.checkHeader('/* Purpose: x */', 'a.css'), /version/);
});

test('size verdicts follow the 500 and 800 line limits', () => {
  assert.equal(R.sizeVerdict(500), 'ok');
  assert.equal(R.sizeVerdict(501), 'warn');
  assert.equal(R.sizeVerdict(801), 'fail');
});

test('html: inline script, style, handlers and external hosts are flagged', () => {
  const page = (body) => `<!doctype html><html><head><meta name="robots" content="noindex, nofollow">${body}</head></html>`;
  assert.equal(R.checkHtml(page('<script src="/js/a.js" type="module"></script>')).length, 0);
  assert.equal(R.checkHtml(page('<script>1</script>')).length, 1);
  assert.equal(R.checkHtml(page('<style>a{}</style>')).length, 1);
  assert.equal(R.checkHtml(page('<p style="color:red">x</p>')).length, 1);
  assert.equal(R.checkHtml(page('<button onclick="go()">x</button>')).length, 1);
  assert.equal(R.checkHtml(page('<script src="https://accounts.google.com/gsi/client"></script>')).length, 0);
  assert.equal(R.checkHtml(page('<script src="https://cdn.example.com/a.js"></script>')).length, 1);
  assert.equal(R.checkHtml(page('<img src="https://example.com/a.png">')).length, 1);
  assert.equal(R.checkHtml('<html><head></head></html>').length, 1);
});

test('i18n: key and placeholder parity', () => {
  const en = { a: { b: 'Hi {name}' }, c: 'x' };
  assert.deepEqual(R.compareI18n(en, { a: { b: 'Salam {name}' }, c: 'y' }), { onlyEn: [], onlyBn: [], placeholderMismatch: [] });
  const diff = R.compareI18n(en, { a: { b: 'Salam {nam}' }, d: 'z' });
  assert.deepEqual(diff.onlyEn, ['c']);
  assert.deepEqual(diff.onlyBn, ['d']);
  assert.deepEqual(diff.placeholderMismatch, ['a.b']);
});

test('versions: parse, order and pick the latest', () => {
  assert.equal(R.swVersion("const VERSION = '1.0.0';"), '1.0.0');
  assert.equal(R.swVersion('nothing'), null);
  assert.equal(R.workerVersion("export const VERSION = '1.2.3';"), '1.2.3');
  assert.ok(R.compareSemver('1.10.0', '1.9.9') > 0);
  assert.equal(R.latestCommitVersion(['v0.0.0-start-pack-commit.txt', 'v1.0.0-commit.txt', 'v1.0.1-commit.txt', 'v1.0.10-commit.txt']), '1.0.10');
  assert.equal(R.latestCommitVersion([]), null);
  const ctx = '## Entry 2026-12-14 - Planning\n- x\n## Entry 2026-12-15 - v1.0.0 build\n- y\n';
  assert.equal(R.latestContextVersion(ctx), '1.0.0');
});

test('database rules must be deny-all', () => {
  assert.equal(R.checkRulesJson({ rules: { '.read': false, '.write': false } }), null);
  assert.match(R.checkRulesJson({ rules: { '.read': true, '.write': false } }), /deny-all/);
  assert.match(R.checkRulesJson({ rules: { '.read': false, '.write': false, snd: {} } }), /child/);
  assert.match(R.checkRulesJson({}), /rules/);
});

test('CSP checks', () => {
  const good = "default-src 'self'; script-src 'self'; connect-src 'self' https://w.example.workers.dev; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  assert.deepEqual(R.checkCsp(good, 'https://w.example.workers.dev'), []);
  assert.equal(R.checkCsp(good, 'https://other.example.workers.dev').length, 1);
  assert.ok(R.checkCsp(good.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"), null).length >= 1);
  assert.ok(R.checkCsp(good.replace("script-src 'self'", "script-src 'self' https://cdn.example.com"), null).length >= 1);
  assert.ok(R.checkCsp(good.replace("frame-ancestors 'none'", ''), null).length >= 1);
  assert.deepEqual(R.checkCsp(good.replace("script-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client"), null), []);
});

test('hosting header rule must carry every security header', () => {
  const headers = [
    ['Content-Security-Policy', "default-src 'self'"], ['Referrer-Policy', 'no-referrer'], ['X-Content-Type-Options', 'nosniff'],
    ['X-Frame-Options', 'DENY'], ['X-Robots-Tag', 'noindex, nofollow'], ['Permissions-Policy', 'camera=()'], ['Cross-Origin-Opener-Policy', 'same-origin'],
  ].map(([key, value]) => ({ key, value }));
  assert.deepEqual(R.checkHostingHeaders([{ source: '**', headers }]), []);
  assert.equal(R.checkHostingHeaders([]).length, 1);
  assert.equal(R.checkHostingHeaders([{ source: '**', headers: headers.slice(1) }]).length, 1);
  const wrong = headers.map((h) => (h.key === 'Referrer-Policy' ? { ...h, value: 'origin' } : h));
  assert.equal(R.checkHostingHeaders([{ source: '**', headers: wrong }]).length, 1);
});

/* ---------- v1.1.0: third-party path rule and API base ---------- */

const WORKER = 'https://sendturzo.programs-turzo.workers.dev';
const csp = (value) => [{ key: 'Content-Security-Policy', value }];
const BASE_CSP = `default-src 'self'; script-src 'self'; connect-src 'self' ${WORKER}`;
const HUB_CSP = `default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; connect-src 'self' ${WORKER} https://accounts.google.com/gsi/`;

test('third-party paths: the Worker is not third party, /admin/** may add Google hosts', () => {
  const rules = [{ source: '**', headers: csp(BASE_CSP) }, { source: '/admin{,/**}', headers: csp(HUB_CSP) }];
  assert.deepEqual(R.checkThirdPartyPaths(rules, WORKER), []);
});

test('third-party paths: the global CSP and other paths may not name a third-party host', () => {
  const global = [{ source: '**', headers: csp(HUB_CSP) }];
  assert.match(R.checkThirdPartyPaths(global, WORKER)[0], /global CSP script-src names the third-party host https:\/\/accounts\.google\.com/);
  const other = [{ source: '**', headers: csp(BASE_CSP) }, { source: '/send/**', headers: csp(HUB_CSP) }];
  assert.match(R.checkThirdPartyPaths(other, WORKER)[0], /only \/admin\{,\/\*\*\} may add third-party hosts/);
});

test('third-party paths: /send may connect to Google Drive, and only connect (v1.3.1)', () => {
  const rule = (value) => [{ source: '/send{,/**}', headers: [{ key: 'Content-Security-Policy', value }] }];
  assert.deepEqual(R.checkThirdPartyPaths(rule("connect-src 'self' https://www.googleapis.com"), WORKER), []);
  assert.equal(R.checkThirdPartyPaths(rule("script-src https://www.googleapis.com"), WORKER).length, 1);
  assert.equal(R.checkThirdPartyPaths(rule("connect-src https://example.com"), WORKER).length, 1);
});

test('the sender page is allowed to reach Google Drive (v1.3.1: without this every upload was blocked)', async () => {
  const { readFile } = await import('node:fs/promises');
  const hosting = JSON.parse(await readFile(new URL('../../../firebase.json', import.meta.url))).hosting;
  const rule = hosting.headers.find((h) => h.source === '/send{,/**}');
  const csp = rule.headers.find((h) => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /connect-src [^;]*https:\/\/www\.googleapis\.com/);
});

test('third-party paths: a host outside the allow-list is refused even on /admin/**', () => {
  const rules = [{ source: '/admin{,/**}', headers: csp(`${HUB_CSP}; img-src https://cdn.example`) }];
  assert.match(R.checkThirdPartyPaths(rules, WORKER)[0], /cdn\.example is not on the host allow-list/);
});

test('api base: read from api.js text', () => {
  assert.equal(R.apiBaseOf("export const API_BASE = 'https://w.example';"), 'https://w.example');
  assert.equal(R.apiBaseOf('export const API_BASE = "https://w.example";'), 'https://w.example');
  assert.equal(R.apiBaseOf('const x = 1;'), null);
});

test('null inserts: a null, undefined or false child of append/replaceChildren is flagged, a safe call is not', () => {
  const bad = [
    "host.replaceChildren(a ? el('p') : null, b);",
    "host.replaceChildren(\n  ready ? null : el('div', { class: 'x: y' }),\n  list);",
    "host.append(first && el('p'), x);",
    "node.append(null);",
    "node.prepend(thing ? el('i') : undefined);",
  ];
  for (const code of bad) assert.equal(R.findNullInserts(code).length >= 1, true, code);
  const ok = [
    "fill(host, a ? el('p') : null, b);",
    "add(host, first && el('p'));",
    "host.append(el('p', { disabled: ready ? null : true }), x);",
    "host.append(...items.map(row));",
    "const note = 'host.append(null)'; // host.append(null)",
    "list.append(el('li', { class: ok ? 'a' : 'b' }));",
  ];
  for (const code of ok) assert.deepEqual(R.findNullInserts(code), [], code);
});

test('verification file: only the exact line Google gives is accepted, and only for the file name it carries', () => {
  assert.equal(R.isVerificationFile('public/google5dd27a94fc81c504.html'), true);
  assert.equal(R.isVerificationFile('public/index.html'), false);
  assert.equal(R.isVerificationFile('public/google5dd27a94fc81c50.html'), false, '16 hex digits');
  assert.equal(R.isVerificationFile('public/x/google5dd27a94fc81c504.html'), false);
  const file = 'public/google5dd27a94fc81c504.html';
  assert.equal(R.checkVerificationFile('google-site-verification: google5dd27a94fc81c504.html', file), null);
  assert.equal(R.checkVerificationFile('google-site-verification: google5dd27a94fc81c504.html\n', file), null);
  assert.match(R.checkVerificationFile('<!-- header -->\ngoogle-site-verification: google5dd27a94fc81c504.html', file), /exactly/);
  assert.match(R.checkVerificationFile('google-site-verification: google0000000000000000.html', file), /exactly/);
});

test('string keys: literal admin and hub keys are found, built ones are skipped', () => {
  const hits = R.findStringKeys("t('admin.links.title'); ctx.t(\"hub.pin.expired\"); t(`admin.nav.${x}`); t('send.ready.title'); other('admin.x')");
  assert.deepEqual(hits.map((h) => h.key), ['admin.links.title', 'hub.pin.expired']);
});

/* ---------- v1.3.0 (RULES A10): inline styles only on the admin path, never inline scripts ---------- */
test('A10: unsafe-inline in style-src is allowed only when the admin path rule asks for it', () => {
  const withStyle = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://www.gstatic.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  assert.ok(R.checkCsp(withStyle, null).length >= 1, 'refused on any other path');
  assert.deepEqual(R.checkCsp(withStyle, null, { styleInline: true }), []);
  assert.ok(R.checkCsp(withStyle.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"), null, { styleInline: true }).length >= 1, 'inline scripts stay refused');
  assert.deepEqual(R.INLINE_STYLE_PATHS, ['/admin{,/**}']);
});
