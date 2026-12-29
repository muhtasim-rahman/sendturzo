/*
 * Purpose: rate limiting for the Worker: a cheap in-isolate limiter in front, and durable attempt lists in the database
 *   (`sec/<hash>/<attempt id>`) for what must survive across isolates: failed door guesses, refused sign-ins, PIN attempts.
 * Added: v1.1.0 (durable part rewritten in v1.1.1, no conditional writes)
 * Notes: the in-isolate limiter is best effort (another isolate has its own counts) and only protects the Worker quota. A
 *   durable attempt is one new child with a random id, so parallel requests cannot overwrite each other. PIN attempts are
 *   reserved BEFORE the PIN is checked: write my attempt, read the list again, and verify only if nobody slipped in between;
 *   that bounds the PIN checks of any burst of parallel requests to the lock rules. Keys are keyed hashes of the IP or
 *   account, never the raw value (rule R4). Attempts older than the window are deleted when seen.
 */
import { hmacB64u, randomB64u } from './crypto-util.js';
import { ATTEMPT_LIFE_SEC, SOFT_FREE, attemptsLeft, attemptsIn, lockRemaining, staleIds, windowRetryAfter } from './lockout.js';

/* ---------- in-isolate limiter ---------- */

const buckets = new Map();
const MAX_BUCKETS = 500;

export function resetMemoryLimits() {
  buckets.clear();
}

/** Counts a hit for `key`. Returns `{allowed, retryAfter}`. */
export function memoryHit(scope, key, limit, windowSec, nowSec) {
  const id = `${scope}:${key}`;
  let bucket = buckets.get(id);
  if (!bucket || bucket.reset <= nowSec) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, v] of buckets) if (v.reset <= nowSec) buckets.delete(k);
      if (buckets.size >= MAX_BUCKETS) buckets.clear();
    }
    bucket = { n: 0, reset: nowSec + windowSec };
    buckets.set(id, bucket);
  }
  bucket.n++;
  return { allowed: bucket.n <= limit, retryAfter: Math.max(1, bucket.reset - nowSec) };
}

/* ---------- durable attempt lists ---------- */

/** Database key for a list: a keyed hash, so neither IPs nor account ids appear in the database. */
export async function counterKey(secret, scope, value) {
  return (await hmacB64u(secret, `sec:${scope}:${value}`)).slice(0, 22);
}

const readList = (db, key) => db.get(`sec/${key}`);
const addAttempt = (db, key, nowSec) => db.put(`sec/${key}/${randomB64u(9)}`, nowSec);

/** Delete attempts older than `lifeSec`. Best effort: a failure here must never fail a request. */
async function prune(db, key, entries, nowSec, lifeSec) {
  const old = staleIds(entries, nowSec, lifeSec);
  if (old.length === 0) return;
  try {
    await db.patch(`sec/${key}`, Object.fromEntries(old.map((id) => [id, null])));
  } catch {
    // The old attempts stay a little longer; they are ignored anyway.
  }
}

/** Is the window already full? Reads only (and tidies old attempts). Returns `{blocked, retryAfter}`. */
export async function peekWindow(db, key, policy, nowSec) {
  const entries = await readList(db, key);
  await prune(db, key, entries, nowSec, policy.windowSec);
  const retryAfter = windowRetryAfter(entries, nowSec, policy);
  return { blocked: retryAfter > 0, retryAfter };
}

/** v1.3.4: refused sign-ins, invite codes and passcodes wait in the same small steps as the PIN, only later. */
export async function peekSteps(db, key, nowSec) {
  const entries = await readList(db, key);
  await prune(db, key, entries, nowSec, ATTEMPT_LIFE_SEC);
  const retryAfter = lockRemaining(entries, nowSec, SOFT_FREE);
  return { blocked: retryAfter > 0, retryAfter };
}

/** Counts one hit (for example one failed guess). */
export async function addHit(db, key, _policy, nowSec) {
  await addAttempt(db, key, nowSec);
}

/**
 * Reserve a PIN attempt on every key (account and IP) before the PIN is checked.
 * @returns {Promise<{ok: false, retryAfter: number} | {ok: true, left: number, lockAfter: number}>}
 *   ok:false when a key is locked, or when another request slipped in at the same moment (then nobody verifies);
 *   ok:true gives the wrong-PIN tries left and the lock seconds this attempt would cause if the PIN is wrong.
 */
export async function reserveAttempts(db, keys, nowSec) {
  const before = await Promise.all(keys.map((key) => readList(db, key)));
  const wait = Math.max(...before.map((entries) => lockRemaining(entries, nowSec)));
  if (wait > 0) return { ok: false, retryAfter: wait };

  const counts = before.map((entries) => attemptsIn(entries, nowSec).length);
  await Promise.all(keys.map((key) => addAttempt(db, key, nowSec)));
  const after = await Promise.all(keys.map((key) => readList(db, key)));

  const alone = after.every((entries, i) => attemptsIn(entries, nowSec).length === counts[i] + 1);
  const lockAfter = Math.max(...after.map((entries) => lockRemaining(entries, nowSec)));
  if (!alone) return { ok: false, retryAfter: Math.max(2, lockAfter) };
  return { ok: true, left: Math.min(...after.map((entries) => attemptsLeft(entries, nowSec))), lockAfter };
}

/** Forget every attempt of a key (after a correct PIN). */
export async function clearAttempts(db, key) {
  await db.remove(`sec/${key}`);
}
