/*
 * Purpose: tests for the PIN lockout rules and the sliding-window counters (pure functions over attempt lists).
 * Added: v1.1.0 (rewritten in v1.1.1 for attempt lists)
 * Notes: checks every escalation step, forgetting of old attempts, ignoring of non-attempt keys, attempts left and window retry.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_SECONDS, FREE_ATTEMPTS, SOFT_FREE, attemptsIn, attemptsLeft, lockRemaining, lockSecondsFor, staleIds, windowCount, windowRetryAfter } from '../worker/src/lockout.js';

const NOW = 1_800_000_000;
/** An attempt list with `count` attempts at `at` seconds. */
const list = (count, at = NOW, prefix = 'a') => Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}${String(i).padStart(9, '0')}`, at]));

test('lockout: the first four attempts do not lock, the fifth does for 30 seconds, counted from the newest attempt', () => {
  for (let n = 0; n <= 4; n++) assert.equal(lockRemaining(list(n), NOW), 0, `${n} attempts`);
  assert.equal(lockRemaining(list(5), NOW), 30);
  assert.equal(lockRemaining(list(5), NOW + 29), 1);
  assert.equal(lockRemaining(list(5), NOW + 30), 0);
  assert.equal(lockRemaining(null, NOW), 0);
});

test('lockout: the wait grows one step every third wrong try and stops at 30 minutes', () => {
  assert.deepEqual(LOCK_SECONDS, [30, 60, 300, 900, 1800]);
  assert.deepEqual([5, 7, 8, 11, 14, 17, 99].map((n) => lockSecondsFor(n)), [30, 30, 60, 300, 900, 1800, 1800]);
  assert.equal(lockSecondsFor(4), 0);
  assert.equal(SOFT_FREE, 10);
  assert.deepEqual([9, 10, 13].map((n) => lockSecondsFor(n, SOFT_FREE)), [0, 30, 60]);
  assert.equal(lockRemaining(list(8), NOW), 60);
});

test('lockout: the lock follows the newest attempt', () => {
  const entries = { ...list(7, NOW - 100), zzzzzzzzzz: NOW - 10 };
  assert.equal(lockRemaining(entries, NOW), 60 - 10);
});

test('lockout: attempts older than 6 hours are forgotten, odd keys and values are ignored', () => {
  const old = list(5, NOW - 21600);
  assert.equal(attemptsIn(old, NOW).length, 0);
  assert.equal(lockRemaining(old, NOW), 0);
  assert.deepEqual(staleIds(old, NOW).length, 5);
  const legacy = { n: 3, w: NOW - 5, e: NOW + 100, l: 0 }; // the v1.1.0 counter record
  assert.equal(attemptsIn(legacy, NOW).length, 0);
  assert.equal(attemptsIn({ short: NOW, abcdefghij: 'x', klmnopqrst: 1.5, uvwxyzabcd: NOW + 9999 }, NOW).length, 0);
  assert.deepEqual(attemptsIn('text', NOW), []);
  assert.deepEqual(staleIds(null, NOW), []);
});

test('lockout: attempts left counts down to zero and stays there', () => {
  assert.equal(FREE_ATTEMPTS, 5);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => attemptsLeft(list(n), NOW)), [5, 4, 3, 2, 1, 0, 0]);
  assert.equal(attemptsLeft(null, NOW), 5);
});

test('window counter: counts inside the window and gives the time until it drops below the limit', () => {
  const entries = { ...list(3, NOW - 100, 'x'), ...list(2, NOW - 10, 'y') };
  assert.equal(windowCount(entries, NOW, 3600), 5);
  assert.equal(windowCount(entries, NOW, 50), 2);
  assert.equal(windowRetryAfter(entries, NOW, { limit: 6, windowSec: 3600 }), 0);
  assert.equal(windowRetryAfter(entries, NOW, { limit: 5, windowSec: 3600 }), 3600 - 100);
  assert.equal(windowRetryAfter(entries, NOW, { limit: 2, windowSec: 3600 }), 3590);
  assert.equal(windowRetryAfter(null, NOW, { limit: 1, windowSec: 60 }), 0);
  assert.equal(windowRetryAfter(list(30, NOW - 3599), NOW, { limit: 30, windowSec: 3600 }), 1);
});
