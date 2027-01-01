/*
 * Purpose: guards against guessing: the Turnstile check (asked only on suspicion), the "human" proof it gives, and the stepped
 *   lock on wrong link addresses.
 * Added: v1.4.1
 * Notes: nothing here limits how much one address may SEND (the owner's rule). Wrong addresses are counted by a keyed hash of the
 *   IP: from the 5th a Turnstile check is asked (when both Turnstile variables are set), from the 10th the same stepped wait as
 *   for invite codes. An unusual number of sends is counted per link, not per address.
 */
import { POLICY } from './admin-policy.js';
import { counterKey } from './limits.js';
import { SOFT_FREE, attemptsIn, lockRemaining, staleIds } from './lockout.js';
import { signToken, verifyToken } from './tokens.js';
import { HttpError, tooMany } from './respond.js';
import { sha256B64u } from './crypto-util.js';

const VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const SITE_KEY = /^[0-9A-Za-z_-]{10,64}$/;

export const turnstileReady = (env) => SITE_KEY.test(String(env.TURNSTILE_SITE_KEY || '')) && String(env.TURNSTILE_SECRET || '').length >= 10;
export const challenge = (env) => new HttpError(403, 'challenge', { siteKey: env.TURNSTILE_SITE_KEY });
const ipMark = (ctx) => counterKey(ctx.env.SESSION_KEY, 'human', ctx.ip);

/** Ask Cloudflare about the widget's answer; a good one becomes a proof for this address, valid an hour. */
export async function proveHuman(ctx, response) {
  if (!turnstileReady(ctx.env)) throw new HttpError(409, 'challenge_off');
  let data = null;
  try {
    const res = await ctx.fetchFn(VERIFY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: ctx.env.TURNSTILE_SECRET, response, remoteip: ctx.ip }).toString(), signal: AbortSignal.timeout(8000) });
    data = await res.json();
  } catch {
    throw new HttpError(502, 'try_again');
  }
  const host = new URL(String(ctx.env.PUBLIC_SITE).split(',')[0].trim()).hostname;
  if (!data?.success || (data.hostname && data.hostname !== host)) throw new HttpError(403, 'challenge_failed');
  const now = ctx.nowSec();
  return signToken(ctx.env.SESSION_KEY, { k: 'human', m: await ipMark(ctx), iat: now, exp: now + POLICY.humanSec });
}

export async function isHuman(ctx, token) {
  if (typeof token !== 'string' || !token || token.length > 600) return false;
  const proof = await verifyToken(ctx.env.SESSION_KEY, token, 'human', ctx.nowSec());
  return Boolean(proof) && proof.m === (await ipMark(ctx));
}

/** Call before looking a typed address up; `miss()` counts a wrong one. */
export async function guessGate(ctx, human) {
  const db = ctx.db();
  const now = ctx.nowSec();
  const key = await counterKey(ctx.env.SESSION_KEY, 'guess', ctx.ip);
  const entries = await db.get(`sec/${key}`);
  const wait = lockRemaining(entries, now, SOFT_FREE);
  if (wait > 0) throw tooMany(wait);
  if (attemptsIn(entries, now).length >= POLICY.guessChallenge && turnstileReady(ctx.env) && !(await isHuman(ctx, human))) throw challenge(ctx.env);
  // The same wrong address counts once: a page left open on a deleted link asks again every half minute and must not lock anyone.
  return {
    miss: async (code) => {
      const id = (await sha256B64u(code)).slice(0, 16);
      if (!entries?.[id]) await db.patch(`sec/${key}`, { ...Object.fromEntries(staleIds(entries, now).map((old) => [old, null])), [id]: now });
    },
  };
}

/** Many sends on one link in a short time: the next sender is asked to pass Turnstile (never refused for it). */
export async function linkRate(ctx, code, human) {
  const db = ctx.db();
  const now = ctx.nowSec();
  const entries = await db.get(`rate/${code}`);
  const { limit, windowSec } = POLICY.linkRate;
  if (attemptsIn(entries, now, windowSec).length >= limit && turnstileReady(ctx.env) && !(await isHuman(ctx, human))) throw challenge(ctx.env);
  return {
    count: (id) => db.patch(`rate/${code}`, { ...Object.fromEntries(staleIds(entries, now, windowSec).map((old) => [old, null])), [id]: now }),
  };
}
