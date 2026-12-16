/*
 * Purpose: tests for the browser-side logic that needs no DOM: storage wrapper, language resolver and strings, idle clock,
 *   PIN reducer, soft deterrent, API wrapper, theme choice, relative time, and consistency checks between code and i18n files.
 * Added: v1.1.0
 * Notes: runs in Node with fakes. The DOM screens are covered by the manual checks in docs/TESTING.md (v1.1 section).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../public/js/core/store.js';
import { resolveLang, fromDevice, fromCountry, translate, lookup, SUPPORTED } from '../public/js/core/lang.js';
import { idleState, shouldPing, needsRefreshBeforeCall, clock, IDLE_MS } from '../public/js/core/idle.js';
import { pinReduce, emptyPin, isComplete } from '../public/js/hub/pin-state.js';
import { shouldBlockKey, isEditable } from '../public/js/core/deterrent.js';
import { call, ApiError, API_BASE, door } from '../public/js/core/api.js';
import { effectiveTheme } from '../public/js/core/theme.js';
import { formatRelative } from '../public/js/core/format.js';
import { readClaims } from '../public/js/hub/token-view.js';
import { messageFor } from '../public/js/hub/signin.js';
import { hasIcon } from '../public/js/core/icons.js';
import { buildHashes, weakPin, randomSecret } from '../tools/make-pin-hash.mjs';
import { hashPin, hashDoorPath } from '../worker/src/admin-secrets.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/* ---------- store ---------- */

function fakeStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k), key: (i) => [...data.keys()][i] ?? null, get length() { return data.size; }, data };
}

test('store: JSON values under a prefix, remove, clear only its own keys', () => {
  const area = fakeStorage();
  area.setItem('other', 'x');
  const store = createStore('local', area);
  assert.equal(store.get('missing', 'fallback'), 'fallback');
  assert.equal(store.set('a', { n: 1 }), true);
  assert.deepEqual(store.get('a'), { n: 1 });
  assert.ok(area.data.has('st.a'));
  store.remove('a');
  assert.equal(store.get('a'), null);
  store.set('b', 1);
  store.clear();
  assert.equal(store.get('b'), null);
  assert.equal(area.getItem('other'), 'x');
});

test('store: blocked storage falls back to memory, oversize and broken values are handled', () => {
  const blocked = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); }, key: () => null, length: 0 };
  const store = createStore('local', blocked);
  assert.equal(store.set('a', 1), true);
  assert.equal(store.get('a'), 1);
  const memoryOnly = createStore('session', null);
  assert.equal(memoryOnly.set('k', 'v'), true);
  assert.equal(memoryOnly.get('k'), 'v');
  assert.equal(memoryOnly.set('big', 'x'.repeat(9000)), false);
  const area = fakeStorage();
  area.setItem('st.bad', '{broken');
  assert.equal(createStore('local', area).get('bad', 'ok'), 'ok');
  assert.equal(createStore('local', area).set('u', undefined), false);
});

/* ---------- language ---------- */

test('lang: URL beats saved beats device beats country beats default', () => {
  assert.deepEqual(resolveLang({ param: 'bn', saved: 'en', device: ['en'] }), { lang: 'bn', source: 'url', needsCountry: false });
  assert.deepEqual(resolveLang({ saved: 'bn', device: ['en'] }), { lang: 'bn', source: 'saved', needsCountry: false });
  assert.deepEqual(resolveLang({ device: ['fr', 'bn-BD'] }), { lang: 'bn', source: 'device', needsCountry: false });
  assert.deepEqual(resolveLang({ device: ['fr'], country: 'BD' }), { lang: 'bn', source: 'country', needsCountry: false });
  assert.deepEqual(resolveLang({ device: ['fr'], country: 'US' }), { lang: 'en', source: 'country', needsCountry: false });
  assert.deepEqual(resolveLang({ device: ['fr'] }), { lang: 'en', source: 'default', needsCountry: true });
  assert.equal(resolveLang({ param: 'xx', device: ['bn'] }).lang, 'bn');
  assert.equal(resolveLang({ param: `bn${'x'.repeat(20)}`, device: ['en'] }).source, 'device');
  assert.equal(resolveLang({}).needsCountry, true);
});

