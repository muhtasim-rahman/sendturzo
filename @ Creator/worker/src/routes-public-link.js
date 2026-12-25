/*
 * Purpose: what a sender's page may ask about a link: GET /link?c=<code> answers whether it is ready, expired, paused or stopped, and
 *   the few options the sender's screen needs (passcode asked, prefilled and locked fields, required fields).
 * Added: v1.2.0 (the Turnstile site key plumbing in v1.3.0; visit counting, the per-device limit, the report address in v1.3.2)
 * Notes: needs no sign-in, so it is deliberately small: it never returns the folder, the label, the creator or the passcode hash, and an
 *   unknown or malformed code is the same plain not_found. The code itself is the secret (about 50 bits), so asking is rate limited per
 *   address. The answer is never cached. `d` is the browser's random id (only used for a link with a per-device limit and to count
 *   different visitors), `v=1` marks the first look of a page load, so the page's later refreshes are not counted again.
 */
import { POLICY } from './admin-policy.js';
import { memoryHit } from './limits.js';
import { missing, tooMany } from './respond.js';
import { CODE_PATTERN, publicView } from './links.js';
import { note, personKey } from './stats.js';

async function info(ctx) {
  const hit = memoryHit('linkinfo', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const code = ctx.url.searchParams.get('c') || '';
  if (!CODE_PATTERN.test(code)) throw missing();
  const link = await ctx.db().get(`lnk/${code}`);
  if (!link || typeof link !== 'object') throw missing();
  const view = publicView(link, ctx.nowSec());
  const device = ctx.url.searchParams.get('d') || '';
  const first = ctx.url.searchParams.get('v') === '1';
  const who = link.md > 0 || first ? await personKey(ctx, device) : '';
  if (link.md > 0) {
    const used = Number(await ctx.db().get(`dvc/${code}/${who}`)) || 0;
    view.device = { max: link.md, used };
    if (used >= link.md && view.state === 'ready') view.state = 'device_full';
  }
  if (first) await note(ctx, code, 'v', who);
  // v1.3.2: where a sender may mail an error summary. An optional Cloudflare variable, never in the code (D-17).
  const contact = String(ctx.env.CONTACT_EMAIL || '').trim();
  if (/^[^\s@<>?&]{1,64}@[^\s@<>?&]{3,190}$/.test(contact)) view.contact = contact;
  // v1.3.0: the public Turnstile site key lives in a Cloudflare variable (D-17); the page gets it here. Nothing uses it before v1.4.
  const key = String(ctx.env.TURNSTILE_SITE_KEY || '');
  return /^[0-9A-Za-z_-]{10,64}$/.test(key) ? { ...view, turnstileKey: key } : view;
}

export const publicLinkRoutes = {
  '/link': { methods: ['GET'], origin: false, run: info },
};
