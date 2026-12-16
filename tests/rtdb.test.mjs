/*
 * Purpose: tests for the Realtime Database client: token caching, retry on a revoked token, path safety, patch with null,
 *   and errors that carry only a status and a short label, never response text.
 * Added: v1.1.0 (transaction and conditional write tests removed in v1.1.1 with the feature)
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

test('rtdb: a failed call says what failed (method, first path segment, status) and nothing else', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  world.rtdb.failNext = { method: 'PUT', prefix: 'sec/', status: 403 };
  await assert.rejects(db.put('sec/abc123/def456', 1), (e) => e instanceof DbError && e.status === 403 && e.op === 'PUT sec' && !String(e.stack).includes('abc123'));
  await assert.rejects(db.get('bad path'), (e) => e.op === 'GET path' && e.status === 0);
});

test('rtdb: patch with null deletes a child', async () => {
  const world = await makeWorld();
  const db = await dbOf(world);
  await db.put('n', { a: 1, b: 2 });
  await db.patch('n', { a: null, c: 3 });
  assert.deepEqual(await db.get('n'), { b: 2, c: 3 });
});

test('rtdb: errors are generic and carry no response text', async () => {
  const world = await makeWorld();
  const failing = async (url, init) => (String(url).startsWith(DB_URL) ? new Response('secret details here', { status: 500 }) : world.fetchFn(url, init));
  const db = createDb(world.env, { fetchFn: failing, nowMs: () => world.now * 1000 });
  await assert.rejects(db.get('a'), (error) => error instanceof DbError && error.message === 'database_error' && error.status === 500 && !String(error.stack).includes('secret details'));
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
