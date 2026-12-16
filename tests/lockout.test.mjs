/*
 * Purpose: tests for the PIN lockout state machine and the fixed-window counter arithmetic (pure functions).
 * Added: v1.1.0
 * Notes: checks every escalation step, expiry of old records, attempts left and the window reset.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_STEPS, FREE_ATTEMPTS, afterFailure, afterHit, attemptsLeft, freshRecord, hitsInWindow, lockSecondsFor, lockedFor, secondsUntilWindowEnds } from '../worker/src/lockout.js';

const NOW = 1_800_000_000;

test('lockout: the first four wrong PINs do not lock, the fifth does for a minute', () => {
  let record = null;
  for (let i = 1; i <= 4; i++) {
    record = afterFailure(record, NOW);
    assert.equal(record.n, i);
    assert.equal(lockedFor(record, NOW), 0);
  }
  record = afterFailure(record, NOW);
  assert.equal(lockedFor(record, NOW), 60);
  assert.equal(lockedFor(record, NOW + 59), 1);
  assert.equal(lockedFor(record, NOW + 60), 0);
});

test('lockout: every further wrong PIN lengthens the lock up to 24 hours', () => {
  assert.deepEqual(LOCK_STEPS.map((s) => s.seconds), [60, 300, 900, 3600, 21600, 86400]);
  assert.deepEqual([5, 6, 7, 8, 9, 10, 25].map(lockSecondsFor), [60, 300, 900, 3600, 21600, 86400, 86400]);
  assert.equal(lockSecondsFor(4), 0);
  assert.equal(lockSecondsFor(0), 0);
});

test('lockout: a record that saw no failure for 24 hours counts as empty', () => {
  const record = afterFailure(afterFailure(null, NOW), NOW);
  assert.equal(freshRecord(record, NOW + 1)?.n, 2);
  assert.equal(freshRecord(record, NOW + 86400), null);
  assert.equal(afterFailure(record, NOW + 90000).n, 1);
  assert.equal(freshRecord({ n: 'x', e: NOW + 5 }, NOW), null);
  assert.equal(freshRecord(null, NOW), null);
});

test('lockout: attempts left counts down to zero and stays there', () => {
  assert.equal(FREE_ATTEMPTS, 5);
  let record = null;
  const left = [];
  for (let i = 0; i < 6; i++) {
    record = afterFailure(record, NOW);
    left.push(attemptsLeft(record, NOW));
  }
  assert.deepEqual(left, [4, 3, 2, 1, 0, 0]);
  assert.equal(attemptsLeft(null, NOW), 5);
});

test('window counter: counts inside the window, restarts after it', () => {
  let record = afterHit(null, NOW, 3600);
  assert.deepEqual(record, { n: 1, w: NOW, e: NOW + 3600 });
  record = afterHit(record, NOW + 10, 3600);
  record = afterHit(record, NOW + 20, 3600);
  assert.equal(record.n, 3);
  assert.equal(record.w, NOW);
  assert.equal(hitsInWindow(record, NOW + 30, 3600), 3);
  assert.equal(hitsInWindow(record, NOW + 3600, 3600), 0);
  assert.equal(afterHit(record, NOW + 3600, 3600).n, 1);
  assert.equal(secondsUntilWindowEnds(record, NOW + 100, 3600), 3500);
  assert.equal(secondsUntilWindowEnds(null, NOW, 3600), 1);
  assert.equal(hitsInWindow(null, NOW, 3600), 0);
});
