/*
 * Purpose: the small facts behind the Analytics page: one short line per visit, per send and per file that arrived, kept under the link.
 * Added: v1.3.2
 * Notes: `an/<code>/<random id>` = `v|day|who`, `s|day|who` or `f|day|who|bytes`. One child per event, so two at once never overwrite each
 *   other (plain REST, D-34). `who` is a keyed hash of the browser's random id (or the IP when it sends none): it can count different
 *   people, it cannot be turned back into an address. Writing a fact must never break a send or a page, so failures are swallowed.
 */
import { counterKey } from './limits.js';
import { randomB64u } from './crypto-util.js';
import { dayOf } from './sends.js';

export const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** The same person for one link or all of them: a keyed hash, never the id or the address itself. */
export const personKey = async (ctx, deviceId) => (await counterKey(ctx.env.SESSION_KEY, 'person', DEVICE_ID.test(String(deviceId || '')) ? `id:${deviceId}` : `ip:${ctx.ip}`)).slice(0, 16);

/** @param {'v'|'s'|'f'} kind */
export async function note(ctx, code, kind, who, bytes) {
  try {
    const parts = [kind, dayOf(ctx.nowSec(), ctx.env.TIMEZONE), who];
    if (kind === 'f') parts.push(String(Math.max(0, Number(bytes) || 0)));
    await ctx.db().put(`an/${code}/${randomB64u(9)}`, parts.join('|'));
  } catch {
    // a statistic is never worth an error
  }
}
