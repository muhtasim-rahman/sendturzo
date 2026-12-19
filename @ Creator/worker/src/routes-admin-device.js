/*
 * Purpose: the admin's own remembered devices: POST /admin/devices (list) and POST /admin/devices/remove (forget one).
 * Added: v1.2.0
 * Notes: both need a valid admin session. An admin can only see and remove their own devices. Removing a device kills its token at
 *   once (device-trust.js reads the child on every resume). Signing out everywhere (routes-admin-auth.js) clears all of them.
 */
import { readJson } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin } from './admin-auth.js';
import { isDeviceId, listDevices } from './device-trust.js';
import { memoryHit } from './limits.js';
import { bad, missing, tooMany } from './respond.js';

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function list(ctx) {
  burst(ctx);
  const admin = await requireAdmin(ctx);
  return { ok: true, devices: await listDevices(ctx.db(), admin.sub, ctx.nowSec()) };
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isDeviceId(body.id)) throw bad();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  if (!(await db.get(`adm/${admin.sub}/d/${body.id}`))) throw missing();
  await db.remove(`adm/${admin.sub}/d/${body.id}`);
  return { ok: true };
}

export const adminDeviceRoutes = {
  '/admin/devices': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/devices/remove': { methods: ['POST'], origin: true, run: adminOnly(remove) },
};
