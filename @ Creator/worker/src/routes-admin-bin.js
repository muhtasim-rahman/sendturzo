/*
 * Purpose: the Bin screen of the panel: list deleted links, put one (or all) back, remove one (or all) for good.
 * Added: v1.3.2
 * Notes: every route needs an admin session. A link that is put back keeps its address when that is still free; otherwise it gets a new
 *   random one and the answer says so. There is no multi-select on purpose (the owner's choice): one id, or `all: true`.
 *   v1.4.1: deleting for good asks for the PIN; "restore all" works through 20 at a time (`more`, `skip`).
 */
import { readJson } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin, requireFresh } from './admin-auth.js';
import { audit } from './audit.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { BIN_ID, BIN_SEC, purge, tidy } from './bin.js';
import { MAX_LINKS, codeProblem, newCode, readLinkFields } from './links.js';
import { folderChecker, setLinkFolder } from './drive-accounts.js';

/** v1.4.1: how many links one request puts back; the panel asks again until none is left, and shows how far it is. */
export const BIN_CHUNK = 20;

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
async function chosen(ctx, forGood = false) {
  const body = await readJson(ctx.request, 8192);
  if (!body || (body.all !== true && !(typeof body.id === 'string' && BIN_ID.test(body.id)))) throw bad();
  const admin = await requireAdmin(ctx);
  if (forGood) requireFresh(ctx, admin);
  const entries = await tidy(ctx.db(), ctx.nowSec());
  const picked = body.all === true ? entries : entries.filter(([id]) => id === body.id);
  if (!picked.length && body.all !== true) throw missing();
  return { entries, picked, body, admin };
}

async function restore(ctx) {
  burst(ctx);
  const { picked, body, admin } = await chosen(ctx);
  const skip = body.skip === undefined ? [] : body.skip;
  if (!Array.isArray(skip) || skip.length > 200 || !skip.every((id) => typeof id === 'string' && BIN_ID.test(id))) throw bad();
  const db = ctx.db();
  // v1.3.4: one entry may come back into a new folder; without one, a folder that is gone keeps the link in the Bin.
  const move = body.all !== true && body.folder !== undefined ? readLinkFields({ folder: body.folder, account: body.account || '' }, ctx.nowSec()) : null;
  if (move?.error) throw bad();
  const todo = picked.filter(([id]) => !skip.includes(id));
  const batch = todo.slice(0, BIN_CHUNK);
  const gone = batch.length && !move ? await folderChecker(ctx) : null;
  const taken = new Set(Object.keys((await db.shallow('lnk')) || {}));
  const blocked = [];
  const renamed = [];
  const links = {};
  const used = {};
  let full = false;
  for (const [id, value] of batch) {
    if (taken.size >= MAX_LINKS) {
      full = true;
      break;
    }
    const record = { ...value.l, u: ctx.nowSec() };
    if (move) await setLinkFolder(ctx, record, move.value.folder, move.value.account);
    else if (await gone(record)) {
      if (body.all !== true) throw new HttpError(409, 'folder_gone');
      blocked.push({ id, code: value.c, label: value.l.t || '' });
      continue;
    }
    let code = value.c;
    if (codeProblem(code) || taken.has(code)) {
      code = newCode();
      if (taken.has(code)) throw new HttpError(503, 'try_again');
      renamed.push({ from: value.c, to: code });
    }
    links[code] = record;
    used[id] = null;
    taken.add(code);
  }
  const restored = Object.keys(used).length;
  if (restored) {
    // v1.4.1: one write each, however many links (the Worker may make 50 calls per request).
    await db.patch('lnk', links);
    await db.patch('bin', used);
    await audit(ctx, admin, 'link.restore', restored === 1 ? Object.keys(links)[0] : `${restored} links`);
  }
  if (full && !restored && !blocked.length) throw new HttpError(409, 'too_many_links');
  return { ok: true, restored, left: todo.length - restored - blocked.length, more: !full && todo.length > batch.length, renamed, blocked };
}

async function erase(ctx) {
  burst(ctx);
  const { entries, picked, admin } = await chosen(ctx, true);
  const removed = await purge(ctx.db(), entries, picked.map(([id]) => id));
  if (removed) await audit(ctx, admin, 'link.erase', removed === 1 ? picked[0][1].c : `${removed} links`);
  return { ok: true, removed };
}

export const adminBinRoutes = {
  '/admin/bin': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/bin/restore': { methods: ['POST'], origin: true, run: adminOnly(restore) },
  '/admin/bin/delete': { methods: ['POST'], origin: true, run: adminOnly(erase) },
};
