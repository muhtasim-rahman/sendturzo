/*
 * Purpose: the idle clock of the admin panel: when to lock, and when to tell the Worker the admin is still active.
 * Added: v1.1.0
 * Notes: pure functions on timestamps (ms), so tests need no timers and a sleeping phone cannot skip a lock: the check always
 *   compares clock times, never counts ticks. The Worker enforces the same 10 minutes on the session token (admin-policy.js).
 */
export const IDLE_MS = 10 * 60 * 1000;
export const PING_EVERY_MS = 60 * 1000;
export const REFRESH_BEFORE_CALL_MS = 4 * 60 * 1000;

/** @returns {{idle: boolean, remainingMs: number}} */
export function idleState(lastActiveMs, nowMs, idleMs = IDLE_MS) {
  const remainingMs = Math.max(0, lastActiveMs + idleMs - nowMs);
  return { idle: remainingMs === 0, remainingMs };
}

/** Ping when there was activity since the last ping and the last ping is at least a minute old. */
export function shouldPing(lastPingMs, lastActiveMs, nowMs, everyMs = PING_EVERY_MS) {
  return lastActiveMs > lastPingMs && nowMs - lastPingMs >= everyMs;
}

/** Refresh the session first when the last ping is old enough that the Worker may be about to expire it. */
export const needsRefreshBeforeCall = (lastPingMs, nowMs, afterMs = REFRESH_BEFORE_CALL_MS) => nowMs - lastPingMs >= afterMs;

/** Seconds as m:ss for the lockout countdown. */
export function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
