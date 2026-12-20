/*
 * Purpose: tests for the browser-side logic that needs no DOM: storage wrapper, language resolver and strings, idle clock,
 *   PIN reducer, soft deterrent, API wrapper, theme choice, relative time, and consistency checks between code and i18n files.
 *   Nothing here may import from `@ Creator/` (D-18): the Worker's own tests live in `@ Creator/worker/tests/`.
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
import { shouldBlockKey, isEditable, deterrentWanted, installDeterrent } from '../public/js/core/deterrent.js';
import { call, ApiError, API_BASE, door } from '../public/js/core/api.js';
import { effectiveTheme } from '../public/js/core/theme.js';
import { formatRelative } from '../public/js/core/format.js';
import { readClaims } from '../public/js/hub/token-view.js';
import { messageFor } from '../public/js/hub/signin.js';
import { hasIcon } from '../public/js/core/icons.js';
import { pin as pinCall, resume as resumeCall, checkInvite } from '../public/js/core/api.js';
import { cleanInvite, groupInvite, formatTyping, isCompleteInvite, INVITE_ALPHABET } from '../public/js/hub/invite-format.js';
import { getDevice, saveDevice, dropDevice } from '../public/js/hub/device-store.js';
import { resumeDevice } from '../public/js/hub/resume.js';
import { session as sessionStore } from '../public/js/core/store.js';
import { qrMatrix } from '../public/js/admin/qr.js';
import { createHash } from 'node:crypto';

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
test('deterrent: off for an admin browser (remembered device or signed in), on for everyone else and on public pages', () => {
  assert.equal(deterrentWanted(), true);
  assert.equal(deterrentWanted({ adminPage: true }), true);
  assert.equal(deterrentWanted({ adminPage: true, hasDevice: true }), false);
  assert.equal(deterrentWanted({ adminPage: true, signedIn: true }), false);
  assert.equal(deterrentWanted({ adminPage: false, hasDevice: true }), true, 'a device token never switches it off on public pages');
});

test('deterrent: the switch decides whether the menu and the keys are blocked', () => {
  const handlers = {};
  const doc = { addEventListener: (name, fn) => { handlers[name] = fn; } };
  const control = installDeterrent(doc);
  const ctx = (blocked = { prevented: false }) => ({ target: null, preventDefault: () => { blocked.prevented = true; }, blocked });
  let e = ctx();
  handlers.contextmenu(e);
  assert.equal(e.blocked.prevented, true);
  control.set(false);
  e = ctx();
  handlers.contextmenu(e);
  assert.equal(e.blocked.prevented, false);
  const key = { key: 'F12', preventDefault() { this.prevented = true; } };
  handlers.keydown(key);
  assert.equal(key.prevented, undefined, 'F12 is free while the deterrent is off');
  control.set(true);
  handlers.keydown(key);
  assert.equal(key.prevented, true);
});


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

/* ---------- code and files agree ---------- */

