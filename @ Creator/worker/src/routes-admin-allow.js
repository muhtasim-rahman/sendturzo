/*
 * Purpose: the "Allowed emails" list on the Account screen: show it, add an address, remove one.
 * Added: v1.3.2 (the on/off switch in v1.3.3)
 * Notes: the rules are in allow.js. v1.3.3: adding an address only saves it; the switch decides whether the list is enforced. Turning it
 *   on also adds the signed-in admin (so the list can never lock out the person using it) and signs out every admin who is not on it.
 *   While it is on, removing an entry signs that admin out, your own entry can only go when it is the last one, and removing the last
 *   entry turns the switch off. Turning it off signs nobody out. Only masked addresses are stored or shown.
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin, requireStep } from './admin-auth.js';
import { audit } from './audit.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { MAX_ALLOWED, allowState, emailKeys, envCount, envKeys, keysOf, maskAllowed, normalizeEmail } from './allow.js';

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function answer(ctx, admin) {
  const { list, on } = await allowState(ctx.db());
  const mine = keysOf(admin.record);
  const items = Object.entries(list)
    .map(([id, v]) => ({ id, email: (v && v.m) || '', added: (v && v.c) || 0, me: mine.includes(id) }))
    .sort((a, b) => Number(b.me) - Number(a.me) || a.added - b.added);
  return { ok: true, on, items, env: envCount(ctx.env), max: MAX_ALLOWED };
}

/** End the sessions and remembered devices of the other admins `match` picks. Their records stay, and the list decides at sign-in. */
async function signOut(ctx, admin, match) {
  const db = ctx.db();
  const env = await envKeys(ctx.env);
  for (const [sub, record] of Object.entries((await db.get('adm')) || {})) {
    if (sub === admin.sub || !record || typeof record !== 'object') continue;
    const keys = keysOf(record);
    if (keys.some((key) => env.has(key))) continue;
    if (match(keys)) await db.patch(`adm/${sub}`, { r: ctx.nowSec(), d: null, push: null });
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
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const { list: before, on } = await allowState(db);
  const keys = await emailKeys(ctx.env, email);
  if (!keys.some((key) => before[key])) {
    if (Object.keys(before).length >= MAX_ALLOWED) throw new HttpError(409, 'too_many_allowed');
    await db.put('cfg/allow', { on }); // written first, so the first entry does not switch the list on by itself
    await db.put(`allow/${keys[0]}`, { m: maskAllowed(email), c: ctx.nowSec() });
    await audit(ctx, admin, 'allow.add', maskAllowed(email));
    // While the list is on, someone who was signed out by it stays out until they sign in with Google again.
  }
  return answer(ctx, admin);
}

async function toggle(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || typeof body.on !== 'boolean') throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  if (!body.on) {
    await db.put('cfg/allow', { on: false });
    await audit(ctx, admin, 'allow.off');
    return answer(ctx, admin);
  }
  // The own address is only known from a Google sign-in since v1.3.2.
  const mine = keysOf(admin.record);
  if (!mine.length) throw new HttpError(409, 'signin_again');
  const { list: entries } = await allowState(db);
  if (!mine.some((key) => entries[key])) {
    if (Object.keys(entries).length >= MAX_ALLOWED) throw new HttpError(409, 'too_many_allowed');
    entries[mine[0]] = { m: admin.record.l || '', c: ctx.nowSec() };
    await db.put(`allow/${mine[0]}`, entries[mine[0]]);
  }
  await db.put('cfg/allow', { on: true });
  await audit(ctx, admin, 'allow.on');
  await signOut(ctx, admin, (keys) => !keys.some((key) => entries[key]));
  return answer(ctx, admin);
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.id, 22, 22, /^[A-Za-z0-9_-]+$/)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const { list: entries, on } = await allowState(db);
  if (!entries[body.id]) throw missing();
  const mine = keysOf(admin.record);
  const rest = Object.keys(entries).filter((id) => id !== body.id);
  if (on && mine.includes(body.id) && rest.length && !rest.some((id) => mine.includes(id))) throw new HttpError(400, 'cannot_remove_self');
  await db.put('cfg/allow', { on: on && rest.length > 0 });
  await db.remove(`allow/${body.id}`);
  await audit(ctx, admin, 'allow.remove', entries[body.id].m || '');
  if (on && !mine.includes(body.id)) await signOut(ctx, admin, (keys) => keys.includes(body.id) && !keys.some((key) => rest.includes(key)));
  return answer(ctx, admin);
}

export const adminAllowRoutes = {
  '/admin/allow': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/allow/add': { methods: ['POST'], origin: true, run: adminOnly(add) },
  '/admin/allow/toggle': { methods: ['POST'], origin: true, run: adminOnly(toggle) },
  '/admin/allow/remove': { methods: ['POST'], origin: true, run: adminOnly(remove) },
};
