/*
 * Purpose: the sign-in chain of the admin door: POST /admin/login (door ticket + Google ID token), POST /admin/pin
 *   (Google proof + 6-digit PIN, with lockout, first-admin claim and invite redemption), POST /admin/session (keep alive,
 *   the idle clock) and POST /admin/revoke (end every session of this admin).
 * Added: v1.1.0
 * Notes: after a claim or an invite the PIN answer carries a fresh admin-mode proof (`pre`), because the claim proof is single-purpose.
 *   A Google account that is not whitelisted, not the very first claimant and not holding a valid invite is refused
 *   with the generic `denied` and nothing is written except a per-IP attempt. The PIN is compared in constant time as a
 *   keyed hash, and only after the attempt has been counted (limits.js), so parallel guesses cannot outrun the lockout. The
 *   first claim and an invite are completed only after a correct PIN, decided by first-wins.js, so two people cannot both
 *   become the first admin and an invite cannot be used twice. No conditional database writes are used (v1.1.1).
 */
import { readJson, isText } from './body.js';
import { sameSecret } from './secret-compare.js';
import { hashPin, isValidPin } from './admin-secrets.js';
import { signToken, verifyToken } from './tokens.js';
import { verifyGoogleIdToken } from './google-id-token.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN, adminOnly, cleanName, maskEmail, requireAdmin } from './admin-auth.js';
import { inviteKey, normalizeInvite } from './invites.js';
import { addHit, clearAttempts, counterKey, memoryHit, peekWindow, reserveAttempts } from './limits.js';
import { firstWins } from './first-wins.js';
import { HttpError, bad, denied, tooMany, unauthorized } from './respond.js';

