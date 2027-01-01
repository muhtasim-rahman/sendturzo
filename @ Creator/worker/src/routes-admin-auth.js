/*
 * Purpose: the sign-in chain of the admin door: POST /admin/login (door ticket + Google ID token), POST /admin/pin
 *   (Google proof + 6-digit PIN, with lockout, first-admin claim and invite redemption), POST /admin/session (keep alive,
 *   the idle clock) and POST /admin/revoke (end every session of this admin).
 * Added: v1.1.0 (resume, invite/check and device memory added in v1.2.0; the email allow-list in v1.3.2; the PIN again before sensitive
 *   actions in v1.4.1)
 * Notes: v1.2.0 adds POST /admin/resume (a remembered device gets a Google-stage proof back, the PIN is still asked) and
 *   POST /admin/invite/check (is this invite code good? asked before Google, consumes nothing), and lets the PIN answer carry a
 *   device token when the page asked to remember the device (device-trust.js). Signing out everywhere also forgets every device.
 *   After a claim or an invite the PIN answer carries a fresh admin-mode proof (`pre`), because the claim proof is single-purpose.
 *   A Google account that is not whitelisted, not the very first claimant and not holding a valid invite is refused
 *   with the generic `denied` and nothing is written except a per-IP attempt. The PIN is compared in constant time as a
 *   keyed hash, and only after the attempt has been counted (limits.js), so parallel guesses cannot outrun the lockout. The
 *   v1.3.2: when the allow-list (allow.js) is on, only listed Google accounts get through login, PIN and resume. v1.3.3: the Google
 *   name and photo are refreshed at every Google sign-in. The first claim and
 *   an invite are completed only after a correct PIN, decided by first-wins.js, so two people cannot both
 *   become the first admin and an invite cannot be used twice. No conditional database writes are used (v1.1.1).
 */
import { readJson, isText } from './body.js';
import { sameSecret } from './secret-compare.js';
import { hashPin, isValidPin } from './admin-secrets.js';
import { signToken, verifyToken } from './tokens.js';
import { verifyGoogleIdToken } from './google-id-token.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN, adminOnly, cleanName, cleanPhoto, maskEmail, requireAdmin, requireStep } from './admin-auth.js';
import { audit } from './audit.js';
import { notifySignIn } from './push.js';
import { inviteKey, normalizeInvite } from './invites.js';
import { addHit, clearAttempts, counterKey, memoryHit, peekSteps, reserveAttempts } from './limits.js';
import { firstWins } from './first-wins.js';
import { issueDevice, resolveDevice } from './device-trust.js';
import { emailKeys, keyAllowed, keysOf } from './allow.js';
import { HttpError, bad, denied, tooMany, unauthorized } from './respond.js';

