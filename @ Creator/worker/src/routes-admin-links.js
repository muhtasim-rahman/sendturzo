/*
 * Purpose: the admin side of send links: list, save (create, edit, custom or new code), change status, delete.
 * Added: v1.2.0 (open time as ttl and extend in v1.2.1; archive, opens-at, limits and the note in v1.3.0; the bin, the per-device limit,
 *   addresses of 1 to 128 characters and a Drive account per link in v1.3.2; looking a passcode up again in v1.3.3)
 * Notes: every route needs an admin session. Creating a link needs Drive to be connected and a folder: the link's own, or the default
 *   one when the owner chose a default (v1.4.0), because a link that cannot receive files would only confuse a sender. A different folder for one link is verified with Drive first and
 *   its name is saved with it, so listing links never calls Drive. A new address removes the old one (it stops working at once) and takes
 *   the link's records with it. Delete moves the link to the bin (bin.js). At most 200 links exist. Passcodes are checked against a hash. v1.3.3: a copy sealed with
 *   TOKEN_KEY is kept too, and only the separate passcode route (admin session) opens it, when the admin asks to see it.
 */
import { readJson, isText } from './body.js';
import { POLICY } from './admin-policy.js';
import { adminOnly, requireAdmin, requireFresh, requireStep } from './admin-auth.js';
import { audit } from './audit.js';
import { moveIndex } from './send-log.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, missing, tooMany } from './respond.js';
import { CODE_PATTERN, MAX_LINKS, MAX_TTL, STATUSES, adminView, codeProblem, freshLink, hashPasscode, newCode, newSalt, readLinkFields } from './links.js';
import { tidy, toBin } from './bin.js';
import { driveAccess, readFolder } from './drive-api.js';
import { driveState, folderChecker, isActive, setLinkFolder } from './drive-accounts.js';
import { openToken, sealToken } from './token-crypto.js';
import { mediaView, resolveMedia } from './media.js';

const burst = (ctx) => {
  const hit = memoryHit('link', ctx.ip, POLICY.burst.link, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

async function list(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const now = ctx.nowSec();
  const all = (await ctx.db().get('lnk')) || {};
  const links = Object.entries(all)
    .filter(([code, link]) => CODE_PATTERN.test(code) && link && typeof link === 'object')
    .map(([code, link]) => adminView(code, link, now))
    .sort((a, b) => b.created - a.created);
  const binned = Object.keys((await ctx.db().shallow('bin')) || {}).length;
  return { ok: true, links, max: MAX_LINKS, binned };
}

async function freeCode(db) {
  for (let i = 0; i < 6; i++) {
    const code = newCode();
    if (!(await db.get(`lnk/${code}`))) return code;
  }
  throw new HttpError(503, 'try_again');
}

/** A renamed link keeps its history. A send that is running keeps its old address and ends with "not found". */
async function moveNode(db, from, to) {
  const value = await db.get(from);
  if (value === null || value === undefined) return;
  await db.patch(to, value); // merged: a binned link may have left lines under the new address
  await db.remove(from);
}

async function save(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 4096);
  if (!body) throw bad();
  const parsed = readLinkFields(body, ctx.nowSec());
  if (parsed.error) throw new HttpError(400, parsed.error);
  if (body.orig !== undefined && !(typeof body.orig === 'string' && CODE_PATTERN.test(body.orig))) throw bad();
  if (body.code !== undefined && typeof body.code !== 'string') throw bad();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const now = ctx.nowSec();
  const fields = parsed.value;
  const orig = body.orig || null;
  const existing = orig ? await db.get(`lnk/${orig}`) : null;
  if (orig && (!existing || typeof existing !== 'object')) throw missing();

  // v1.4.1: changing a link's address, passcode or folder asks for the PIN.
  if (orig && (body.regenerate === true || (body.code && body.code !== orig) || 'passcode' in fields || ('folder' in fields && (fields.folder !== (existing.f || '') || (fields.account || '') !== (existing.da || ''))))) requireFresh(ctx, admin);
  if (!orig && 'extend' in fields) throw bad();
  const { account, cfg } = await driveState(db);
  if (!orig && !account) throw new HttpError(409, 'drive_not_ready');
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
  const wasEnded = Boolean(existing) && !isActive(existing, now);
  let folderChecked = false;
  if (existing) {
    for (const key of ['t', 's', 'sf', 'ag', 'pn', 'pm', 'lk', 'rn', 'rm', 'lg', 'fs', 'fc', 'ts', 'ms', 'md', 'mh', 'nt', 'nc', 'oa']) if (key in fields) link[key] = fields[key];
    if ('ttl' in fields) link.e = Math.max(now, link.oa || 0) + fields.ttl;
    if ('extend' in fields) {
      const end = Math.max(Number(link.e) || 0, now) + fields.extend;
      if (end - now > MAX_TTL) throw new HttpError(400, 'bad_ttl');
      link.e = end;
    }
    link.u = now;
    if (link.oa > 0 && link.oa >= link.e) throw new HttpError(400, 'bad_opens');
  }
  // v1.4.0: the kind of a media link is worked out here, once per new address.
  if ('media' in fields && fields.media !== (link.mm?.u || '')) {
    if (fields.media) link.mm = (await resolveMedia(ctx, fields.media)).record;
    else delete link.mm;
  }
  if ('passcode' in fields) {
    if (fields.passcode === null) {
      link.pw = '';
      link.ps = '';
      link.pe = '';
    } else {
      link.ps = link.ps || newSalt();
      link.pw = await hashPasscode(ctx.env.PIN_PEPPER, link.ps, fields.passcode);
      // The salt stays with the link through a change of address, so the sealed copy still opens after it.
      link.pe = String(ctx.env.TOKEN_KEY || '').length >= 32 ? await sealToken(ctx.env.TOKEN_KEY, fields.passcode, `pw:${link.ps}`) : '';
    }
  }
  if ('folder' in fields && (fields.folder !== (link.f || '') || (fields.account || '') !== (link.da || ''))) {
    await setLinkFolder(ctx, link, fields.folder, fields.account || '');
    folderChecked = true;
  }
  // v1.4.0: with no default folder a new link must name one.
  if (!orig && !link.f && !cfg.f) throw new HttpError(409, 'folder_required');
  // v1.3.4: bringing an ended link back needs a folder that still exists.
  if (wasEnded && !folderChecked && isActive(link, now) && (await (await folderChecker(ctx))(link))) throw new HttpError(409, 'folder_gone');
  await db.put(`lnk/${code}`, link);
  if (orig && code !== orig) {
    await db.remove(`lnk/${orig}`);
    for (const node of ['an', 'dvc', 'dvh', 'snd']) await moveNode(db, `${node}/${orig}`, `${node}/${code}`);
    await moveIndex(db, orig, code);
  }
  await audit(ctx, admin, orig ? 'link.edit' : 'link.create', orig && code !== orig ? `${orig} > ${code}` : code);
  return { ok: true, link: adminView(code, link, now), created: !orig };
}

async function setStatus(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN) || !STATUSES.includes(body.status)) throw bad();
  const admin = await requireAdmin(ctx);
  const db = ctx.db();
  const link = await db.get(`lnk/${body.code}`);
  if (!link) throw missing();
  const change = { s: body.status, u: ctx.nowSec() };
  // v1.3.4: restoring from the archive: a new folder can be named here, and a folder that is gone stops the restore.
  if (link.s === 'r' && body.status !== 'r') {
    if (body.folder !== undefined) {
      const parsed = readLinkFields({ folder: body.folder, account: body.account || '' }, ctx.nowSec());
      if (parsed.error) throw bad();
      const next = { ...link };
      await setLinkFolder(ctx, next, parsed.value.folder, parsed.value.account);
      Object.assign(change, { f: next.f, fn: next.fn, da: next.da });
    } else if (await (await folderChecker(ctx))(link)) throw new HttpError(409, 'folder_gone');
  }
  await db.patch(`lnk/${body.code}`, change);
  await audit(ctx, admin, { a: 'link.resume', p: 'link.pause', x: 'link.stop', r: 'link.archive' }[body.status], body.code);
  // v1.3.1: the changed link comes back, so the panel redraws one row instead of reading the whole list again.
  return { ok: true, link: adminView(body.code, { ...link, ...change }, ctx.nowSec()) };
}

