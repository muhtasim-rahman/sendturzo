/*
 * Purpose: the PIN lockout rules and the sliding-window counters as pure functions over "attempt lists". An attempt list is
 *   the content of a `sec/<key>` node: `{<random id>: <epoch seconds>}`, one child per attempt.
 * Added: v1.1.0 (rewritten in v1.1.1: attempts are separate children instead of one counter record)
 * Notes: all times are epoch seconds. Why children: two requests that write at the same moment can never overwrite each
 *   other's attempt, so a burst of parallel guesses cannot hide from the count (the v1.1.0 counter needed a conditional
 *   write that the live database refused). Five attempts in a row lock for 1 minute, then 5 min, 15 min, 1 h, 6 h, 24 h as
 *   the count grows; the lock is counted from the newest attempt. An attempt older than 24 hours is forgotten. Keys that are not
 *   attempt ids (old v1.1.0 records `{n, w, e}`) are ignored.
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
export const ATTEMPT_LIFE_SEC = 86400;

const ID = /^[A-Za-z0-9_-]{8,}$/;

/** Attempts `[id, seconds]` newer than `lifeSec`, oldest first. Ignores anything that is not an attempt. */
export function attemptsIn(entries, nowSec, lifeSec = ATTEMPT_LIFE_SEC) {
  if (!entries || typeof entries !== 'object') return [];
  return Object.entries(entries)
    .filter(([id, at]) => ID.test(id) && Number.isInteger(at) && at > nowSec - lifeSec && at <= nowSec + 60)
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
}

/** Ids of attempts that are older than `lifeSec` (to delete). */
export function staleIds(entries, nowSec, lifeSec = ATTEMPT_LIFE_SEC) {
  if (!entries || typeof entries !== 'object') return [];
  return Object.entries(entries)
    .filter(([id, at]) => ID.test(id) && Number.isInteger(at) && at <= nowSec - lifeSec)
    .map(([id]) => id);
}

export function lockSecondsFor(failures) {
  let seconds = 0;
  for (const step of LOCK_STEPS) if (failures >= step.failures) seconds = step.seconds;
  return seconds;
}

/** Seconds left on the lock, 0 when not locked. The lock runs from the newest attempt. */
export function lockRemaining(entries, nowSec) {
  const attempts = attemptsIn(entries, nowSec);
  if (attempts.length === 0) return 0;
  const lockedUntil = attempts.at(-1)[1] + lockSecondsFor(attempts.length);
  return Math.max(0, lockedUntil - nowSec);
}

/** Wrong PINs still allowed before the next lock starts (0 when none). */
export function attemptsLeft(entries, nowSec) {
  return Math.max(0, FREE_ATTEMPTS - attemptsIn(entries, nowSec).length);
}

/* ---------- sliding window counter (door guesses, refused sign-ins) ---------- */

export function windowCount(entries, nowSec, windowSec) {
  return attemptsIn(entries, nowSec, windowSec).length;
}

/** Seconds until the count drops below `limit`, 0 when it is already below. */
export function windowRetryAfter(entries, nowSec, { limit, windowSec }) {
  const attempts = attemptsIn(entries, nowSec, windowSec);
  if (attempts.length < limit) return 0;
  const decisive = attempts[attempts.length - limit];
  return Math.max(1, decisive[1] + windowSec - nowSec);
}
