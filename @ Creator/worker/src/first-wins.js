/*
 * Purpose: "exactly one of several parallel requests wins" without a conditional write. Used for the first-admin claim and
 *   for redeeming an invite code.
 * Added: v1.1.1
 * Notes: every contender writes one child with a random id and the database's own timestamp (`{".sv": "timestamp"}`, so the
 *   order is the order the database committed them), then reads all children; the contender whose child has the smallest
 *   timestamp wins (a tie is broken by the id). Everyone reads the same set once their own write is in, and an earlier child
 *   can never appear after a later one, so at most one contender can believe it won. The winner should delete the children
 *   if its follow-up work fails, so the next try can win.
 */
import { randomB64u } from './crypto-util.js';

/** @returns {Promise<{won: boolean, id: string}>} */
export async function firstWins(db, path) {
  const id = randomB64u(9);
  await db.put(`${path}/${id}`, { '.sv': 'timestamp' });
  const all = (await db.get(path)) || {};
  const entries = Object.entries(all).filter(([, at]) => Number.isFinite(at));
  if (!entries.some(([key]) => key === id)) return { won: false, id };
  entries.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  return { won: entries[0][0] === id, id };
}
