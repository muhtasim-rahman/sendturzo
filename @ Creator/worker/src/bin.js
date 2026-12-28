/*
 * Purpose: the bin of deleted links: a deleted link waits 28 days before it is gone for good, and can be put back until then.
 * Added: v1.3.2
 * Notes: `bin/<id>` = {c: code, l: the link record, x: deleted at}. The address is free again the moment the link is deleted. Removing a
 *   link for good also removes what was recorded under its address (`snd`, `an`, `dvc`, `dvh`), unless the address is in use by another link or
 *   another bin entry. Files in Drive are never touched. Nothing runs on a timer: old entries are removed when the bin is next used.
 */
import { randomB64u } from './crypto-util.js';

export const BIN_SEC = 28 * 86400;
export const BIN_MAX = 200;
export const BIN_ID = /^[A-Za-z0-9_-]{12}$/;

export async function binEntries(db) {
  const all = (await db.get('bin')) || {};
  return Object.entries(all).filter(([id, v]) => BIN_ID.test(id) && v && typeof v === 'object' && v.l && typeof v.c === 'string');
}

/** Forget everything kept under an address that no link uses any more. */
async function erase(db, code, others) {
  if (others.some(([, v]) => v.c === code)) return;
  if (await db.get(`lnk/${code}`)) return;
  for (const node of ['snd', 'an', 'dvc', 'dvh']) await db.remove(`${node}/${code}`);
}

/** Remove some entries for good. `ids` = null means all of them. @returns {Promise<number>} how many went */
export async function purge(db, entries, ids) {
  const gone = entries.filter(([id]) => ids === null || ids.includes(id));
  const kept = entries.filter(([id]) => !gone.some(([g]) => g === id));
  for (const [id, value] of gone) {
    await db.remove(`bin/${id}`);
    await erase(db, value.c, kept);
  }
  return gone.length;
}

/** Entries older than 28 days (and the oldest beyond the cap) go; what is left comes back, newest first. */
export async function tidy(db, now) {
  const entries = (await binEntries(db)).sort((a, b) => b[1].x - a[1].x);
  const old = entries.filter(([, v], i) => now - v.x >= BIN_SEC || i >= BIN_MAX).map(([id]) => id);
  if (old.length) await purge(db, entries, old);
  return entries.filter(([id]) => !old.includes(id));
}

export async function toBin(db, code, link, now) {
  await db.put(`bin/${randomB64u(9)}`, { c: code, l: link, x: now });
  await db.remove(`lnk/${code}`);
}
