/*
 * Purpose: the "Allowed emails" list on the Account screen: show it, add an address, remove one.
 * Added: v1.3.2
 * Notes: the rules are in allow.js. The first entry also adds the signed-in admin, so the list can never lock out the person making it.
 *   Turning it on signs out every admin whose address is not on it; removing an entry signs that admin out. Your own entry can only be
 *   removed when it is the last one (that turns the list off again). Only masked addresses are stored or shown.
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { MAX_ALLOWED, allowList, emailKey, envKeys, maskAllowed, normalizeEmail } from './allow.js';

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function answer(ctx, admin) {
  const list = await allowList(ctx.db());
  const items = Object.entries(list)
    .map(([id, v]) => ({ id, email: (v && v.m) || '', added: (v && v.c) || 0, me: id === admin.record.eh }))
    .sort((a, b) => Number(b.me) - Number(a.me) || a.added - b.added);
  return { ok: true, items, env: (await envKeys(ctx.env)).size, max: MAX_ALLOWED };
}

/** End the sessions and remembered devices of the other admins `match` picks. Their records stay, and the list decides at sign-in. */
async function signOut(ctx, admin, match) {
  const db = ctx.db();
  const env = await envKeys(ctx.env);
  for (const [sub, record] of Object.entries((await db.get('adm')) || {})) {
    if (sub === admin.sub || !record || typeof record !== 'object' || env.has(record.eh)) continue;
    if (match(record.eh || '')) await db.patch(`adm/${sub}`, { r: ctx.nowSec(), d: null });
  }
}

async function list(ctx) {
  burst(ctx);
  return answer(ctx, await requireAdmin(ctx));
}

async function add(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.email, 3, 254)) throw bad();
  const email = normalizeEmail(body.email);
  if (!email) throw new HttpError(400, 'bad_email');
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const before = await allowList(db);
  const first = !Object.keys(before).length;
  // The own address is only known from a Google sign-in since v1.3.2.
  if (first && !admin.record.eh) throw new HttpError(409, 'signin_again');
  const key = await emailKey(ctx.env, email);
  if (Object.keys(before).length >= MAX_ALLOWED && !before[key]) throw new HttpError(409, 'too_many_allowed');
  const now = ctx.nowSec();
  if (first) await db.put(`allow/${admin.record.eh}`, { m: admin.record.l || '', c: now });
  if (key !== admin.record.eh) await db.put(`allow/${key}`, { m: maskAllowed(email), c: now });
  if (first) await signOut(ctx, admin, (eh) => eh !== key && eh !== admin.record.eh);
  return answer(ctx, admin);
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.id, 22, 22, /^[A-Za-z0-9_-]+$/)) throw bad();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const entries = await allowList(db);
  if (!entries[body.id]) throw missing();
  if (body.id === admin.record.eh && Object.keys(entries).length > 1) throw new HttpError(400, 'cannot_remove_self');
  await db.remove(`allow/${body.id}`);
  if (body.id !== admin.record.eh) await signOut(ctx, admin, (eh) => eh === body.id);
  return answer(ctx, admin);
}

export const adminAllowRoutes = {
  '/admin/allow': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/allow/add': { methods: ['POST'], origin: true, run: adminOnly(add) },
  '/admin/allow/remove': { methods: ['POST'], origin: true, run: adminOnly(remove) },
};