async function remove(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const link = await db.get(`lnk/${body.code}`);
  if (!link) throw missing();
  await toBin(db, body.code, link, ctx.nowSec());
  await tidy(db, ctx.nowSec());
  await audit(ctx, admin, 'link.delete', body.code);
  return { ok: true };
}

/** v1.4.0: what a media address is, so the editor can say it before saving. */
async function checkMedia(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 1024);
  if (!body || typeof body.url !== 'string') throw bad();
  await requireAdmin(ctx);
  const found = await resolveMedia(ctx, body.url);
  if (!found) throw new HttpError(400, 'bad_media');
  return { ok: true, media: mediaView(found.record), shared: found.shared };
}

/** v1.3.3: the passcode of one link, for the admin who asks. Links saved before v1.3.3 kept only a hash, so they answer `null`. */
async function passcode(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.code, 1, 128, CODE_PATTERN)) throw bad();
  const admin = await requireStep(ctx);
  const link = await ctx.db().get(`lnk/${body.code}`);
  if (!link) throw missing();
  await audit(ctx, admin, 'link.passcode_seen', body.code);
  const plain = link.pe && link.pw ? await openToken(ctx.env.TOKEN_KEY || '', link.pe, `pw:${link.ps}`) : null;
  return { ok: true, passcode: plain };
}

export const adminLinkRoutes = {
  '/admin/links/passcode': { methods: ['POST'], origin: true, run: adminOnly(passcode) },
  '/admin/links': { methods: ['POST'], origin: true, run: adminOnly(list) },
  '/admin/links/save': { methods: ['POST'], origin: true, run: adminOnly(save) },
  '/admin/links/media': { methods: ['POST'], origin: true, run: adminOnly(checkMedia) },
  '/admin/links/status': { methods: ['POST'], origin: true, run: adminOnly(setStatus) },
  '/admin/links/delete': { methods: ['POST'], origin: true, run: adminOnly(remove) },
};
