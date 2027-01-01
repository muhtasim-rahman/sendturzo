/*
 * Purpose: tests for the smoke-test helpers: retry, header comparison, and the check lists run against a fake network.
 * Added: v1.0.0 (hub and admin door checks in v1.1.0)
 * Notes: no real network; fetch is replaced by a function that plays the deployed site and Worker.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { retry, checkHeaders, hostingChecks, workerChecks, runChecks, BASE_HEADERS, HUB_HEADERS } from '../../tools/smoke.mjs';

const noWait = { tries: 3, delayMs: 0, wait: async () => {} };

test('retry: succeeds after failures, gives up with the last error', async () => {
  let calls = 0;
  assert.equal(await retry(async () => { if (++calls < 3) throw new Error('x'); return 'ok'; }, noWait), 'ok');
  await assert.rejects(retry(async () => { throw new Error('final'); }, noWait), /final/);
});

test('checkHeaders: missing, wrong and matching values', () => {
  const headers = { a: '1', b: 'xyz' };
  const get = (n) => headers[n] ?? null;
  assert.deepEqual(checkHeaders(get, { a: '1', b: /y/ }), []);
  assert.equal(checkHeaders(get, { c: '1' }).length, 1);
  assert.equal(checkHeaders(get, { a: '2' }).length, 1);
  assert.equal(checkHeaders(get, { b: /q/ }).length, 1);
});

const res = (status, headers, body) => ({
  status, headers: { get: (n) => headers[n.toLowerCase()] ?? null },
  json: async () => JSON.parse(body), text: async () => body,
});
const toHeaders = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v instanceof RegExp ? v.source.replace(/\\/g, '') : v]));

function fakeSite(version) {
  const base = toHeaders({ ...BASE_HEADERS, 'content-security-policy': "default-src 'self'; script-src 'self'; x" });
  const hub = { ...base, ...toHeaders({ ...HUB_HEADERS, 'content-security-policy': 'script-src https://accounts.google.com/gsi/client' }) };
  return async (url) => {
    const p = new URL(url).pathname;
    if (p === '/') return res(200, { ...base, 'content-security-policy': "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; x" }, '<html>'); // v1.4.1
    if (p === '/app.json') return res(200, base, JSON.stringify({ version }));
    if (p === '/sw.js') return res(200, { ...base, 'cache-control': 'no-cache' }, `const VERSION = '${version}';`);
    if (p.startsWith('/send/')) return res(200, { ...base, 'content-security-policy': `${base['content-security-policy']}; connect-src https://www.googleapis.com` }, '<html>');
    if (p === '/admin') return res(200, hub, '<body data-route="admin">');
    if (p.startsWith('/nope-')) return res(404, base, '<body data-route="404">');
    return res(404, base, '');
  };
}

test('hosting checks pass against a healthy fake site and fail on a wrong version', async () => {
  const logs = [];
  const ok = await runChecks(hostingChecks('https://s.example', '1.0.0', { fetchFn: fakeSite('1.0.0'), retryOptions: noWait }), (l) => logs.push(l));
  assert.equal(ok, 0, logs.join('\n'));
  const bad = await runChecks(hostingChecks('https://s.example', '1.0.0', { fetchFn: fakeSite('0.9.0'), retryOptions: noWait }), () => {});
  assert.ok(bad >= 1);
});

function fakeWorker(version, site) {
  return async (url, init = {}) => {
    const p = new URL(url).pathname;
    const origin = (init.headers || {}).Origin;
    const json = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    if (p === '/health') {
      if (origin && origin !== site) return res(403, json, '{"ok":false}');
      const cors = origin ? { ...json, 'access-control-allow-origin': origin } : json;
      if (init.method === 'OPTIONS') return res(204, cors, '');
      return res(200, cors, JSON.stringify({ ok: true, version }));
    }
    if (p === '/hello') return res(200, json, '{"ok":true,"country":null}');
    if (p === '/door') return res(404, json, '{"ok":false,"error":"not_found"}');
    if (p.startsWith('/admin/')) return res(origin ? 401 : 403, json, '{"ok":false}');
    return res(404, json, '{"ok":false}');
  };
}

test('worker checks pass against a healthy fake Worker', async () => {
  const logs = [];
  const failed = await runChecks(workerChecks('https://w.example', 'https://s.example', '1.0.0', { fetchFn: fakeWorker('1.0.0', 'https://s.example'), retryOptions: noWait }), (l) => logs.push(l));
  assert.equal(failed, 0, logs.join('\n'));
  const stale = await runChecks(workerChecks('https://w.example', 'https://s.example', '1.0.0', { fetchFn: fakeWorker('0.9.0', 'https://s.example'), retryOptions: noWait }), () => {});
  assert.ok(stale >= 1);
});
