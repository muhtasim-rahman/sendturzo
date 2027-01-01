/*
 * Purpose: the kill switch, the live look at sends in progress, and notifications on or off for one device.
 * Added: v1.4.1
 * Notes: every route needs an admin session; turning the kill switch needs the PIN as well. A push subscription is kept under the
 *   admin's own record, so it goes away with "sign out everywhere" and when the admin is removed.
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin, requireFresh } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, tooMany } from './respond.js';
import { pausedSince } from './kill.js';
import { isDeviceId } from './device-trust.js';
import { audit } from './audit.js';
import { counts, logKey } from './send-log.js';
import { notify, validEndpoint, vapidKeys } from './push.js';
import { sha256B64u } from './crypto-util.js';

const MAX_PER_ADMIN = 10;

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function kill(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || (body.on !== undefined && typeof body.on !== 'boolean')) throw bad();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  if (body.on !== undefined) {
    requireFresh(ctx, admin);
    if (body.on) await db.put('sys/off', { t: ctx.nowSec() });
    else await db.remove('sys/off');
    await audit(ctx, admin, body.on ? 'kill.on' : 'kill.off');
  }
  return { ok: true, since: await pausedSince(db) };
}

async function live(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const db = ctx.db();
  const [since, run] = await Promise.all([pausedSince(db), db.get('run')]);
  const now = ctx.nowSec();
  const active = Object.entries(run || {}).filter(([, v]) => v && now - v.h < POLICY.runLiveSec).sort((a, b) => b[1].t - a[1].t).slice(0, 10);
  const [records, links] = await Promise.all([Promise.all(active.map(([sid, v]) => db.get(`snd/${v.c}/${sid}`))), active.length ? db.get('lnk') : null]);
  return {
    ok: true,
    since,
    running: active.map(([sid, v], i) => (records[i] ? { id: logKey(v.t, sid), code: v.c, label: links?.[v.c]?.t || '', name: records[i].n || '', t: v.t, ...counts(records[i]) } : null)).filter(Boolean),
  };
}

const idOf = async (endpoint) => (await sha256B64u(endpoint)).slice(0, 22);

async function pushState(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 1024);
  if (!body || (body.endpoint !== undefined && typeof body.endpoint !== 'string')) throw bad();
  const admin = await requireAdmin(ctx);
  const keys = await vapidKeys(ctx.env, ctx.db());
  const mine = body.endpoint ? Boolean(admin.record.push?.[await idOf(body.endpoint)]) : false;
  return { ok: true, key: keys.pub, on: mine, devices: Object.keys(admin.record.push || {}).length };
}

async function pushOn(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 2048);
  const sub = body?.sub;
  if (!sub || !validEndpoint(sub.endpoint)) throw new HttpError(400, 'bad_push');
  if (!isText(sub.keys?.p256dh, 80, 100, /^[A-Za-z0-9_-]+$/) || !isText(sub.keys?.auth, 16, 32, /^[A-Za-z0-9_-]+$/)) throw new HttpError(400, 'bad_push');
  const device = isDeviceId(sub.device) ? sub.device : '';
  const admin = await requireAdmin(ctx);
  const id = await idOf(sub.endpoint);
  const mine = Object.entries(admin.record.push || {}).sort((a, b) => a[1].c - b[1].c);
  const db = ctx.db();
  if (!admin.record.push?.[id] && mine.length >= MAX_PER_ADMIN) await db.remove(`adm/${admin.sub}/push/${mine[0][0]}`);
  await db.put(`adm/${admin.sub}/push/${id}`, { e: sub.endpoint, p: sub.keys.p256dh, a: sub.keys.auth, c: ctx.nowSec(), d: device });
  await audit(ctx, admin, 'push.on');
  return { ok: true, on: true };
}

async function pushOff(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 1024);
  if (!body || typeof body.endpoint !== 'string') throw bad();
  const admin = await requireAdmin(ctx);
  await ctx.db().remove(`adm/${admin.sub}/push/${await idOf(body.endpoint)}`);
  await audit(ctx, admin, 'push.off');
  return { ok: true, on: false };
}

async function pushTest(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 1024);
  if (!body || typeof body.endpoint !== 'string') throw bad();
  const admin = await requireAdmin(ctx);
  const delivered = await notify(ctx, { title: 'SendTurzo', body: 'Notifications work on this device.', url: '/admin/account', tag: 'test' }, { sub: admin.sub, id: await idOf(body.endpoint) });
  if (!delivered) throw new HttpError(502, 'push_failed');
  return { ok: true };
}

export const adminSystemRoutes = {
  '/admin/kill': { methods: ['POST'], origin: true, run: adminOnly(kill) },
  '/admin/live': { methods: ['POST'], origin: true, run: adminOnly(live) },
  '/admin/push': { methods: ['POST'], origin: true, run: adminOnly(pushState) },
  '/admin/push/on': { methods: ['POST'], origin: true, run: adminOnly(pushOn) },
  '/admin/push/off': { methods: ['POST'], origin: true, run: adminOnly(pushOff) },
  '/admin/push/test': { methods: ['POST'], origin: true, run: adminOnly(pushTest) },
};
