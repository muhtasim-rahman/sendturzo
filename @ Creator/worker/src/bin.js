/*
 * Purpose: the bin of deleted links: a deleted link waits 28 days before it is gone for good, and can be put back until then.
 * Added: v1.3.2
 * Notes: `bin/<id>` = {c: code, l: the link record, x: deleted at}. The address is free again the moment the link is deleted. Removing a
 *   link for good also removes its counts and limits (`an`, `dvc`, `dvh`, `rate`), unless the address is in use by another link or
 *   another bin entry. v1.4.1: the records of what was sent (`snd`) stay, and are removed one by one from the Sends screen. Files in
 *   Drive are never touched. Nothing runs on a timer: old entries are removed when the bin is next used.
 */
import { randomB64u } from './crypto-util.js';

export const BIN_SEC = 28 * 86400;
export const BIN_MAX = 200;
export const BIN_ID = /^[A-Za-z0-9_-]{12}$/;

export async function binEntries(db) {
  const all = (await db.get('bin')) || {};
  return Object.entries(all).filter(([id, v]) => BIN_ID.test(id) && v && typeof v === 'object' && v.l && typeof v.c === 'string');
}

/**
 * Some entries for good. `ids` = null means all of them. v1.4.1: the same few writes for one entry or two hundred (one call per
 * link passed the Worker's 50-call limit from about nine links). What was sent (`snd`, the send log) is kept; the counts and
 * limits of an address nothing uses any more are dropped. @returns {Promise<number>} how many went
 */
export async function purge(db, entries, ids) {
  const gone = ids === null ? entries : entries.filter(([id]) => ids.includes(id));
  if (!gone.length) return 0;
  const kept = entries.filter((entry) => !gone.includes(entry));
  await db.patch('bin', Object.fromEntries(gone.map(([id]) => [id, null])));
  const used = new Set([...Object.keys((await db.shallow('lnk')) || {}), ...kept.map(([, v]) => v.c)]);
  const free = [...new Set(gone.map(([, v]) => v.c))].filter((code) => !used.has(code));
  if (free.length) for (const node of ['an', 'dvc', 'dvh', 'rate']) await db.patch(node, Object.fromEntries(free.map((code) => [code, null])));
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
