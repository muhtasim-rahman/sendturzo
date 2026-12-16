/*
 * Purpose: tests for the Realtime Database client: token caching, retry on a revoked token, path safety, transactions
 *   that cannot lose an update, conditional writes, and errors that never carry response text.
 * Added: v1.1.0
 * Notes: runs against the fake database in tests/helpers/fakes.mjs. No network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, DbError, getAccessToken, resetDbCaches } from '../worker/src/rtdb.js';
import { parseAccount, checkDbUrl, signJwt } from '../worker/src/service-account.js';
import { makeWorld, DB_URL, FakeRtdb, makeServiceAccount } from './helpers/fakes.mjs';

const dbOf = async (world) => createDb(world.env, { fetchFn: world.fetchFn, nowMs: () => world.now * 1000 });

test('rtdb: get, put, patch, remove, shallow', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  assert.equal(await db.get('a/b'), null);
  await db.put('a/b', { x: 1 });
  assert.deepEqual(await db.get('a/b'), { x: 1 });
  await db.patch('a/b', { y: 2 });
  assert.deepEqual(await db.get('a/b'), { x: 1, y: 2 });
  assert.deepEqual(await db.shallow('a'), { b: true });
  await db.remove('a/b');
  assert.equal(await db.get('a/b'), null);
  assert.equal(await db.shallow('a'), null);
});

test('rtdb: the access token is fetched once and reused (spike S-5 decision)', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  for (let i = 0; i < 5; i++) await db.get(`n/${i}`);
  assert.equal(world.google.tokenFetches, 1);
  world.now += 3600;
  await db.get('n/x');
  assert.equal(world.google.tokenFetches, 2);
});

test('rtdb: a rejected token is replaced once and the call is retried', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  await db.put('k', 1);
  let first = true;
  const inner = world.fetchFn;
  const flaky = async (url, init) => {
    if (String(url).startsWith(DB_URL) && first) {
      first = false;
      return new Response('{}', { status: 401 });
    }
    return inner(url, init);
  };
  const retrying = createDb(world.env, { fetchFn: flaky, nowMs: () => world.now * 1000 });
  assert.equal(await retrying.get('k'), 1);
  assert.equal(world.google.tokenFetches, 2);
});

test('rtdb: unsafe paths never leave the Worker', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  const before = world.rtdb.requests;
  for (const bad of ['', '/a', 'a/', 'a//b', '../x', 'a/../b', 'a.b', 'a b', 'a?x=1', 'a#b', 'a$b', 'a/.json']) {
    await assert.rejects(db.get(bad), DbError, `path ${bad}`);
  }
  assert.equal(world.rtdb.requests, before);
});

test('rtdb: errors are generic and carry no response text', async () => {
  const world = await makeWorld();
  const failing = async (url, init) => (String(url).startsWith(DB_URL) ? new Response('secret details here', { status: 500 }) : world.fetchFn(url, init));
  const db = createDb(world.env, { fetchFn: failing, nowMs: () => world.now * 1000 });
  await assert.rejects(db.get('a'), (error) => error instanceof DbError && error.message === 'database_error' && error.status === 500 && !String(error.stack).includes('secret details'));
});

test('rtdb: conditional write succeeds on the current version and fails on a stale one', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  const missing = await db.getWithEtag('lock');
  assert.equal(missing.value, null);
  assert.equal(missing.etag, 'null_etag');
  assert.equal(await db.putIf('lock', { by: 'a' }, missing.etag), true);
  assert.equal(await db.putIf('lock', { by: 'b' }, missing.etag), false);
  assert.deepEqual(await db.get('lock'), { by: 'a' });
  const current = await db.getWithEtag('lock');
  assert.equal(await db.removeIf('lock', 'stale'), false);
  assert.equal(await db.removeIf('lock', current.etag), true);
});

test('rtdb: transactions never lose an update, even when run in parallel', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  const bump = () => db.transaction('counter', (n) => (n || 0) + 1);
  await Promise.all([bump(), bump(), bump(), bump()]);
  assert.equal(await db.get('counter'), 4);
});

test('rtdb: a transaction can abort, delete and report', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  await db.put('v', 5);
  assert.deepEqual(await db.transaction('v', () => undefined), { committed: false, value: 5 });
  assert.equal(await db.get('v'), 5);
  assert.deepEqual(await db.transaction('v', () => null), { committed: true, value: null });
  assert.equal(await db.get('v'), null);
});

test('service account: bad JSON and bad URL give fixed messages', async () => {
  assert.throws(() => parseAccount('{not json with private_key secret'), { message: 'service account JSON is not valid JSON' });
  assert.throws(() => parseAccount('{}'), { message: 'service account JSON is incomplete' });
  assert.throws(() => checkDbUrl('https://evil.example'), /not a Realtime Database URL/);
  assert.throws(() => checkDbUrl('http://x.firebasedatabase.app'), /not a Realtime Database URL/);
  assert.equal(checkDbUrl('https://x-default-rtdb.asia-southeast1.firebasedatabase.app/'), 'https://x-default-rtdb.asia-southeast1.firebasedatabase.app');
  const account = parseAccount(await makeServiceAccount());
  const jwt = await signJwt(account, 1_800_000_000);
  assert.equal(jwt.split('.').length, 3);
  const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.deepEqual([claims.iat, claims.exp, claims.aud], [1_800_000_000, 1_800_003_600, 'https://oauth2.googleapis.com/token']);
});

test('rtdb: a failed token exchange throws DbError', async () => {
  resetDbCaches();
  const account = parseAccount(await makeServiceAccount());
  await assert.rejects(getAccessToken(account, async () => new Response('no', { status: 400 }), 1_800_000_000_000), DbError);
  await assert.rejects(getAccessToken(account, async () => new Response('{}', { status: 200 }), 1_800_000_000_000), DbError);
  assert.ok(new FakeRtdb());
});
