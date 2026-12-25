/*
 * Purpose: the Bin screen of the panel: list deleted links, put one (or all) back, remove one (or all) for good.
 * Added: v1.3.2
 * Notes: every route needs an admin session. A link that is put back keeps its address when that is still free; otherwise it gets a new
 *   random one and the answer says so. There is no multi-select on purpose (the owner's choice): one id, or `all: true`.
 */
import { readJson } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { BIN_ID, BIN_SEC, purge, tidy } from './bin.js';
import { MAX_LINKS, codeProblem, newCode } from './links.js';

const burst = (ctx) => {
  const hit = memoryHit('admin', ctx.ip, POLICY.burst.admin, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function list(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const entries = await tidy(ctx.db(), ctx.nowSec());
  return {
    ok: true,
    keepDays: BIN_SEC / 86400,
    items: entries.map(([id, v]) => ({ id, code: v.c, label: v.l.t || '', deleted: v.x, until: v.x + BIN_SEC, expires: v.l.e || 0, sends: v.l.sc || 0 })),
  };
}

/** The ids a request names: one, or every entry. */
async function chosen(ctx) {
  const body = await readJson(ctx.request, 256);
  if (!body || (body.all !== true && !(typeof body.id === 'string' && BIN_ID.test(body.id)))) throw bad();
  await requireAdmin(ctx);
  const entries = await tidy(ctx.db(), ctx.nowSec());
  const picked = body.all === true ? entries : entries.filter(([id]) => id === body.id);
  if (!picked.length && body.all !== true) throw missing();
  return { entries, picked };
}

async function restore(ctx) {
  burst(ctx);
  const { picked } = await chosen(ctx);
  const db = ctx.db();
  let count = Object.keys((await db.shallow('lnk')) || {}).length;
  const renamed = [];
  let restored = 0;
  for (const [id, value] of picked) {
    if (count >= MAX_LINKS) break;
    let code = value.c;
    if (codeProblem(code) || (await db.get(`lnk/${code}`))) {
      code = newCode();
      if (await db.get(`lnk/${code}`)) throw new HttpError(503, 'try_again');
      renamed.push({ from: value.c, to: code });
    }
    await db.put(`lnk/${code}`, { ...value.l, u: ctx.nowSec() });
    await db.remove(`bin/${id}`);
    count++;
    restored++;
  }
  if (picked.length && !restored) throw new HttpError(409, 'too_many_links');
  return { ok: true, restored, left: picked.length - restored, renamed };
}

async function erase(ctx) {
  burst(ctx);
  const { entries, picked } = await chosen(ctx);
  return { ok: true, removed: await purge(ctx.db(), entries, picked.map(([id]) => id)) };
}

export const adminBinRoutes = {
  '/admin/bin': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/bin/restore': { methods: ['POST'], origin: true, run: adminOnly(restore) },
  '/admin/bin/delete': { methods: ['POST'], origin: true, run: adminOnly(erase) },
};
