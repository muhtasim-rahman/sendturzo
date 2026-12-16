/*
 * Purpose: tests for the durable limits against the fake database: sliding windows, PIN attempt reservation (including
 *   parallel bursts), pruning, the first-wins race helper, and that only plain calls are used.
 * Added: v1.1.1
 * Notes: the fake database refuses conditional headers and shuffles the order of parallel calls (tests/helpers/fakes.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../worker/src/rtdb.js';
import { addHit, clearAttempts, counterKey, peekWindow, reserveAttempts, memoryHit, resetMemoryLimits } from '../worker/src/limits.js';
import { firstWins } from '../worker/src/first-wins.js';
import { makeWorld } from './helpers/fakes.mjs';

const dbOf = async () => {
  const world = await makeWorld();
  return { world, db: createDb(world.env, { fetchFn: world.fetchFn, nowMs: () => world.now * 1000 }) };
};

test('limits: a window blocks at the limit, tells when it frees, and forgets old attempts (and deletes them)', async () => {
  const { world, db } = await dbOf();
  const policy = { limit: 3, windowSec: 600 };
  const key = await counterKey(world.env.SESSION_KEY, 'door', '1.2.3.4');
  for (let i = 0; i < 3; i++) {
    assert.equal((await peekWindow(db, key, policy, world.now)).blocked, false);
    await addHit(db, key, policy, world.now);
    world.now += 10;
  }
  const blocked = await peekWindow(db, key, policy, world.now);
  assert.deepEqual([blocked.blocked, blocked.retryAfter], [true, 600 - 30]);
  world.now += 571;
  assert.equal((await peekWindow(db, key, policy, world.now)).blocked, false);
  world.now += 3000;
  assert.equal((await peekWindow(db, key, policy, world.now)).blocked, false);
  assert.equal(world.rtdb.getAt(`sec/${key}`), null, 'old attempts were deleted');
});

test('limits: PIN attempts are reserved before checking; the sixth is refused while locked and nothing is written', async () => {
  const { world, db } = await dbOf();
  const keys = ['k'.repeat(22), 'j'.repeat(22)];
  const lefts = [];
  for (let i = 0; i < 5; i++) {
    const gate = await reserveAttempts(db, keys, world.now);
    assert.equal(gate.ok, true);
    lefts.push([gate.left, gate.lockAfter]);
  }
  assert.deepEqual(lefts, [[4, 0], [3, 0], [2, 0], [1, 0], [0, 60]]);
  const writes = world.rtdb.writes;
  const refused = await reserveAttempts(db, keys, world.now + 1);
  assert.deepEqual([refused.ok, refused.retryAfter], [false, 59]);
  assert.equal(world.rtdb.writes, writes, 'a refused attempt writes nothing');
  world.now += 61;
  assert.equal((await reserveAttempts(db, keys, world.now)).ok, true, 'the lock has ended');
  await clearAttempts(db, keys[0]);
  await clearAttempts(db, keys[1]);
  assert.equal(world.rtdb.getAt('sec'), null);
});

test('limits: a burst of parallel PIN attempts gets at most one check per slot and never more than the lock rules allow', async () => {
  const { world, db } = await dbOf();
  const keys = ['a'.repeat(22), 'b'.repeat(22)];
  const results = await Promise.all(Array.from({ length: 40 }, () => reserveAttempts(db, keys, world.now)));
  const checked = results.filter((r) => r.ok).length;
  assert.ok(checked <= 1, `${checked} requests were allowed to check the PIN`);
  assert.ok(results.filter((r) => !r.ok).every((r) => r.retryAfter >= 2));
  const next = await reserveAttempts(db, keys, world.now + 1);
  assert.equal(next.ok, false, 'the burst locked the keys');
});

test('limits: separate children, so two writers at the same second never overwrite each other', async () => {
  const { world, db } = await dbOf();
  const key = 'c'.repeat(22);
  await Promise.all(Array.from({ length: 12 }, () => addHit(db, key, {}, world.now)));
  assert.equal(Object.keys(world.rtdb.getAt(`sec/${key}`)).length, 12);
});

test('first-wins: exactly one of many parallel contenders wins; later ones lose', async () => {
  const { world, db } = await dbOf();
  const runs = await Promise.all(Array.from({ length: 10 }, () => firstWins(db, 'claim')));
  assert.equal(runs.filter((r) => r.won).length, 1);
  assert.equal((await firstWins(db, 'claim')).won, false);
  assert.equal(Object.keys(world.rtdb.getAt('claim')).length, 11);
  await db.remove('claim');
  assert.equal((await firstWins(db, 'claim')).won, true, 'after the node is removed the next contender can win');
});

test('first-wins: a child that vanished or a node with other data cannot make the caller win', async () => {
  const { world, db } = await dbOf();
  world.rtdb.setAt('x', { zzzzzzzzzzzz: 5 });
  const lost = await firstWins(db, 'x');
  assert.equal(lost.won, false, 'an older timestamp from earlier wins');
});

test('the Worker uses only plain database calls (no conditional headers, no unknown query parameters)', async () => {
  const world = await makeWorld();
  const first = await world.unlock({ sub: '100000000000000000001' });
  assert.equal(first.status, 200);
  const calls = world.rtdb.log.map((l) => l.split(' ')[0]);
  assert.ok(calls.every((m) => ['GET', 'PUT', 'PATCH', 'DELETE'].includes(m)));
});

test('memory limiter: counts per key and resets after the window', () => {
  resetMemoryLimits();
  const now = 1_800_000_000;
  for (let i = 0; i < 3; i++) assert.equal(memoryHit('t', 'ip', 3, 60, now).allowed, true);
  assert.deepEqual(memoryHit('t', 'ip', 3, 60, now + 1), { allowed: false, retryAfter: 59 });
  assert.equal(memoryHit('t', 'other', 3, 60, now).allowed, true);
  assert.equal(memoryHit('t', 'ip', 3, 60, now + 60).allowed, true);
});
