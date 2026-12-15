/*
 * Purpose: tests for the Worker: routing, CORS allow-list, dark spike routes, spike validation, constant-time compare,
 *   service-account JWT signing, token caching and the S-5 flow, all with fake fetch and no network.
 * Added: v1.0.0
 * Notes: RSA keys are generated at test time; nothing secret is stored in this file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/src/router.js';
import { VERSION } from '../worker/src/version.js';
import { allowedOrigins, isAllowedOrigin, corsHeaders } from '../worker/src/cors.js';
import { sameSecret } from '../worker/src/secret-compare.js';
import { isSessionUrl } from '../worker/src/spike.js';
import { base64url, pemToDer, signJwt, getAccessToken, resetTokenCache, runDbSpike, checkDbUrl, parseAccount } from '../worker/src/spike-rtdb.js';

const SITE = 'https://site.example';
const ENV = { PUBLIC_SITE: SITE, SPIKE_KEY: 'k'.repeat(24), GOOGLE_CLIENT_ID: 'client-id-value', DB_URL: 'https://x-default-rtdb.asia-southeast1.firebasedatabase.app' };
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

test('routing: unknown path 404, wrong method 405 with Allow', async () => {
  const missing = await handle(req('/nope'), ENV);
  assert.equal(missing.status, 404);
  assert.deepEqual(await body(missing), { ok: false, error: 'not_found' });
  const wrong = await handle(req('/health', { method: 'POST' }), ENV);
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'GET');
});

test('spike routes are dark without the key, with a wrong key, and without the secret', async () => {
  assert.equal((await handle(req('/spike/config'), ENV)).status, 404);
  assert.equal((await handle(req('/spike/config', { headers: { Authorization: 'Bearer wrong' } }), ENV)).status, 404);
  const noSecret = { ...ENV };
  delete noSecret.SPIKE_KEY;
  assert.equal((await handle(req('/spike/config', { headers: { Authorization: `Bearer ${ENV.SPIKE_KEY}` } }), noSecret)).status, 404);
  const ok = await handle(req('/spike/config', { headers: { Authorization: `Bearer ${ENV.SPIKE_KEY}` } }), ENV);
  assert.deepEqual(await body(ok), { ok: true, clientId: 'client-id-value', dbConfigured: true, serviceAccountConfigured: false });
});

const authed = (path, payload, extra = {}) => req(path, { method: 'POST', headers: { Authorization: `Bearer ${ENV.SPIKE_KEY}`, Origin: SITE, ...extra }, body: JSON.stringify(payload) });
const TOKEN = 'ya29.' + 'a'.repeat(40);

test('spike session: forwards the sender origin and the right Drive metadata', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 200, headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc', 'Access-Control-Allow-Origin': SITE } });
  };
  try {
    const modified = Date.UTC(2026, 11, 14, 8, 30, 0);
    const res = await handle(authed('/spike/session', { token: TOKEN, folderId: 'F'.repeat(20), name: 'a.bin', size: 1000, mime: 'video/mp4', modified }), ENV);
    const data = await body(res);
    assert.equal(res.status, 200);
    assert.equal(data.sessionUrl.includes('upload_id=abc'), true);
    assert.equal(data.forwardedOrigin, SITE);
    const sent = calls[0];
    assert.match(sent.url, /uploadType=resumable/);
    assert.equal(sent.init.headers.Origin, SITE);
    assert.equal(sent.init.headers['X-Upload-Content-Length'], '1000');
    assert.equal(sent.init.headers['X-Upload-Content-Type'], 'video/mp4');
    const meta = JSON.parse(sent.init.body);
    assert.equal(meta.modifiedTime, '2026-12-14T08:30:00.000Z');
    assert.deepEqual(meta.parents, ['F'.repeat(20)]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('spike validation: bad input is a 400 and never reaches Drive', async () => {
  const realFetch = globalThis.fetch;
  let reached = 0;
  globalThis.fetch = async () => { reached++; return new Response(null, { status: 200 }); };
  try {
    const good = { token: TOKEN, folderId: 'F'.repeat(20), name: 'a', size: 1, mime: 'text/plain', modified: 1 };
    for (const patch of [{ token: 'short' }, { folderId: '../x' }, { name: '' }, { size: -1 }, { size: 1.5 }, { modified: 'x' }]) {
      assert.equal((await handle(authed('/spike/session', { ...good, ...patch }), ENV)).status, 400, JSON.stringify(patch));
    }
    assert.equal((await handle(authed('/spike/status', { sessionUrl: 'https://evil.example/x?upload_id=1', size: 5 }), ENV)).status, 400);
    assert.equal((await handle(authed('/spike/meta', { token: TOKEN, fileId: '../etc' }), ENV)).status, 400);
    assert.equal(reached, 0);
    const huge = await handle(req('/spike/folder', { method: 'POST', headers: { Authorization: `Bearer ${ENV.SPIKE_KEY}` }, body: 'x'.repeat(9000) }), ENV);
    assert.equal(huge.status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('spike status: asks Drive with an open-ended Content-Range and reports Range', async () => {
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url: String(url), init }; return new Response(null, { status: 308, headers: { Range: 'bytes=0-8388607' } }); };
  try {
    const sessionUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=zzz';
    const data = await body(await handle(authed('/spike/status', { sessionUrl, size: 20000000 }), ENV));
    assert.deepEqual(data, { ok: true, status: 308, range: 'bytes=0-8388607', complete: false });
    assert.equal(seen.init.method, 'PUT');
    assert.equal(seen.init.headers['Content-Range'], 'bytes */20000000');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('spike upstream failure is reported without leaking the token', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { errors: [{ reason: 'insufficientPermissions' }] } }), { status: 403 });
  try {
    const res = await handle(authed('/spike/folder', { token: TOKEN }), ENV);
    const text = JSON.stringify(await body(res));
    assert.equal(res.status, 502);
    assert.match(text, /insufficientPermissions/);
    assert.equal(text.includes(TOKEN), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('isSessionUrl only accepts Drive upload sessions', () => {
  assert.equal(isSessionUrl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=a'), true);
  assert.equal(isSessionUrl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable'), false);
  assert.equal(isSessionUrl('http://www.googleapis.com/upload/drive/v3/files?upload_id=a'), false);
  assert.equal(isSessionUrl('https://evil.example/upload/drive/v3/files?upload_id=a'), false);
  assert.equal(isSessionUrl('https://www.googleapis.com.evil.example/upload/drive/v3/files?upload_id=a'), false);
  assert.equal(isSessionUrl('nonsense'), false);
  assert.equal(isSessionUrl(null), false);
});

test('sameSecret: equal, different, empty and non-string values', async () => {
  assert.equal(await sameSecret('abc', 'abc'), true);
  assert.equal(await sameSecret('abc', 'abd'), false);
  assert.equal(await sameSecret('abc', 'abcd'), false);
  assert.equal(await sameSecret('', ''), false);
  assert.equal(await sameSecret(null, 'a'), false);
});

async function makeAccount() {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const b64 = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n');
  return { account: { client_email: 'ci@example.iam.gserviceaccount.com', private_key: `-----BEGIN ${'PRIVATE'} KEY-----\n${b64}\n-----END ${'PRIVATE'} KEY-----\n` }, publicKey: pair.publicKey };
}

test('jwt: header, claims and a valid RS256 signature', async () => {
  const { account, publicKey } = await makeAccount();
  const jwt = await signJwt(account, 1000);
  const [h, c, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.iss, account.client_email);
  assert.equal(claims.exp - claims.iat, 3600);
  assert.match(claims.scope, /firebase\.database/);
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${c}`));
  assert.equal(ok, true);
  assert.equal(base64url('hi?>'), 'aGk_Pg');
  assert.ok(pemToDer(account.private_key).byteLength > 1000);
});

test('access token is cached per isolate and refreshed after expiry', async () => {
  const { account } = await makeAccount();
  resetTokenCache();
  let exchanges = 0;
  const fetchFn = async () => { exchanges++; return new Response(JSON.stringify({ access_token: `t${exchanges}`, expires_in: 3600 })); };
  const first = await getAccessToken(account, fetchFn, 0);
  const second = await getAccessToken(account, fetchFn, 1000);
  assert.deepEqual([first.cached, second.cached, second.token], [false, true, 't1']);
  const later = await getAccessToken(account, fetchFn, 3600 * 1000);
  assert.deepEqual([later.cached, later.token], [false, 't2']);
  await assert.rejects(getAccessToken(account, async () => new Response('{}', { status: 400 }), 10 ** 9), /token exchange failed/);
});

test('S-5 flow: authed read ok, anonymous read denied, bad config rejected', async () => {
  const { account } = await makeAccount();
  resetTokenCache();
  const env = { DB_URL: ENV.DB_URL, FIREBASE_SERVICE_ACCOUNT: JSON.stringify(account) };
  const fetchFn = async (url, init = {}) => {
    if (String(url).includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
    return init.headers && init.headers.Authorization ? new Response('null', { status: 200 }) : new Response('{"error":"Permission denied"}', { status: 401 });
  };
  const result = await runDbSpike(env, fetchFn);
  assert.equal(result.ok, true);
  assert.deepEqual([result.authedStatus, result.anonStatus, result.anonymousDenied, result.tokenCached], [200, 401, true, false]);
  assert.equal((await runDbSpike(env, fetchFn)).tokenCached, true);
  assert.equal((await runDbSpike({}, fetchFn)).error, 'not_configured');
  assert.throws(() => checkDbUrl('https://evil.example'), /not a Realtime Database/);
  assert.throws(() => checkDbUrl('http://x-default-rtdb.firebaseio.com'), /not a Realtime Database/);
  assert.throws(() => parseAccount('{broken'), /not valid JSON/);
  assert.throws(() => parseAccount('{}'), /incomplete/);
});

test('log: unknown fields and long strings are dropped', async () => {
  const { log } = await import('../worker/src/log.js');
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
