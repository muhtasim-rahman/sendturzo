/*
 * Purpose: the sign-in chain of the admin door: POST /admin/login (door ticket + Google ID token), POST /admin/pin
 *   (Google proof + 6-digit PIN, with lockout, first-admin claim and invite redemption), POST /admin/session (keep alive,
 *   the idle clock) and POST /admin/revoke (end every session of this admin).
 * Added: v1.1.0
 * Notes: after a claim or an invite the PIN answer carries a fresh admin-mode proof (`pre`), because the claim proof is single-purpose.
 *   A Google account that is not whitelisted, not the very first claimant and not holding a valid invite is refused
 *   with the generic `denied` and nothing is written except a per-IP counter. The PIN is compared in constant time as a
 *   keyed hash. The first claim and an invite are completed only after a correct PIN, with database transactions, so two
 *   people cannot both become the first admin and an invite cannot be used twice.
 */
import { readJson, isText } from './body.js';
import { sameSecret } from './secret-compare.js';
import { hashPin, isValidPin } from './admin-secrets.js';
import { signToken, verifyToken } from './tokens.js';
import { verifyGoogleIdToken } from './google-id-token.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN, adminOnly, cleanName, maskEmail, requireAdmin } from './admin-auth.js';
import { inviteKey, normalizeInvite } from './invites.js';
import { addHit, clearRecord, counterKey, lockRemaining, memoryHit, peekWindow, recordFailure } from './limits.js';
import { attemptsLeft, lockedFor } from './lockout.js';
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
  const waiting = Math.max(await lockRemaining(db, accountKey, now), await lockRemaining(db, ipKey, now));
  if (waiting > 0) throw new HttpError(429, 'locked', { retryAfter: waiting });

  const given = await hashPin(env.PIN_PEPPER, body.pin);
  if (!(await sameSecret(given, env.ADMIN_PIN_HASH))) {
    const byAccount = await recordFailure(db, accountKey, now);
    const byIp = await recordFailure(db, ipKey, now);
    const locked = Math.max(lockedFor(byAccount, now), lockedFor(byIp, now));
    if (locked > 0) throw new HttpError(429, 'locked', { retryAfter: locked });
    throw new HttpError(401, 'wrong_pin', { left: Math.min(attemptsLeft(byAccount, now), attemptsLeft(byIp, now)) });
  }
  try {
    await clearRecord(db, accountKey);
    await clearRecord(db, ipKey);
  } catch {
    // The PIN was right. A counter that could not be cleared only expires later; it must not turn success into failure.
  }

  let record;
  let first = false;
  if (pre.m === 'admin') {
    record = await currentRecordFor(db, pre);
    if (!(now - (record.t || 0) < 600)) await db.patch(`adm/${pre.sub}`, { t: now });
  } else if (pre.m === 'claim') {
    const { value, etag } = await db.getWithEtag('adm');
    record = { l: pre.em || '', n: pre.nm || '', c: now, t: now };
    if (value !== null || !(await db.putIf('adm', { [pre.sub]: record }, etag))) throw denied();
    first = true;
  } else if (pre.m === 'invite' && isText(pre.iv, 1, 64, /^[A-Za-z0-9_-]+$/)) {
    const used = await db.transaction(`inv/${pre.iv}`, (current) => (current && current.e > now ? null : undefined));
    if (!used.committed) throw denied();
    record = { l: pre.em || '', n: pre.nm || '', c: now, t: now };
    await db.put(`adm/${pre.sub}`, record);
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
