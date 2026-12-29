/*
 * Purpose: the Drive accounts and their folder lists as they are stored, and the few questions other routes ask about them.
 * Added: v1.3.2 (driveState came from routes-admin-drive.js)
 * Notes: `drv/<account>` = the sealed refresh token and masked address. `cfg/drive` = the default folder (`a` account, `f`/`fn` folder,
 *   `d` its default-send folder). `fol/<account>/<folder>` = {n name, l the owner's label, p path as far as readable, c added}. A link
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

/** v1.3.4: a link counts as active until it is archived, binned or its time has ended. Only these hold on to a folder. */
export const isActive = (link, now) => link.s !== 'r' && link.e > now;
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
    if (!link.f) return false; // it follows the default folder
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
  for (const { link, path } of await allLinks(db)) if (link.f && !link.da) await db.put(`${path}/da`, accountId);
}
