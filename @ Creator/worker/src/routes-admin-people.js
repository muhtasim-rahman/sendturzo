/*
 * Purpose: managing who may sign in: POST /admin/invite (make a single-use 24-hour invite code), POST /admin/admins
 *   (list admins, masked) and POST /admin/admins/remove (take an admin out of the whitelist).
 * Added: v1.1.0 (the secret address in the invite answer in v1.3.2)
 * Notes: every route needs a valid admin session. The page never sees a Google account id: admins are listed under an
 *   opaque handle. Removing yourself or the last admin is refused, so the door cannot be locked by a slip.
 *   v1.3.2: the invite answer carries the secret admin address when the optional variable ADMIN_PATH holds it, and only when it matches
 *   ADMIN_PATH_HASH, so a wrong value is reported instead of being handed to a new admin. Only a signed-in admin ever receives it.
 */
import { readJson, isText } from './body.js';
import { randomCode } from './crypto-util.js';
import { POLICY } from './admin-policy.js';
import { adminHandle, adminOnly, cleanPhoto, requireAdmin } from './admin-auth.js';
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

async function invite(ctx) {
  burst(ctx);
  const now = ctx.nowSec();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const all = (await db.get('inv')) || {};
  const stale = {};
  let pending = 0;
  for (const [key, value] of Object.entries(all)) {
    if (value && value.e > now) {
      if (value.by === admin.sub) pending++;
    } else {
      stale[key] = null;
    }
  }
  if (Object.keys(stale).length) await db.patch('inv', stale);
  if (pending >= POLICY.inviteMaxPending) throw new HttpError(429, 'too_many_invites');
  const code = randomCode(INVITE_ALPHABET, INVITE_LENGTH);
  const exp = now + POLICY.inviteSec;
  await db.put(`inv/${await inviteKey(ctx.env.SESSION_KEY, code)}`, { by: admin.sub, e: exp });
  return { ok: true, code: formatInvite(code), exp, ...(await doorAddress(ctx.env)) };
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
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const all = (await db.get('adm')) || {};
  let target = null;
  for (const sub of Object.keys(all)) if ((await adminHandle(ctx.env.SESSION_KEY, sub)) === body.hid) target = sub;
  if (!target) throw missing();
  if (target === admin.sub) throw new HttpError(400, 'cannot_remove_self');
  if (Object.keys(all).length <= 1) throw new HttpError(400, 'last_admin');
  await db.remove(`adm/${target}`);
  return { ok: true };
}

export const adminPeopleRoutes = {
  '/admin/invite': { methods: ['POST'], origin: true, run: adminOnly(invite) },
  '/admin/admins': { methods: ['POST'], origin: true, run: adminOnly(listAdmins) },
  '/admin/admins/remove': { methods: ['POST'], origin: true, run: adminOnly(removeAdmin) },
};
