/*
 * Purpose: the admin side of send links: list, save (create, edit, custom or new code), change status, delete.
 * Added: v1.2.0 (open time as ttl and extend in v1.2.1; archive, opens-at, limits and the note in v1.3.0)
 * Notes: every route needs an admin session. Creating a link needs Drive to be connected with a main folder (`cfg/drive.d`), because
 *   a link that cannot receive files would only confuse a sender. A different folder for one link is verified with Drive first and
 *   its name is saved with it, so listing links never calls Drive. Regenerating a link gives it a new code and removes the old one
 *   (the old address stops working at once). At most 200 links exist. Passcodes are hashed with a per-link salt and never returned.
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { MAX_LINKS, MAX_TTL, STATUSES, adminView, codeProblem, freshLink, hashPasscode, newCode, newSalt, readLinkFields } from './links.js';
import { driveAccess, readFolder } from './drive-api.js';
import { driveState } from './routes-admin-drive.js';

const burst = (ctx) => {
  const hit = memoryHit('link', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};
const CODE = /^[a-z0-9_-]{6,24}$/;

async function list(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const now = ctx.nowSec();
  const all = (await ctx.db().get('lnk')) || {};
  const links = Object.entries(all)
    .filter(([code, link]) => CODE.test(code) && link && typeof link === 'object')
    .map(([code, link]) => adminView(code, link, now))
    .sort((a, b) => b.created - a.created);
  return { ok: true, links, max: MAX_LINKS };
}

async function freeCode(db) {
  for (let i = 0; i < 6; i++) {
    const code = newCode();
    if (!(await db.get(`lnk/${code}`))) return code;
  }
  throw new HttpError(503, 'try_again');
}

async function save(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 4096);
  if (!body) throw bad();
  const parsed = readLinkFields(body, ctx.nowSec());
  if (parsed.error) throw new HttpError(400, parsed.error);
  if (body.orig !== undefined && !(typeof body.orig === 'string' && CODE.test(body.orig))) throw bad();
  if (body.code !== undefined && typeof body.code !== 'string') throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  const now = ctx.nowSec();
  const fields = parsed.value;
  const orig = body.orig || null;
  const existing = orig ? await db.get(`lnk/${orig}`) : null;
  if (orig && (!existing || typeof existing !== 'object')) throw missing();

  if (!orig && 'extend' in fields) throw bad();
  const { account, cfg } = await driveState(db);
  if (!orig && (!account || !cfg.d)) throw new HttpError(409, 'drive_not_ready');
  if (!orig && Object.keys((await db.shallow('lnk')) || {}).length >= MAX_LINKS) throw new HttpError(409, 'too_many_links');

  let code = orig;
  if (orig && body.regenerate === true) code = await freeCode(db);
  else if (typeof body.code === 'string' && body.code !== '' && body.code !== orig) {
    const problem = codeProblem(body.code);
    if (problem) throw new HttpError(400, problem === 'reserved' ? 'reserved_code' : 'bad_code');
    if (await db.get(`lnk/${body.code}`)) throw new HttpError(409, 'code_taken');
    code = body.code;
  } else if (!orig) code = await freeCode(db);

  const link = existing ? { ...existing } : freshLink(fields, now);
  if (existing) {
    for (const key of ['t', 's', 'sf', 'ag', 'pn', 'pm', 'lk', 'rn', 'rm', 'lg', 'fs', 'fc', 'ts', 'ms', 'nt', 'nc', 'oa']) if (key in fields) link[key] = fields[key];
    if ('ttl' in fields) link.e = Math.max(now, link.oa || 0) + fields.ttl;
    if ('extend' in fields) {
      const end = Math.max(Number(link.e) || 0, now) + fields.extend;
      if (end - now > MAX_TTL) throw new HttpError(400, 'bad_ttl');
      link.e = end;
    }
    link.u = now;
    if (link.oa > 0 && link.oa >= link.e) throw new HttpError(400, 'bad_opens');
  }
  if ('passcode' in fields) {
    if (fields.passcode === null) {
      link.pw = '';
      link.ps = '';
    } else {
      link.ps = link.ps || newSalt();
      link.pw = await hashPasscode(ctx.env.PIN_PEPPER, link.ps, fields.passcode);
    }
  }
  if ('folder' in fields && fields.folder !== (link.f || '')) {
    if (fields.folder === '') {
      link.f = '';
      link.fn = '';
    } else {
      if (!account) throw new HttpError(409, 'drive_not_ready');
      const token = await driveAccess(ctx, account.id, account.record);
      const folder = await readFolder(ctx, account.id, token, fields.folder);
      if (!folder) throw new HttpError(400, 'folder_unavailable');
      link.f = folder.id;
      link.fn = folder.name;
    }
  }
  await db.put(`lnk/${code}`, link);
  if (orig && code !== orig) await db.remove(`lnk/${orig}`);
  return { ok: true, link: adminView(code, link, now), created: !orig };
}

async function setStatus(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.code, 6, 24, CODE) || !STATUSES.includes(body.status)) throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  const link = await db.get(`lnk/${body.code}`);
  if (!link) throw missing();
  const change = { s: body.status, u: ctx.nowSec() };
  await db.patch(`lnk/${body.code}`, change);
  // v1.3.1: the changed link comes back, so the panel redraws one row instead of reading the whole list again.
  return { ok: true, link: adminView(body.code, { ...link, ...change }, ctx.nowSec()) };
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.code, 6, 24, CODE)) throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  if (!(await db.get(`lnk/${body.code}`))) throw missing();
  await db.remove(`lnk/${body.code}`);
  return { ok: true };
}

export const adminLinkRoutes = {
  '/admin/links': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/links/save': { methods: ['POST'], origin: true, run: adminOnly(save) },
  '/admin/links/status': { methods: ['POST'], origin: true, run: adminOnly(setStatus) },
  '/admin/links/delete': { methods: ['POST'], origin: true, run: adminOnly(remove) },
};