const burst = (ctx, scope) => {
  const hit = memoryHit(scope, ctx.ip, POLICY.burst[scope], 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function login(ctx) {
  const { env } = ctx;
  const now = ctx.nowSec();
  burst(ctx, 'login');
  const body = await readJson(ctx.request, 8192);
  if (!body || !isText(body.ticket, 1, 2048) || !isText(body.credential, 1, 4096)) throw bad();
  const ticket = await verifyToken(env.SESSION_KEY, body.ticket, 'door', now);
  if (!ticket || !isText(ticket.n, 1, 64)) throw denied();

  const db = ctx.db();
  const key = await counterKey(env.SESSION_KEY, 'login', ctx.ip);
  const state = await peekWindow(db, key, POLICY.loginFails, now);
  if (state.blocked) throw tooMany(state.retryAfter);
  const refuse = async () => {
    await addHit(db, key, POLICY.loginFails, now);
    throw denied();
  };

  let who;
  try {
    who = await verifyGoogleIdToken(body.credential, { clientId: env.GOOGLE_CLIENT_ID, nonce: ticket.n, nowSec: now, fetchFn: ctx.fetchFn });
  } catch {
    return refuse();
  }

  let mode;
  let invite = null;
  if (await db.get(`adm/${who.sub}`)) {
    mode = 'admin';
  } else if ((await db.shallow('adm')) === null) {
    mode = 'claim';
  } else {
    const code = normalizeInvite(body.invite);
    const hash = code ? await inviteKey(env.SESSION_KEY, code) : null;
    const found = hash ? await db.get(`inv/${hash}`) : null;
    if (!found || !(found.e > now)) return refuse();
    mode = 'invite';
    invite = hash;
  }

  const life = mode === 'admin' ? POLICY.preAdminSec : POLICY.preOnceSec;
  const claims = { k: 'pre', sub: who.sub, m: mode, nm: cleanName(who.name), em: maskEmail(who.email), iat: now, exp: now + life };
  if (invite) claims.iv = invite;
  return { ok: true, stage: 'pin', pre: await signToken(env.SESSION_KEY, claims), exp: claims.exp };
}

async function currentRecordFor(db, pre) {
  const record = await db.get(`adm/${pre.sub}`);
  if (!record || typeof record !== 'object' || (Number.isInteger(record.r) && pre.iat <= record.r)) throw unauthorized();
  return record;
}

async function pin(ctx) {
  const { env } = ctx;
  const now = ctx.nowSec();
  burst(ctx, 'pin');
  const body = await readJson(ctx.request, 2048);
  if (!body || !isValidPin(body.pin) || !isText(body.pre, 1, 2048)) throw bad();
  const pre = await verifyToken(env.SESSION_KEY, body.pre, 'pre', now);
  if (!pre || !SUB_PATTERN.test(String(pre.sub))) throw unauthorized();

  const db = ctx.db();
  const accountKey = await counterKey(env.SESSION_KEY, 'pin-account', pre.sub);
  const ipKey = await counterKey(env.SESSION_KEY, 'pin-ip', ctx.ip);

  // The attempt is counted BEFORE the PIN is looked at. If either key is locked, or another request slipped in at the same
  // moment (a parallel burst), nobody gets to verify: the PIN is never compared outside the lock rules.
  const gate = await reserveAttempts(db, [accountKey, ipKey], now);
  if (!gate.ok) throw new HttpError(429, 'locked', { retryAfter: gate.retryAfter });

  const given = await hashPin(env.PIN_PEPPER, body.pin);
  if (!(await sameSecret(given, env.ADMIN_PIN_HASH))) {
    if (gate.lockAfter > 0) throw new HttpError(429, 'locked', { retryAfter: gate.lockAfter });
    throw new HttpError(401, 'wrong_pin', { left: gate.left });
  }
  try {
    await Promise.all([clearAttempts(db, accountKey), clearAttempts(db, ipKey)]);
  } catch {
    // The PIN was right. Old attempts that could not be cleared only expire later; they must not turn success into failure.
  }

  let record;
  let first = false;
  if (pre.m === 'admin') {
    record = await currentRecordFor(db, pre);
    if (!(now - (record.t || 0) < 600)) await db.patch(`adm/${pre.sub}`, { t: now });
  } else if (pre.m === 'claim') {
    // The whitelist must still be empty, and exactly one of several parallel claimants wins (first-wins.js).
    if ((await db.shallow('adm')) !== null) throw denied();
    const race = await firstWins(db, 'claim');
    if (!race.won) throw denied();
    record = { l: pre.em || '', n: pre.nm || '', c: now, t: now };
    try {
      await db.put(`adm/${pre.sub}`, record);
    } catch (error) {
      await db.remove('claim').catch(() => {}); // let the next try win instead of leaving the door shut
      throw error;
    }
    first = true;
  } else if (pre.m === 'invite' && isText(pre.iv, 1, 64, /^[A-Za-z0-9_-]+$/)) {
    const invite = await db.get(`inv/${pre.iv}`);
    if (!invite || !(invite.e > now)) throw denied();
    const race = await firstWins(db, `inv/${pre.iv}/use`);
    if (!race.won) throw denied();
    record = { l: pre.em || '', n: pre.nm || '', c: now, t: now };
    try {
      await db.put(`adm/${pre.sub}`, record);
    } catch (error) {
      await db.remove(`inv/${pre.iv}/use`).catch(() => {}); // the invite stays usable
      throw error;
    }
    await db.remove(`inv/${pre.iv}`); // single use: gone
  } else {
    throw unauthorized();
  }

  const hard = now + POLICY.sessionHardSec;
  const exp = Math.min(now + POLICY.sessionIdleSec, hard);
  const session = await signToken(env.SESSION_KEY, { k: 'ses', sub: pre.sub, iat: now, exp, hard });
  const result = { ok: true, session, exp, first, me: { n: record.n || '', l: record.l || '' } };
  if (pre.m !== 'admin') {
    // A claim or an invite proof is single-purpose. The person is an admin now, so hand over a normal 12-hour proof: after
    // an idle lock only the PIN is needed again, and the old proof cannot claim or redeem anything a second time.
    result.preExp = now + POLICY.preAdminSec;
    result.pre = await signToken(env.SESSION_KEY, { k: 'pre', sub: pre.sub, m: 'admin', nm: record.n || '', em: record.l || '', iat: now, exp: result.preExp });
  }
  return result;
}

async function session(ctx) {
  burst(ctx, 'session');
  const now = ctx.nowSec();
  const admin = await requireAdmin(ctx);
  const { hard, iat } = admin.payload;
  if (!Number.isInteger(hard) || hard <= now) throw unauthorized();
  const exp = Math.min(now + POLICY.sessionIdleSec, hard);
  if (!(now - (admin.record.t || 0) < 600)) await ctx.db().patch(`adm/${admin.sub}`, { t: now });
  return { ok: true, session: await signToken(ctx.env.SESSION_KEY, { k: 'ses', sub: admin.sub, iat, exp, hard }), exp };
}

async function revoke(ctx) {
  burst(ctx, 'admin');
  const admin = await requireAdmin(ctx);
  await ctx.db().patch(`adm/${admin.sub}`, { r: ctx.nowSec() });
  return { ok: true };
}

export const adminAuthRoutes = {
  '/admin/login': { methods: ['POST'], origin: true, run: adminOnly(login) },
  '/admin/pin': { methods: ['POST'], origin: true, run: adminOnly(pin) },
  '/admin/session': { methods: ['POST'], origin: true, run: adminOnly(session) },
  '/admin/revoke': { methods: ['POST'], origin: true, run: adminOnly(revoke) },
};