test('lang: device order, country codes, placeholders and missing keys', () => {
  assert.equal(fromDevice(['de', 'en-GB', 'bn']), 'en');
  assert.equal(fromDevice([]), null);
  assert.equal(fromCountry('bd'), 'bn');
  assert.equal(fromCountry('XX'), 'en');
  const strings = { a: { hi: 'Hello {name}, {name}!', plain: 'x' } };
  assert.equal(translate(strings, 'a.hi', { name: 'Ana' }), 'Hello Ana, Ana!');
  assert.equal(translate(strings, 'a.hi'), 'Hello {name}, {name}!');
  assert.equal(translate(strings, 'a.nope'), 'a.nope');
  assert.equal(translate(strings, 'a'), 'a');
  assert.equal(lookup(strings, 'a.plain'), 'x');
  assert.deepEqual(SUPPORTED, ['en', 'bn']);
});

/* ---------- idle clock ---------- */

test('idle: locks exactly at ten minutes of clock time, pings at most once a minute and only after activity', () => {
  const t0 = 1_000_000;
  assert.deepEqual(idleState(t0, t0 + IDLE_MS - 1), { idle: false, remainingMs: 1 });
  assert.deepEqual(idleState(t0, t0 + IDLE_MS), { idle: true, remainingMs: 0 });
  assert.equal(idleState(t0, t0 + IDLE_MS * 5).idle, true, 'a sleeping phone still locks when it wakes');
  assert.equal(shouldPing(t0, t0, t0 + 120000), false, 'no activity since the last ping');
  assert.equal(shouldPing(t0, t0 + 1000, t0 + 30000), false, 'too soon');
  assert.equal(shouldPing(t0, t0 + 1000, t0 + 60000), true);
  assert.equal(needsRefreshBeforeCall(t0, t0 + 239999), false);
  assert.equal(needsRefreshBeforeCall(t0, t0 + 240000), true);
  assert.deepEqual([clock(0), clock(5), clock(60), clock(75.2), clock(-3)], ['0:00', '0:05', '1:00', '1:16', '0:00']);
});

/* ---------- PIN reducer ---------- */

test('pin reducer: digits, limit of six, delete, clear, paste', () => {
  let s = emptyPin();
  for (const d of '123456') s = pinReduce(s, { type: 'digit', value: d });
  assert.equal(s.digits, '123456');
  assert.equal(isComplete(s), true);
  assert.equal(pinReduce(s, { type: 'digit', value: '7' }).digits, '123456');
  assert.equal(pinReduce(s, { type: 'back' }).digits, '12345');
  assert.equal(pinReduce(s, { type: 'clear' }).digits, '');
  assert.equal(pinReduce(emptyPin(), { type: 'digit', value: 'a' }).digits, '');
  assert.equal(pinReduce(emptyPin(), { type: 'digit', value: '12' }).digits, '');
  assert.equal(pinReduce(emptyPin(), { type: 'paste', value: ' 48 29-16 99' }).digits, '482916');
  assert.equal(pinReduce({ digits: '12' }, { type: 'paste', value: 'no digits' }).digits, '12');
  assert.equal(pinReduce(emptyPin(), { type: 'back' }).digits, '');
  assert.equal(pinReduce(emptyPin(), { type: 'nonsense' }).digits, '');
});

/* ---------- deterrent ---------- */