test('every string key used in code or HTML exists: sender keys in both language files, admin keys in admin-en.json', () => {
  const en = JSON.parse(read('public/i18n/en.json'));
  const bn = JSON.parse(read('public/i18n/bn.json'));
  const admin = JSON.parse(read('public/i18n/admin-en.json'));
  const used = new Set();
  for (const file of walk('public').filter((f) => f.endsWith('.js') || f.endsWith('.html'))) {
    const text = read(file);
    for (const m of text.matchAll(/\bt\('([A-Za-z0-9_.]+)'/g)) used.add(m[1]);
    for (const m of text.matchAll(/data-i18n(?:-label)?="([A-Za-z0-9_.]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/key: '(hub\.[A-Za-z0-9_.]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size > 40, `only ${used.size} keys found`);
  for (const key of used) {
    if (/^(admin|hub)\./.test(key)) assert.equal(typeof lookup(admin, key), 'string', `admin-en missing ${key}`);
    else {
      assert.equal(typeof lookup(en, key), 'string', `en missing ${key}`);
      assert.equal(typeof lookup(bn, key), 'string', `bn missing ${key}`);
    }
  }
  for (const top of ['admin', 'hub']) {
    assert.equal(en[top], undefined, `${top} strings belong in admin-en.json`);
    assert.equal(bn[top], undefined, `${top} strings belong in admin-en.json`);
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

test('versions agree: app.json and the service worker', () => {
  const version = JSON.parse(read('public/app.json')).version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.match(read('public/sw.js'), new RegExp(`const VERSION = '${version.replace(/\./g, '\\.')}'`));
});

test('the admin page and the 404 page start with the same visible markup (nothing reveals an admin area)', () => {
  const body = (file) => read(file).split('<body')[1].replace(/data-route="[^"]*"/, '').trim();
  assert.equal(body('public/admin/index.html'), body('public/404.html'));
});

/* ---------- v1.2.0: remembered device, invite code input ---------- */

test('invite input: upper case, only allowed characters, dashes every four, never more than twelve', () => {
  assert.equal(cleanInvite('abcd efgh-jklm'), 'ABCDEFGHJKLM');
  assert.equal(cleanInvite('a0o1i b'), 'AB'); // 0, O, 1 and I are not in the alphabet
  assert.equal(cleanInvite('ABCDEFGHJKLMNPQ'), 'ABCDEFGHJKLM');
  assert.equal(cleanInvite(null), '');
  assert.equal(groupInvite('ABCDEFGHJKLM'), 'ABCD-EFGH-JKLM');
  assert.equal(groupInvite('ABCDE'), 'ABCD-E');
  assert.equal(groupInvite(''), '');
  assert.equal(INVITE_ALPHABET.length, 32);
  assert.equal(isCompleteInvite('ABCDEFGHJKLM'), true);
  assert.equal(isCompleteInvite('ABCDEFGHJKL'), false);
  // the same rules as the Worker's: what the page calls complete the Worker also accepts
  assert.match('ABCDEFGHJKLM', new RegExp(`^[${INVITE_ALPHABET}]{12}$`));
});

test('invite input: typing, pasting and editing keep the caret where the person expects it', () => {
  assert.deepEqual(formatTyping('a', 1), { value: 'A', clean: 'A', caret: 1 });
  assert.deepEqual(formatTyping('abcde', 5), { value: 'ABCD-E', clean: 'ABCDE', caret: 6 });
  assert.deepEqual(formatTyping('abcd', 4), { value: 'ABCD', clean: 'ABCD', caret: 4 });
  // a paste with spaces and a trailing newline, caret at the end
  assert.deepEqual(formatTyping('abcd efgh jklm\n', 15), { value: 'ABCD-EFGH-JKLM', clean: 'ABCDEFGHJKLM', caret: 14 });
  // a character typed in the middle: ABCD-EFGH, the person types X after "AB" -> ABXC-DEFG-H, caret after the X
  assert.deepEqual(formatTyping('ABXCD-EFGH', 3), { value: 'ABXC-DEFG-H', clean: 'ABXCDEFGH', caret: 3 });
  // deleting the dash itself: the code re-groups and the caret stays after the fourth character
  assert.deepEqual(formatTyping('ABCDEFGH', 4), { value: 'ABCD-EFGH', clean: 'ABCDEFGH', caret: 4 });
  assert.deepEqual(formatTyping('', 0), { value: '', clean: '', caret: 0 });
  assert.deepEqual(formatTyping('!!!', 3), { value: '', clean: '', caret: 0 });
  assert.deepEqual(formatTyping(undefined, undefined), { value: '', clean: '', caret: 0 });
  assert.equal(formatTyping('ABCDEFGHJKLMNP', 14).clean.length, 12);
});

test('device store: keeps a live token, forgets an expired or broken one, drops on request', () => {
  dropDevice();
  assert.equal(getDevice(), null);
  const soon = Math.floor(Date.now() / 1000) + 600;
  assert.equal(saveDevice('tok.sig', soon), true);
  assert.deepEqual(getDevice(), { token: 'tok.sig', exp: soon });
  saveDevice('old.sig', Math.floor(Date.now() / 1000) - 5);
  assert.equal(getDevice(), null);
  assert.equal(getDevice(), null); // and it was removed, not just hidden
  saveDevice('x', 'not a number');
  assert.equal(getDevice(), null);
  saveDevice('tok.sig', soon);
  dropDevice();
  assert.equal(getDevice(), null);
});

test('resume: no token means no request; a good answer is kept as the Google-stage proof', async () => {
  dropDevice();
  sessionStore.remove('pre');
  let calls = 0;
  const ok = async () => {
    calls++;
    return { ok: true, pre: 'pre.tok', exp: 4102444800 };
  };
  assert.equal(await resumeDevice(ok), 'none');
  assert.equal(calls, 0);
  saveDevice('tok.sig', Math.floor(Date.now() / 1000) + 600);
  assert.equal(await resumeDevice(ok), 'ok');
  assert.equal(calls, 1);
  assert.deepEqual(sessionStore.get('pre'), { token: 'pre.tok', exp: 4102444800 });
  assert.ok(getDevice(), 'a good resume keeps the device');
  dropDevice();
  sessionStore.remove('pre');
});

test('resume: a refusal forgets the device; a network failure or a slow-down keeps it; a bad answer is a refusal', async () => {
  const soon = Math.floor(Date.now() / 1000) + 600;
  const fail = (error) => async () => { throw error; };
  saveDevice('tok.sig', soon);
  assert.equal(await resumeDevice(fail(new ApiError(0, 'network'))), 'retry');
  assert.ok(getDevice());
  assert.equal(await resumeDevice(fail(new ApiError(429, 'rate_limited', { retryAfter: 30 }))), 'retry');
  assert.ok(getDevice());
  assert.equal(await resumeDevice(async () => ({ ok: true })), 'none');
  assert.equal(getDevice(), null);
  saveDevice('tok.sig', soon);
  assert.equal(await resumeDevice(fail(new ApiError(403, 'denied'))), 'none');
  assert.equal(getDevice(), null);
  saveDevice('tok.sig', soon);
  assert.equal(await resumeDevice(fail(new Error('boom'))), 'none');
  assert.equal(getDevice(), null);
  assert.equal(sessionStore.get('pre'), null);
});

test('api (v1.2.0): remember is sent only when asked for; resume and invite check send what the Worker reads', async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, body: init.body ? JSON.parse(init.body) : null });
    return new Response('{"ok":true}', { status: 200 });
  };
  await pinCall('pre', '123456', { fetchFn });
  await pinCall('pre', '123456', { fetchFn, remember: false });
  await pinCall('pre', '123456', { fetchFn, remember: true });
  assert.deepEqual(seen[0].body, { pre: 'pre', pin: '123456' });
  assert.deepEqual(seen[1].body, { pre: 'pre', pin: '123456' });
  assert.deepEqual(seen[2].body, { pre: 'pre', pin: '123456', remember: true });
  await resumeCall('dev.tok', { fetchFn });
  assert.deepEqual(seen[3].body, { device: 'dev.tok' });
  assert.ok(seen[3].url.endsWith('/admin/resume'));
  await checkInvite('ticket', 'ABCDEFGHJKLM', { fetchFn });
  assert.deepEqual(seen[4].body, { ticket: 'ticket', invite: 'ABCDEFGHJKLM' });
  assert.ok(seen[4].url.endsWith('/admin/invite/check'));
});

/* ---------- v1.2.0: the QR code ---------- */

const fingerprint = (text) => createHash('sha256').update(qrMatrix(text).map((row) => row.map((v) => (v ? 1 : 0)).join('')).join('\n')).digest('hex').slice(0, 16);

test('qr: sizes follow the version, the three finder squares and the timing lines are where the standard puts them', () => {
  for (const [text, size] of [['a', 21], ['https://sendturzo.web.app/abcdefghjk', 29], ['https://sendturzo.web.app/abcdefghjk?lang=bn', 33], ['x'.repeat(213), 57]]) assert.equal(qrMatrix(text).length, size, text.slice(0, 20));
  const m = qrMatrix('https://sendturzo.web.app/abcdefghjk');
  const n = m.length;
  assert.ok(m.every((row) => row.length === n));
  for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let d = 0; d < 7; d++) {
      for (const [x, y] of [[ox + d, oy], [ox + d, oy + 6], [ox, oy + d], [ox + 6, oy + d]]) assert.equal(m[y][x], true, 'finder ring');
    }
    assert.equal(m[oy + 3][ox + 3], true, 'finder centre');
    assert.equal(m[oy + 1][ox + 1], false, 'finder gap');
  }
  for (let i = 8; i < n - 8; i++) {
    assert.equal(m[6][i], i % 2 === 0, 'timing row');
    assert.equal(m[i][6], i % 2 === 0, 'timing column');
  }
  assert.equal(m[n - 8][8], true, 'the always-dark module');
});

test('qr: the output is bit for bit what an independent implementation produced (and a real decoder read it back)', () => {
  assert.equal(fingerprint('https://sendturzo.web.app/abcdefghjk'), '77b3ade6b10b016e');
  assert.equal(fingerprint('https://sendturzo.web.app/abcdefghjk?lang=bn'), '85d77b218aeb6884');
  assert.equal(fingerprint('a'), 'e8ab680854e4019c');
  assert.equal(fingerprint(`https://sendturzo.web.app/${'m'.repeat(180)}`), '415d1ebd84c8e0d1'); // version 10: block interleaving and version bits
});

test('qr: the same text always gives the same code, a longer text than version 10 holds is refused', () => {
  assert.deepEqual(qrMatrix('hello'), qrMatrix('hello'));
  assert.notDeepEqual(qrMatrix('hello'), qrMatrix('hellp'));
  assert.equal(qrMatrix('x'.repeat(213)).length, 57);
  assert.throws(() => qrMatrix('x'.repeat(214)), /qr_too_long/);
  assert.equal(qrMatrix('বাংলা').length, 25); // 15 bytes of UTF-8
});