const burst = (ctx, scope) => {
  const hit = memoryHit(scope, ctx.ip, POLICY.burst[scope], 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

const emailClaims = ([eh = '', ex = '']) => ({ eh, ...(ex ? { ex } : {}) });
const photoClaim = (url) => (cleanPhoto(url) ? { ph: cleanPhoto(url) } : {});
/** A new admin record from a sign-in proof. */
const newRecord = (pre, now) => ({ l: pre.em || '', n: pre.nm || '', eh: pre.eh || '', ...(pre.ex ? { ex: pre.ex } : {}), ...(pre.ph ? { p: pre.ph } : {}), c: now, t: now });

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
  const state = await peekSteps(db, key, now);
  if (state.blocked) throw tooMany(state.retryAfter);
  const refuse = async () => {
    await addHit(db, key, null, now);
    ctx.later(() => notifySignIn(ctx, 'A Google account was refused at the admin door.'));
    throw denied();
  };

  let who;
  try {
    who = await verifyGoogleIdToken(body.credential, { clientId: env.GOOGLE_CLIENT_ID, nonce: ticket.n, nowSec: now, fetchFn: ctx.fetchFn });
  } catch {
    return refuse();
  }

  const keys = await emailKeys(env, who.email);
  if (!(await keyAllowed(ctx, keys))) return refuse();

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
  const claims = { k: 'pre', sub: who.sub, m: mode, nm: cleanName(who.name), em: maskEmail(who.email), ...emailClaims(keys), ...photoClaim(who.picture), iat: now, exp: now + life };
  if (invite) claims.iv = invite;
  return { ok: true, stage: 'pin', pre: await signToken(env.SESSION_KEY, claims), exp: claims.exp };
}

async function currentRecordFor(db, pre) {
  const record = await db.get(`adm/${pre.sub}`);
  if (!record || typeof record !== 'object' || (Number.isInteger(record.r) && pre.iat <= record.r)) throw unauthorized();
  return record;
}

/** The PIN, counted and locked the same way at sign-in and before a sensitive action. */
async function checkPin(ctx, sub, pin, now) {
  const { env } = ctx;
  const db = ctx.db();
  const accountKey = await counterKey(env.SESSION_KEY, 'pin-account', sub);
  const ipKey = await counterKey(env.SESSION_KEY, 'pin-ip', ctx.ip);

  // The attempt is counted BEFORE the PIN is looked at. If either key is locked, or another request slipped in at the same
  // moment (a parallel burst), nobody gets to verify: the PIN is never compared outside the lock rules.
  const gate = await reserveAttempts(db, [accountKey, ipKey], now);
  if (!gate.ok) throw new HttpError(429, 'locked', { retryAfter: gate.retryAfter });

  const given = await hashPin(env.PIN_PEPPER, pin);
  if (!(await sameSecret(given, env.ADMIN_PIN_HASH))) {
    if (gate.lockAfter > 0) {
      ctx.later(() => notifySignIn(ctx, 'The admin PIN was locked after wrong tries.'));
      throw new HttpError(429, 'locked', { retryAfter: gate.lockAfter });
    }
    throw new HttpError(401, 'wrong_pin', { left: gate.left });
  }
  try {
    await Promise.all([clearAttempts(db, accountKey), clearAttempts(db, ipKey)]);
  } catch {
    // The PIN was right. Old attempts that could not be cleared only expire later; they must not turn success into failure.
  }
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
  await checkPin(ctx, pre.sub, body.pin, now);

  let record;
  let first = false;
  if (pre.m === 'admin') {
    record = await currentRecordFor(db, pre);
    if (!(await keyAllowed(ctx, keysOf(pre).length ? keysOf(pre) : keysOf(record)))) throw denied();
    const change = {};
    if (!(now - (record.t || 0) < 600)) change.t = now;
    if (pre.eh && record.eh !== pre.eh) change.eh = pre.eh;
    if (pre.eh && (record.ex || '') !== (pre.ex || '')) change.ex = pre.ex || null;
    if (pre.nm && record.n !== pre.nm) change.n = pre.nm;
    if (pre.ph && record.p !== pre.ph) change.p = pre.ph;
    record = { ...record, ...change };
    if (Object.keys(change).length) await db.patch(`adm/${pre.sub}`, change);
  } else if (pre.m === 'claim') {
    // The whitelist must still be empty, and exactly one of several parallel claimants wins (first-wins.js).
    if ((await db.shallow('adm')) !== null) throw denied();
    const race = await firstWins(db, 'claim');
    if (!race.won) throw denied();
    record = newRecord(pre, now);
    try {
      await db.put(`adm/${pre.sub}`, record);
    } catch (error) {
      await db.remove('claim').catch(() => {}); // let the next try win instead of leaving the door shut
      throw error;
    }
    first = true;
  } else if (pre.m === 'invite' && isText(pre.iv, 1, 64, /^[A-Za-z0-9_-]+$/)) {
    // The list is checked BEFORE the invite is read: nothing may sit between reading the invite and racing for it.
    if (!(await keyAllowed(ctx, keysOf(pre)))) throw denied();
    const invite = await db.get(`inv/${pre.iv}`);
    if (!invite || !(invite.e > now)) throw denied();
    const race = await firstWins(db, `inv/${pre.iv}/use`);
    if (!race.won) throw denied();
    record = newRecord(pre, now);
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

  await audit(ctx, { record }, pre.m === 'admin' ? 'signin' : pre.m === 'claim' ? 'admin.first' : 'admin.invited');
  const hard = now + POLICY.sessionHardSec;
  const exp = Math.min(now + POLICY.sessionIdleSec, hard);
  const session = await signToken(env.SESSION_KEY, { k: 'ses', sub: pre.sub, iat: now, exp, hard });
  const result = { ok: true, session, exp, first, me: { n: record.n || '', l: record.l || '', ...(cleanPhoto(record.p) ? { p: cleanPhoto(record.p) } : {}) } };
  if (pre.m !== 'admin') {
    // A claim or an invite proof is single-purpose. The person is an admin now, so hand over a normal 12-hour proof: after
    // an idle lock only the PIN is needed again, and the old proof cannot claim or redeem anything a second time.
    result.preExp = now + POLICY.preAdminSec;
    result.pre = await signToken(env.SESSION_KEY, { k: 'pre', sub: pre.sub, m: 'admin', nm: record.n || '', em: record.l || '', ...emailClaims([pre.eh, pre.ex]), ...photoClaim(record.p), iat: now, exp: result.preExp });
  }
  if (body.remember === true) {
    // Remember this browser (v1.2.0). A failure here must never undo a correct PIN: the person is in, just not remembered.
    try {
      const device = await issueDevice(ctx, pre.sub, now);
      result.device = device.token;
      result.deviceExp = device.exp;
    } catch {
      result.deviceFailed = true;
    }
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
  const su = admin.payload.su > now ? { su: admin.payload.su } : {}; // kept, never extended
  return { ok: true, session: await signToken(ctx.env.SESSION_KEY, { k: 'ses', sub: admin.sub, iat, exp, hard, ...su }), exp };
}

async function revoke(ctx) {
  burst(ctx, 'admin');
  const admin = await requireStep(ctx);
  await ctx.db().patch(`adm/${admin.sub}`, { r: ctx.nowSec(), d: null, push: null }); // every session, Google proof, remembered device and notification dies
  await audit(ctx, admin, 'signout.all');
  return { ok: true };
}

/**
 * v1.4.1: the PIN again, before a sensitive action. The same session comes back with `su` a minute ahead, so the next actions of
 * that minute are not asked. `iat` and `hard` stay: this does not make a session live longer.
 */
async function stepUp(ctx) {
  burst(ctx, 'pin');
  const now = ctx.nowSec();
  const body = await readJson(ctx.request, 256);
  if (!body || !isValidPin(body.pin)) throw bad();
  const admin = await requireAdmin(ctx);
  await checkPin(ctx, admin.sub, body.pin, now);
  const { hard, iat } = admin.payload;
  if (!Number.isInteger(hard) || hard <= now) throw unauthorized();
  const exp = Math.min(now + POLICY.sessionIdleSec, hard);
  const su = now + POLICY.stepSec;
  return { ok: true, session: await signToken(ctx.env.SESSION_KEY, { k: 'ses', sub: admin.sub, iat, exp, hard, su }), exp, su };
}

/** A remembered browser comes back: hand it a Google-stage proof so it can go to the PIN. Every failure looks the same. */
async function resume(ctx) {
  burst(ctx, 'resume');
  const now = ctx.nowSec();
  const body = await readJson(ctx.request, 2048);
  if (!body || !isText(body.device, 1, 1024)) throw bad();
  const found = await resolveDevice(ctx, body.device, now);
  if (!found || !(await keyAllowed(ctx, keysOf(found.record)))) throw denied();
  const claims = { k: 'pre', sub: found.sub, m: 'admin', nm: cleanName(found.record.n), em: typeof found.record.l === 'string' ? found.record.l.slice(0, 80) : '', ...emailClaims([found.record.eh, found.record.ex]), ...photoClaim(found.record.p), iat: now, exp: now + POLICY.preAdminSec };
  return { ok: true, pre: await signToken(ctx.env.SESSION_KEY, claims), exp: claims.exp, me: { n: claims.nm, l: claims.em, ...(claims.ph ? { p: claims.ph } : {}) } };
}

/**
 * Is this invite code good? Asked by the sign-in sheet BEFORE the Google button is enabled. It needs the door ticket, it shares
 * the refused-attempt counter of /admin/login (so guessing codes here costs the same as guessing there), it answers only yes or
 * the generic `denied`, and it consumes nothing: the real check and the single use still happen at sign-in and after the PIN.
 */
async function inviteCheck(ctx) {
  const { env } = ctx;
  const now = ctx.nowSec();
  burst(ctx, 'login');
  const body = await readJson(ctx.request, 4096);
  if (!body || !isText(body.ticket, 1, 2048)) throw bad();
  const ticket = await verifyToken(env.SESSION_KEY, body.ticket, 'door', now);
  if (!ticket) throw denied();
  const db = ctx.db();
  const key = await counterKey(env.SESSION_KEY, 'login', ctx.ip);
  const state = await peekSteps(db, key, now);
  if (state.blocked) throw tooMany(state.retryAfter);
  const code = normalizeInvite(body.invite);
  const hash = code ? await inviteKey(env.SESSION_KEY, code) : null;
  const found = hash ? await db.get(`inv/${hash}`) : null;
  if (!found || !(found.e > now)) {
    await addHit(db, key, null, now);
    throw denied();
  }
  return { ok: true };
}

export const adminAuthRoutes = {
  '/admin/login': { methods: ['POST'], origin: true, run: adminOnly(login) },
  '/admin/pin': { methods: ['POST'], origin: true, run: adminOnly(pin) },
  '/admin/session': { methods: ['POST'], origin: true, run: adminOnly(session) },
  '/admin/stepup': { methods: ['POST'], origin: true, run: adminOnly(stepUp) },
  '/admin/revoke': { methods: ['POST'], origin: true, run: adminOnly(revoke) },
  '/admin/resume': { methods: ['POST'], origin: true, run: adminOnly(resume) },
  '/admin/invite/check': { methods: ['POST'], origin: true, run: adminOnly(inviteCheck) },
};