test('deterrent: blocks F12 and the inspector shortcuts, never plain typing or paste', () => {
  assert.equal(shouldBlockKey({ key: 'F12' }), true);
  assert.equal(shouldBlockKey({ key: 'I', ctrlKey: true, shiftKey: true }), true);
  assert.equal(shouldBlockKey({ key: 'j', metaKey: true, shiftKey: true }), true);
  assert.equal(shouldBlockKey({ key: 'u', ctrlKey: true }), true);
  assert.equal(shouldBlockKey({ key: 'i', metaKey: true, altKey: true }), true);
  for (const e of [{ key: 'v', ctrlKey: true }, { key: 'c', ctrlKey: true }, { key: 'a' }, { key: 'u' }, { key: 'u', metaKey: true }, { key: 'I', shiftKey: true }, { key: 'Enter' }]) assert.equal(shouldBlockKey(e), false, JSON.stringify(e));
  assert.equal(isEditable({ closest: (sel) => (sel.includes('input') ? {} : null) }), true);
  assert.equal(isEditable({ closest: () => null }), false);
  assert.equal(isEditable(null), false);
});

/* ---------- API wrapper ---------- */

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

test('api: success returns the body; bearer and JSON headers are set; no cookies are sent', async () => {
  let seen;
  const fetchFn = async (url, init) => {
    seen = { url, init };
    return new Response('{"ok":true,"x":1}', { status: 200 });
  };
  assert.deepEqual(await call('/admin/admins', { bearer: 'tok', fetchFn }), { ok: true, x: 1 });
  assert.equal(seen.url, `${API_BASE}/admin/admins`);
  assert.equal(seen.init.headers.Authorization, 'Bearer tok');
  assert.equal(seen.init.headers['Content-Type'], 'application/json');
  assert.equal(seen.init.credentials, 'omit');
  await call('/hello', { method: 'GET', fetchFn });
  assert.equal(seen.init.body, undefined);
  assert.equal(seen.init.headers['Content-Type'], undefined);
  await door('p'.repeat(40), { fetchFn });
  assert.equal(JSON.parse(seen.init.body).p, 'p'.repeat(40));
});

test('api: errors carry status, code, retryAfter and left; network failures are typed', async () => {
  await assert.rejects(call('/x', { fetchFn: reply(401, { ok: false, error: 'wrong_pin', left: 3 }) }), (e) => e instanceof ApiError && e.status === 401 && e.code === 'wrong_pin' && e.left === 3);
  await assert.rejects(call('/x', { fetchFn: reply(429, { ok: false, error: 'locked', retryAfter: 60 }) }), (e) => e.code === 'locked' && e.retryAfter === 60);
  await assert.rejects(call('/x', { fetchFn: async () => { throw new TypeError('offline'); } }), (e) => e.status === 0 && e.code === 'network');
  await assert.rejects(call('/x', { fetchFn: async () => new Response('<html>', { status: 502 }) }), (e) => e.code === 'server_error');
  await assert.rejects(call('/x', { fetchFn: reply(200, { ok: false, error: 'denied' }) }), (e) => e.code === 'denied');
});

test('sign-in messages: every error maps to a known string key', () => {
  assert.equal(messageFor(new ApiError(403, 'denied')).key, 'hub.errors.denied');
  assert.equal(messageFor(new ApiError(429, 'rate_limited', { retryAfter: 75 })).params.time, '1:15');
  assert.equal(messageFor(new ApiError(0, 'network')).key, 'hub.errors.network');
  assert.equal(messageFor(new Error('x')).key, 'hub.errors.generic');
  assert.equal(messageFor(new ApiError(500, 'server_error')).key, 'hub.errors.generic');
});

/* ---------- small helpers ---------- */

test('theme: manual choice wins over the system setting', () => {
  assert.equal(effectiveTheme('system', true), 'dark');
  assert.equal(effectiveTheme('system', false), 'light');
  assert.equal(effectiveTheme('light', true), 'light');
  assert.equal(effectiveTheme('dark', false), 'dark');
});

test('relative time: Latin digits in both languages, empty without a time', () => {
  const now = 1_800_000_000;
  assert.equal(formatRelative(0, now), '');
  assert.equal(formatRelative(now - 10, now, 'en'), 'now');
  assert.equal(formatRelative(now - 300, now, 'en'), '5 minutes ago');
  assert.equal(formatRelative(now - 7200, now, 'en'), '2 hours ago');
  assert.equal(formatRelative(now - 86400 * 3, now, 'en'), '3 days ago');
  assert.match(formatRelative(now - 300, now, 'bn'), /^5 /, 'Latin digits in Bangla text');
  assert.match(formatRelative(now - 300, now, 'bn'), /[\u0980-\u09FF]/);
});

