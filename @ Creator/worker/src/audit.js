/*
 * Purpose: the log of admin actions: `au/<seconds>_<random>` = {w: who, a: action, x: target}, kept 180 days.
 * Added: v1.4.1
 * Notes: never holds a passcode, PIN, invite code or token. Writing a line must not break the action it describes. Old lines are
 *   removed when the log is read and by the timer.
 */
import { randomB64u } from './crypto-util.js';
import { cleanText } from './sends.js';

export const AUDIT_DAYS = 180;
const PAGE = 30;
const PRUNE_MAX = 500;
const timeOf = (key) => Number(key.slice(0, key.indexOf('_')));

export async function audit(ctx, admin, action, target = '') {
  try {
    const who = admin?.record?.n || admin?.record?.l || '';
    await ctx.db().put(`au/${ctx.nowSec()}_${randomB64u(6)}`, { w: cleanText(who, 60), a: action, x: cleanText(String(target), 80) });
  } catch {
    // the action already happened
  }
}

/** Newest first, 30 at a time; `before` is the last key of the page before. */
export async function auditPage(db, now, before = '') {
  const all = (await db.get('au')) || {};
  const cut = now - AUDIT_DAYS * 86400;
  const keys = Object.keys(all).sort().reverse();
  const old = keys.filter((k) => timeOf(k) < cut).slice(0, PRUNE_MAX);
  if (old.length) await db.patch('au', Object.fromEntries(old.map((k) => [k, null])));
  const live = keys.filter((k) => timeOf(k) >= cut && (!before || k < before));
  const page = live.slice(0, PAGE);
  return { items: page.map((k) => ({ t: timeOf(k), who: all[k].w || '', action: all[k].a || '', target: all[k].x || '' })), next: live.length > PAGE ? page.at(-1) : '' };
}
