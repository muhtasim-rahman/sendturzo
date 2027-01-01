/*
 * Purpose: managing who may sign in: POST /admin/invite (make a single-use invite code), /admin/invites (the codes still waiting)
 *   and /admin/invites/remove (revoke one), POST /admin/admins (list admins, masked) and /admin/admins/remove (take one out).
 * Added: v1.1.0 (the secret address in the invite answer in v1.3.2)
 * Notes: every route needs a valid admin session. The page never sees a Google account id: admins are listed under an
 *   opaque handle. Removing yourself or the last admin is refused, so the door cannot be locked by a slip.
 *   v1.3.2: the invite answer carries the secret admin address when the optional variable ADMIN_PATH holds it, and only when it matches
 *   ADMIN_PATH_HASH, so a wrong value is reported instead of being handed to a new admin. Only a signed-in admin ever receives it.
 *   v1.3.4: the maker chooses how long a code lives (30 minutes unless chosen). Waiting codes are listed by their last four characters
 *   only: the code itself is still kept nowhere, so it can be told apart and revoked but never read again.
 */
import { readJson, isText } from './body.js';
import { randomCode } from './crypto-util.js';
import { POLICY } from './admin-policy.js';
import { adminHandle, adminOnly, cleanPhoto, requireAdmin, requireStep } from './admin-auth.js';
import { audit } from './audit.js';
import { INVITE_ALPHABET, INVITE_LENGTH, formatInvite, inviteKey } from './invites.js';
import { hashDoorPath, isValidDoorPath } from './admin-secrets.js';
import { sameSecret } from './secret-compare.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function doorAddress(env) {
  const path = String(env.ADMIN_PATH || '').trim();
  if (!path) return { addressState: 'off' };
  if (!isValidDoorPath(path) || !(await sameSecret(await hashDoorPath(env.PIN_PEPPER, path), env.ADMIN_PATH_HASH))) return { addressState: 'mismatch' };
  return { addressState: 'ok', address: `${String(env.PUBLIC_SITE).split(',')[0].trim().replace(/\/+$/, '')}/${path}` };
}

const INVITE_ID = /^[A-Za-z0-9_-]{22}$/;

/** The codes that still work; the ones whose time ended are dropped on the way. */
async function waiting(db, now) {
  const all = (await db.get('inv')) || {};
  const stale = {};
  const live = [];
  for (const [id, value] of Object.entries(all)) {
    if (value && value.e > now) live.push([id, value]);
    else stale[id] = null;
  }
  if (Object.keys(stale).length) await db.patch('inv', stale);
  return live;
}

async function invite(ctx) {
  burst(ctx);
  const now = ctx.nowSec();
  const body = (await readJson(ctx.request, 256)) || {};
  const ttl = body.ttl === undefined ? POLICY.inviteSec : body.ttl;
  if (!POLICY.inviteTtls.includes(ttl)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const pending = (await waiting(db, now)).filter(([, v]) => v.by === admin.sub).length;
  if (pending >= POLICY.inviteMaxPending) throw new HttpError(429, 'too_many_invites');
  const code = randomCode(INVITE_ALPHABET, INVITE_LENGTH);
  const exp = now + ttl;
  await db.put(`inv/${await inviteKey(ctx.env.SESSION_KEY, code)}`, { by: admin.sub, e: exp, c: now, h: code.slice(-4) });
  await audit(ctx, admin, 'invite.create', `...${code.slice(-4)}`);
  return { ok: true, code: formatInvite(code), exp, ...(await doorAddress(ctx.env)) };
}

async function listInvites(ctx) {
  burst(ctx);
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const live = await waiting(db, ctx.nowSec());
  const people = live.length ? (await db.get('adm')) || {} : {};
  const invites = live
    .map(([id, v]) => ({ id, hint: typeof v.h === 'string' ? v.h : '', created: v.c || 0, exp: v.e, by: people[v.by]?.n || people[v.by]?.l || '', mine: v.by === admin.sub }))
    .sort((a, b) => b.created - a.created);
  return { ok: true, invites };
}

async function removeInvite(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.id, 22, 22, INVITE_ID)) throw bad();
  const admin = await requireStep(ctx);
  await ctx.db().remove(`inv/${body.id}`);
  await audit(ctx, admin, 'invite.remove');
  return { ok: true };
}

async function listAdmins(ctx) {
  burst(ctx);
  const admin = await requireAdmin(ctx);
  const all = (await ctx.db().get('adm')) || {};
  const admins = [];
  for (const [sub, record] of Object.entries(all)) {
    if (!record || typeof record !== 'object') continue;
    admins.push({ hid: await adminHandle(ctx.env.SESSION_KEY, sub), n: record.n || '', l: record.l || '', p: cleanPhoto(record.p), c: record.c || 0, t: record.t || 0, me: sub === admin.sub });
  }
  admins.sort((a, b) => a.c - b.c);
  return { ok: true, admins };
}

async function removeAdmin(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.hid, 16, 16, /^[A-Za-z0-9_-]+$/)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const all = (await db.get('adm')) || {};
  let target = null;
  for (const sub of Object.keys(all)) if ((await adminHandle(ctx.env.SESSION_KEY, sub)) === body.hid) target = sub;
  if (!target) throw missing();
  if (target === admin.sub) throw new HttpError(400, 'cannot_remove_self');
  if (Object.keys(all).length <= 1) throw new HttpError(400, 'last_admin');
  await db.remove(`adm/${target}`);
  await audit(ctx, admin, 'admin.remove', all[target].n || all[target].l || '');
  return { ok: true };
}

export const adminPeopleRoutes = {
  '/admin/invite': { methods: ['POST'], origin: true, run: adminOnly(invite) },
  '/admin/invites': { methods: ['POST'], origin: true, run: adminOnly(listInvites) },
  '/admin/invites/remove': { methods: ['POST'], origin: true, run: adminOnly(removeInvite) },
  '/admin/admins': { methods: ['POST'], origin: true, run: adminOnly(listAdmins) },
  '/admin/admins/remove': { methods: ['POST'], origin: true, run: adminOnly(removeAdmin) },
};
