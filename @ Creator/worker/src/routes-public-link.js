/*
 * Purpose: what a sender's page may ask about a link: GET /link?c=<code> answers whether it is ready, expired, paused or stopped, and
 *   the few options the sender's screen needs (passcode asked, prefilled and locked fields, required fields).
 * Added: v1.2.0
 * Notes: needs no sign-in, so it is deliberately small: it never returns the folder, the label, the creator or the passcode hash, and an
 *   unknown or malformed code is the same plain not_found. The code itself is the secret (about 50 bits), so asking is rate limited per
 *   address. The answer is never cached. Uploading arrives in v1.3.
 */
import { POLICY } from './admin-policy.js';
import { memoryHit } from './limits.js';
import { missing, tooMany } from './respond.js';
import { CODE_PATTERN, publicView } from './links.js';

async function info(ctx) {
  const hit = memoryHit('linkinfo', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const code = ctx.url.searchParams.get('c') || '';
  if (!CODE_PATTERN.test(code)) throw missing();
  const link = await ctx.db().get(`lnk/${code}`);
  if (!link || typeof link !== 'object') throw missing();
  return publicView(link, ctx.nowSec());
}

export const publicLinkRoutes = {
  '/link': { methods: ['GET'], origin: false, run: info },
};
