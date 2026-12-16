/*
 * Purpose: the PIN lockout state machine and the fixed-window counter arithmetic. Pure functions on plain objects, so
 *   tests/lockout.test.mjs can check every step without a database.
 * Added: v1.1.0
 * Notes: all times are epoch seconds. A lockout record is `{n, l, e}`: failures in a row, locked until, record expiry.
 *   Five wrong PINs in a row lock for 1 minute; every further wrong PIN lengthens the lock (5 min, 15 min, 1 h, 6 h, 24 h).
 *   A correct PIN clears the record. A record that saw no failure for 24 hours is treated as empty.
 */
export const LOCK_STEPS = [
  { failures: 5, seconds: 60 },
  { failures: 6, seconds: 300 },
  { failures: 7, seconds: 900 },
  { failures: 8, seconds: 3600 },
  { failures: 9, seconds: 21600 },
  { failures: 10, seconds: 86400 },
];
export const FREE_ATTEMPTS = LOCK_STEPS[0].failures;
export const RECORD_LIFE_SEC = 86400;

/** A stored record with its expiry passed counts as no record. */
export function freshRecord(record, nowSec) {
  return record && Number.isInteger(record.n) && Number.isInteger(record.e) && record.e > nowSec ? record : null;
}

export function lockSecondsFor(failures) {
  let seconds = 0;
  for (const step of LOCK_STEPS) if (failures >= step.failures) seconds = step.seconds;
  return seconds;
}

/** The record after one more wrong PIN. */
export function afterFailure(record, nowSec) {
  const current = freshRecord(record, nowSec);
  const n = (current ? current.n : 0) + 1;
  const seconds = lockSecondsFor(n);
  return { n, l: seconds ? nowSec + seconds : 0, e: nowSec + RECORD_LIFE_SEC };
}

/** Seconds left on the lock, 0 when not locked. */
export function lockedFor(record, nowSec) {
  const current = freshRecord(record, nowSec);
  return current && Number.isInteger(current.l) && current.l > nowSec ? current.l - nowSec : 0;
}

/** Wrong PINs the person may still enter before the next lock starts (0 when locked). */
export function attemptsLeft(record, nowSec) {
  const current = freshRecord(record, nowSec);
  const used = current ? current.n : 0;
  return Math.max(0, FREE_ATTEMPTS - used);
}

/* ---------- fixed-window counter ---------- */

/** Counter `{n, w, e}`: hits in the window, window start, record expiry. Returns the record after one more hit. */
export function afterHit(record, nowSec, windowSec) {
  const open = record && Number.isInteger(record.n) && Number.isInteger(record.w) && record.w + windowSec > nowSec;
  return open ? { n: record.n + 1, w: record.w, e: record.w + windowSec } : { n: 1, w: nowSec, e: nowSec + windowSec };
}

/** Hits counted in the window that is open now (0 when the window has passed). */
export function hitsInWindow(record, nowSec, windowSec) {
  return record && Number.isInteger(record.n) && Number.isInteger(record.w) && record.w + windowSec > nowSec ? record.n : 0;
}

export function secondsUntilWindowEnds(record, nowSec, windowSec) {
  return record && Number.isInteger(record.w) ? Math.max(1, record.w + windowSec - nowSec) : 1;
}