test('token view: reads display claims, never throws', () => {
  const body = Buffer.from(JSON.stringify({ em: 'o***@example.com', nm: 'Owner' })).toString('base64url');
  assert.equal(readClaims(`${body}.sig`).em, 'o***@example.com');
  for (const junk of ['', 'x', null, undefined, '###.x', `${Buffer.from('[1]').toString('base64url')}.x`]) assert.ok(typeof readClaims(junk) === 'object');
});

/* ---------- make-pin-hash ---------- */

test('make-pin-hash: the tool and the Worker compute the same hashes, bad input is refused with a plain message', async () => {
  const pepper = 'pepper-value-0123456789';
  const doorPath = 'D'.repeat(40);
  const out = await buildHashes({ pepper, pin: '482916', path: doorPath });
  assert.equal(out.pinHash, await hashPin(pepper, '482916'));
  assert.equal(out.pathHash, await hashDoorPath(pepper, doorPath));
  await assert.rejects(buildHashes({ pepper: 'short', pin: '482916', path: doorPath }), /at least 16/);
  await assert.rejects(buildHashes({ pepper, pin: '4829', path: doorPath }), /exactly 6 digits/);
  await assert.rejects(buildHashes({ pepper, pin: '123456', path: doorPath }), /too easy/);
  await assert.rejects(buildHashes({ pepper, pin: '482916', path: 'short' }), /32 to 128/);
  assert.equal(weakPin('482916'), null);
  assert.ok(weakPin('000000') && weakPin('987654') && weakPin('121212'));
  assert.match(randomSecret(32), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(randomSecret(), randomSecret());
});

/* ---------- code and files agree ---------- */

test('every string key used in code or HTML exists in both language files', () => {
  const en = JSON.parse(read('public/i18n/en.json'));
  const bn = JSON.parse(read('public/i18n/bn.json'));
  const used = new Set();
  for (const file of walk('public').filter((f) => f.endsWith('.js') || f.endsWith('.html'))) {
    const text = read(file);
    for (const m of text.matchAll(/\bt\('([A-Za-z0-9_.]+)'/g)) used.add(m[1]);
    for (const m of text.matchAll(/data-i18n(?:-label)?="([A-Za-z0-9_.]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/key: '(hub\.[A-Za-z0-9_.]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size > 40, `only ${used.size} keys found`);
  for (const key of used) {
    assert.equal(typeof lookup(en, key), 'string', `en missing ${key}`);
    assert.equal(typeof lookup(bn, key), 'string', `bn missing ${key}`);
  }
});

test('every icon used in code exists in the icon table', () => {
  const used = new Set();
  for (const file of walk('public/js').filter((f) => f.endsWith('.js') && !f.endsWith('icons.js'))) {
    for (const m of read(file).matchAll(/icon\('([a-z0-9-]+)'/g)) used.add(m[1]);
    for (const m of read(file).matchAll(/'(sun|moon)'/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 10);
  for (const name of used) assert.equal(hasIcon(name), true, `icon ${name}`);
});

test('versions agree: Worker, app.json and the service worker', async () => {
  const { VERSION } = await import('../worker/src/version.js');
  assert.equal(JSON.parse(read('public/app.json')).version, VERSION);
  assert.match(read('public/sw.js'), new RegExp(`const VERSION = '${VERSION.replace(/\./g, '\\.')}'`));
});

test('the hub page and the 404 page start with the same visible markup (nothing reveals an admin area)', () => {
  const body = (file) => read(file).split('<body')[1].replace(/data-route="[^"]*"/, '').trim();
  assert.equal(body('public/hub/index.html'), body('public/404.html'));
});
