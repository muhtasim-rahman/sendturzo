/*
 * Purpose: tests for the Worker basics: /health, CORS allow-list, routing, constant-time compare and the log field filter.
 * Added: v1.0.0 (spike tests removed and routing tests extended in v1.1.0)
 * Notes: admin routes, tokens, the database client and Google verification have their own test files. No network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from './helpers/target.mjs';
import { VERSION } from '../worker/src/version.js';
import { allowedOrigins, isAllowedOrigin, corsHeaders } from '../worker/src/cors.js';
import { sameSecret } from '../worker/src/secret-compare.js';
import { log } from '../worker/src/log.js';

const handle = await makeHandler();
const SITE = 'https://site.example';
const ENV = { PUBLIC_SITE: SITE };
const req = (path, init = {}) => new Request(`https://w.example${path}`, init);
const body = async (res) => res.json();

test('health: version, safe headers, no CORS header without Origin', async () => {
  const res = await handle(req('/health'), ENV);
  assert.equal(res.status, 200);
  assert.deepEqual(await body(res), { ok: true, name: 'sendturzo', version: VERSION });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('cors: allowed origin is echoed, others get a bare 403, preflight works', async () => {
  const ok = await handle(req('/health', { headers: { Origin: SITE } }), ENV);
  assert.equal(ok.headers.get('access-control-allow-origin'), SITE);
  assert.equal(ok.headers.get('access-control-allow-credentials'), null);
  const bad = await handle(req('/health', { headers: { Origin: 'https://evil.example' } }), ENV);
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const pre = await handle(req('/health', { method: 'OPTIONS', headers: { Origin: SITE } }), ENV);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  const preBad = await handle(req('/health', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), ENV);
  assert.equal(preBad.status, 403);
});

test('cors: fails closed without PUBLIC_SITE or with a broken one', async () => {
  assert.deepEqual(allowedOrigins({}), []);
  assert.deepEqual(allowedOrigins({ PUBLIC_SITE: 'not a url' }), []);
  assert.equal(isAllowedOrigin(SITE, {}), false);
  assert.equal(isAllowedOrigin(`${SITE}/`, ENV), false);
  assert.equal((await handle(req('/health', { headers: { Origin: SITE } }), {})).status, 403);
  assert.deepEqual(corsHeaders('https://evil.example', ENV), { Vary: 'Origin' });
});

test('routing: unknown path 404, wrong method 405 with Allow, object prototype names are not routes', async () => {
  const missing = await handle(req('/nope'), ENV);
  assert.equal(missing.status, 404);
  assert.deepEqual(await body(missing), { ok: false, error: 'not_found' });
  const wrong = await handle(req('/health', { method: 'POST' }), ENV);
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'GET');
  for (const path of ['/__proto__', '/constructor', '/toString', '/hasOwnProperty']) assert.equal((await handle(req(path), ENV)).status, 404, path);
});

test('the v1.0.0 spike routes are gone, even with a key', async () => {
  const env = { ...ENV, SPIKE_KEY: 'k'.repeat(24) };
  for (const path of ['/spike/config', '/spike/session', '/spike/db']) {
    const res = await handle(req(path, { method: 'POST', headers: { Authorization: `Bearer ${env.SPIKE_KEY}`, Origin: SITE } }), env);
    assert.equal(res.status, 404, path);
  }
});

test('an unexpected error becomes a generic 500 with the CORS headers and no detail', async () => {
  const env = { ...ENV, SESSION_KEY: 'k'.repeat(40), PIN_PEPPER: 'p'.repeat(20), ADMIN_PIN_HASH: 'h', ADMIN_PATH_HASH: 'h', GOOGLE_CLIENT_ID: 'c', DB_URL: 'https://not-a-database.example', FIREBASE_SERVICE_ACCOUNT: '{}' };
  const res = await handle(req('/door', { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'application/json' }, body: JSON.stringify({ p: 'a'.repeat(40) }) }), env);
  assert.equal(res.status, 500);
  assert.deepEqual(await body(res), { ok: false, error: 'server_error' });
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
});

test('sameSecret: equal, different, empty and non-string values', async () => {
  assert.equal(await sameSecret('abc', 'abc'), true);
  assert.equal(await sameSecret('abc', 'abd'), false);
  assert.equal(await sameSecret('abc', 'abcd'), false);
  assert.equal(await sameSecret('', ''), false);
  assert.equal(await sameSecret(null, 'a'), false);
});

test('log: unknown fields and long strings are dropped', async () => {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(JSON.parse(line));
  try {
    log('info', 'x', { route: '/a', status: 200, token: 'secret', ip: '1.2.3.4', reason: 'r'.repeat(200) });
  } finally {
    console.log = original;
  }
  assert.deepEqual(lines[0], { level: 'info', event: 'x', route: '/a', status: 200 });
});
