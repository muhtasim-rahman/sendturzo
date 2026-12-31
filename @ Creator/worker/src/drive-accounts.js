/*
 * Purpose: the Drive accounts and their folder lists as they are stored, and the few questions other routes ask about them.
 * Added: v1.3.2 (driveState came from routes-admin-drive.js)
 * Notes: `drv/<account>` = the sealed refresh token and masked address. `cfg/drive` = the preferred account `a` and, when the owner
 *   chose one, the default folder `f`/`fn` (v1.4.0: optional, 0 or 1; the old `d` default-send folder is no longer made or used, and
 *   a link on the default folder sends straight into it). `fol/<account>/<folder>` = {n name, l the owner's label, p path as far as readable, c added}. A link
 *   with its own folder remembers the account in `da`; links saved before v1.3.2 have none and belonged to the only account there was,
 *   which `adoptLinks` writes down before the default can move.
 */
import { ACCOUNT_PATTERN } from './links.js';
import { driveAccess, readFolder } from './drive-api.js';
import { HttpError } from './respond.js';

/** An account (`{id, record}`) and the default-folder choices, or nulls. `want` names an account; without it the default one. */
export async function driveState(db, want = '') {
  const cfg = (await db.get('cfg/drive')) || {};
  let id = ACCOUNT_PATTERN.test(want) ? want : typeof cfg.a === 'string' && ACCOUNT_PATTERN.test(cfg.a) ? cfg.a : null;
  if (!id) id = Object.keys((await db.shallow('drv')) || {}).find((key) => ACCOUNT_PATTERN.test(key)) || null;
  const record = id ? await db.get(`drv/${id}`) : null;
  return { account: record && typeof record === 'object' ? { id, record } : null, cfg };
}

export const accountIds = async (db) => Object.keys((await db.shallow('drv')) || {}).filter((key) => ACCOUNT_PATTERN.test(key));

/** Every link record that can still send: the live ones and the binned ones. */
export async function allLinks(db) {
  const [live, bin] = await Promise.all([db.get('lnk'), db.get('bin')]);
  return [...Object.entries(live || {}).map(([code, link]) => ({ code, link, path: `lnk/${code}` })), ...Object.entries(bin || {}).map(([id, v]) => ({ code: v && v.c, link: v && v.l, path: `bin/${id}/l` }))].filter((x) => x.link && typeof x.link === 'object');
}

/**
 * The same values on many links, as one update of `lnk` and one of `bin`: a Worker request may make only a limited number of calls
 * (v1.4.0; one call per link would pass that limit with a few dozen links).
 */
async function writeLinks(db, links, values) {
  const nodes = {};
  for (const { path } of links) {
    const [node, ...rest] = path.split('/');
    for (const [key, value] of Object.entries(values)) (nodes[node] ||= {})[`${rest.join('/')}/${key}`] = value;
  }
  for (const [node, update] of Object.entries(nodes)) await db.patch(node, update);
}

/** v1.3.4: a link counts as active until it is archived, binned or its time has ended. Only these hold on to a folder. */
export const isActive = (link, now) => link.s !== 'r' && link.e > now;
/** v1.4.0: how many active links follow the default folder (they have none of their own). */
export const followers = (links, now) => links.filter(({ link, path }) => path.startsWith('lnk/') && isActive(link, now) && !link.f).length;

/**
 * v1.4.0: before the default folder is taken away, every link that follows it (live, archived or binned) is given that folder as its
 * own, so nothing changes for it. @returns {Promise<number>} how many were written
 */
export async function pinFollowers(db, cfg) {
  if (!cfg.f || !ACCOUNT_PATTERN.test(String(cfg.a || ''))) return 0;
  const following = (await allLinks(db)).filter(({ link }) => !link.f);
  await writeLinks(db, following, { f: cfg.f, fn: cfg.fn || '', da: cfg.a });
  return following.length;
}
const holds = (now, accountId, defaultId) => ({ link, path }) => path.startsWith('lnk/') && isActive(link, now) && Boolean(link.f) && (link.da || defaultId) === accountId;

/** How many active links keep their own folder in this account, or in one folder of it. */
export const linksOf = (links, accountId, defaultId, now) => links.filter(holds(now, accountId, defaultId)).length;
export const linksIn = (links, accountId, folderId, defaultId, now) => links.filter(holds(now, accountId, defaultId)).filter(({ link }) => link.f === folderId).length;

/**
 * v1.3.4: tells whether a link's own folder can still be used: not when its account is disconnected, the folder was taken off the
 * list (`folx/`), or Drive no longer has it. Each folder is looked at once, so restoring many links stays cheap.
 * @returns {Promise<(link: object) => Promise<boolean>>} resolves true when the folder is gone
 */
export async function folderChecker(ctx) {
  const db = ctx.db();
  const [cfg, records, removed] = await Promise.all([db.get('cfg/drive'), db.get('drv'), db.get('folx')]);
  const seen = new Map();
  return async (link) => {
    if (!link.f) return !cfg?.f; // it follows the default folder, which may not exist (v1.4.0)
    const id = link.da || cfg?.a || '';
    const record = ACCOUNT_PATTERN.test(id) ? records?.[id] : null;
    if (!record || removed?.[id]?.[link.f]) return true;
    const key = `${id}/${link.f}`;
    if (!seen.has(key)) seen.set(key, !(await readFolder(ctx, id, await driveAccess(ctx, id, record), link.f)));
    return seen.get(key);
  };
}

/** Give a link its own folder (checked in Drive) or, with `''`, put it back on the default folder. Changes `link` only. */
export async function setLinkFolder(ctx, link, folderId, accountWanted = '') {
  if (folderId === '') {
    if (!((await ctx.db().get('cfg/drive')) || {}).f) throw new HttpError(409, 'folder_required');
    link.f = '';
    link.fn = '';
    link.da = '';
    return;
  }
  // The folder belongs to one account: the one the panel names, else the default one.
  const db = ctx.db();
  const owner = (await driveState(db, accountWanted)).account;
  if (!owner || (accountWanted && owner.id !== accountWanted)) throw new HttpError(409, 'drive_not_ready');
  const folder = await readFolder(ctx, owner.id, await driveAccess(ctx, owner.id, owner.record), folderId);
  if (!folder) throw new HttpError(400, 'folder_unavailable');
  link.f = folder.id;
  link.fn = folder.name;
  link.da = owner.id;
  await db.remove(`folx/${owner.id}/${folder.id}`); // chosen again: no longer counts as removed
}

/** Write down the account of older links that have their own folder, before the default account changes. */
export async function adoptLinks(db, accountId) {
  if (!ACCOUNT_PATTERN.test(String(accountId || ''))) return;
  await writeLinks(db, (await allLinks(db)).filter(({ link }) => link.f && !link.da), { da: accountId });
}
