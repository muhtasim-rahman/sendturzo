/*
 * Purpose: what a sender's page may ask about a link: GET /link?c=<code> answers whether it is ready, expired, paused or stopped, and
 *   the few options the sender's screen needs (passcode asked, prefilled and locked fields, required fields).
 * Added: v1.2.0 (the Turnstile site key plumbing in v1.3.0; visit counting, the per-device limit, the report address in v1.3.2;
 *   the hourly limit in v1.3.3)
 * Notes: needs no sign-in, so it is deliberately small: it never returns the folder, the label, the creator or the passcode hash, and an
 *   unknown or malformed code is the same plain not_found. The code itself is the secret (about 50 bits), so asking is rate limited per
 *   address. The answer is never cached. `d` is the browser's random id (only used for the per-device limits and to count
 *   different visitors), `v=1` marks the first look of a page load, so the page's later refreshes are not counted again.
 */
import { POLICY } from './admin-policy.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { isText, readJson } from './body.js';
import { verifyToken } from './tokens.js';
import { CODE_PATTERN, perHourOf, publicView, stateOf } from './links.js';
import { mediaView } from './media.js';
import { DEVICE_ID, note, personKey } from './stats.js';
import { hourUse } from './sends.js';
import { pausedSince } from './kill.js';
import { guessGate, proveHuman } from './guard.js';

async function info(ctx) {
  const hit = memoryHit('linkinfo', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const code = ctx.url.searchParams.get('c') || '';
  if (!CODE_PATTERN.test(code)) throw missing();
  const gate = await guessGate(ctx, ctx.url.searchParams.get('h') || '');
  const link = await ctx.db().get(`lnk/${code}`);
  if (!link || typeof link !== 'object') {
    await gate.miss(code);
    throw missing();
  }
  const view = publicView(link, ctx.nowSec(), Boolean(await pausedSince(ctx.db())));
  const device = ctx.url.searchParams.get('d') || '';
  const first = ctx.url.searchParams.get('v') === '1';
  const perHour = perHourOf(link);
  const known = DEVICE_ID.test(device);
  const who = (known && (link.md > 0 || perHour > 0)) || first ? await personKey(ctx, device) : '';
  // Without the browser's id there is nothing to count by; the start route still enforces the limits.
  if (link.md > 0 && known) {
    const used = Number(await ctx.db().get(`dvc/${code}/${who}`)) || 0;
    view.device = { max: link.md, used };
    if (used >= link.md && view.state === 'ready') view.state = 'device_full';
  }
  if (perHour > 0 && known) {
    const now = ctx.nowSec();
    const hour = hourUse(await ctx.db().get(`dvh/${code}/${who}`), now, perHour);
    view.hour = { max: perHour, used: hour.used };
    if (hour.again && view.state === 'ready') {
      view.state = 'device_wait';
      view.again = hour.again;
    }
  }
  if (first) await note(ctx, code, 'v', who);
  // v1.3.2: where a sender may mail an error summary. An optional Cloudflare variable, never in the code (D-17).
  const contact = String(ctx.env.CONTACT_EMAIL || '').trim();
  if (/^[^\s@<>?&]{1,64}@[^\s@<>?&]{3,190}$/.test(contact)) view.contact = contact;
  // v1.3.0: the public Turnstile site key lives in a Cloudflare variable (D-17); the page gets it here. Nothing uses it before v1.4.
  const key = String(ctx.env.TURNSTILE_SITE_KEY || '');
  return /^[0-9A-Za-z_-]{10,64}$/.test(key) ? { ...view, turnstileKey: key } : view;
}

/** v1.4.0: the photo or video of a link that asks for a passcode: given only with the proof that the passcode was right. */
async function media(ctx) {
  const hit = memoryHit('linkmedia', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const body = await readJson(ctx.request, 1536);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN) || !isText(body.pass, 0, 600)) throw bad();
  const gate = await guessGate(ctx, body.human); // v1.4.1: this route must not be a way round the guard
  const link = await ctx.db().get(`lnk/${body.code}`);
  if (!link || typeof link !== 'object') {
    await gate.miss(body.code);
    throw missing();
  }
  if (stateOf(link, ctx.nowSec()) !== 'ready' || (await pausedSince(ctx.db()))) return { ok: true, media: null };
  if (link.pw) {
    const proof = await verifyToken(ctx.env.SESSION_KEY, body.pass, 'pass', ctx.nowSec());
    if (!proof || proof.c !== body.code || proof.h !== String(link.pw).slice(0, 12)) throw new HttpError(403, 'passcode_required');
  }
  return { ok: true, media: mediaView(link.mm) };
}

/** v1.4.1: the answer of the Turnstile widget, traded for a proof that counts for an hour from this address. */
async function human(ctx) {
  const hit = memoryHit('human', ctx.ip, 20, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
  const body = await readJson(ctx.request, 4096);
  if (!body || !isText(body.token, 1, 2048)) throw bad();
  return { ok: true, human: await proveHuman(ctx, body.token) };
}

export const publicLinkRoutes = {
  '/human': { methods: ['POST'], origin: true, run: human },
  '/link': { methods: ['GET'], origin: false, run: info },
  '/link/media': { methods: ['POST'], origin: true, run: media },
};
