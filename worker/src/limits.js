/*
 * Purpose: rate limiting for the Worker: a cheap in-isolate limiter in front, and durable counters in the database
 *   (`sec/<hash>`) for the things that must survive across isolates: failed door guesses, refused sign-ins, wrong PINs.
 * Added: v1.1.0
 * Notes: the in-isolate limiter is best effort (another isolate has its own counts) and only protects the Worker quota.
 *   Durable counters use database transactions, so two parallel guesses cannot both slip under a limit. Keys are keyed
 *   hashes of the IP or account, never the raw value (rule R4). Expired records are overwritten when seen again; a node
 *   nobody visits again stays as a few bytes (`sec` is pruned lazily, as ARCHITECTURE section 6 says).
 */
import { hmacB64u } from './crypto-util.js';
import { afterFailure, afterHit, freshRecord, hitsInWindow, lockedFor, secondsUntilWindowEnds } from './lockout.js';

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

/* ---------- durable counters ---------- */

/** Database key for a counter: a keyed hash, so neither IPs nor account ids appear in the database. */
export async function counterKey(secret, scope, value) {
  return (await hmacB64u(secret, `sec:${scope}:${value}`)).slice(0, 22);
}

/** Is the window already full? Reads only. Returns `{blocked, retryAfter}`. */
export async function peekWindow(db, key, { limit, windowSec }, nowSec) {
  const record = await db.get(`sec/${key}`);
  const blocked = hitsInWindow(record, nowSec, windowSec) >= limit;
  return { blocked, retryAfter: blocked ? secondsUntilWindowEnds(record, nowSec, windowSec) : 0 };
}

/** Counts one hit (for example one failed guess) in the window. */
export async function addHit(db, key, { windowSec }, nowSec) {
  await db.transaction(`sec/${key}`, (record) => afterHit(record, nowSec, windowSec));
}

/* ---------- PIN lockout ---------- */

/** Seconds the key is locked for, 0 when free. */
export async function lockRemaining(db, key, nowSec) {
  return lockedFor(await db.get(`sec/${key}`), nowSec);
}

/** Records a wrong PIN. Returns the new record `{n, l, e}`. */
export async function recordFailure(db, key, nowSec) {
  const { value } = await db.transaction(`sec/${key}`, (record) => afterFailure(record, nowSec));
  return value;
}

export async function clearRecord(db, key) {
  await db.remove(`sec/${key}`);
}

export async function readRecord(db, key, nowSec) {
  return freshRecord(await db.get(`sec/${key}`), nowSec);
}
