/*
 * Purpose: the PIN lockout rules and the sliding-window counters as pure functions over "attempt lists". An attempt list is
 *   the content of a `sec/<key>` node: `{<random id>: <epoch seconds>}`, one child per attempt.
 * Added: v1.1.0 (rewritten in v1.1.1: attempts are separate children instead of one counter record)
 * Notes: all times are epoch seconds. Why children: two requests that write at the same moment can never overwrite each
 *   other's attempt, so a burst of parallel guesses cannot hide from the count. v1.3.4 (the owner kept locking himself out): the
 *   wait grows in small steps (30 s, 1, 5, 15, 30 min), one step every third wrong try, and an attempt older than 6 hours is
 *   forgotten. Keys that are not attempt ids (old v1.1.0 records `{n, w, e}`) are ignored.
 */
/** v1.3.4: a PIN locks from the 5th wrong try; the other counters (sign-in, invite code, link passcode) from the 10th. */
export const FREE_ATTEMPTS = 5;
export const SOFT_FREE = 10;
/** Every third wrong try after that moves one step up; the last step is the most anyone waits. */
export const LOCK_SECONDS = [30, 60, 300, 900, 1800];
export const STEP_SIZE = 3;
export const ATTEMPT_LIFE_SEC = 21600;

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

export function lockSecondsFor(failures, free = FREE_ATTEMPTS) {
  if (failures < free) return 0;
  return LOCK_SECONDS[Math.min(Math.floor((failures - free) / STEP_SIZE), LOCK_SECONDS.length - 1)];
}

/** Seconds left on the lock, 0 when not locked. The lock runs from the newest attempt. */
export function lockRemaining(entries, nowSec, free = FREE_ATTEMPTS) {
  const attempts = attemptsIn(entries, nowSec);
  if (attempts.length === 0) return 0;
  const lockedUntil = attempts.at(-1)[1] + lockSecondsFor(attempts.length, free);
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
