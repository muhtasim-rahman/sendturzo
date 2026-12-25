/*
 * Purpose: the Drive accounts and their folder lists as they are stored, and the few questions other routes ask about them.
 * Added: v1.3.2 (driveState came from routes-admin-drive.js)
 * Notes: `drv/<account>` = the sealed refresh token and masked address. `cfg/drive` = the default folder (`a` account, `f`/`fn` folder,
 *   `d` its default-send folder). `fol/<account>/<folder>` = {n name, l the owner's label, p path as far as readable, c added}. A link
 *   with its own folder remembers the account in `da`; links saved before v1.3.2 have none and belonged to the only account there was,
 *   which `adoptLinks` writes down before the default can move.
 */
import { ACCOUNT_PATTERN } from './links.js';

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

/** How many links keep their own folder in this account. */
export const linksOf = (links, accountId, defaultId) => links.filter(({ link }) => link.f && (link.da || defaultId) === accountId).length;

/** Write down the account of older links that have their own folder, before the default account changes. */
export async function adoptLinks(db, accountId) {
  if (!ACCOUNT_PATTERN.test(String(accountId || ''))) return;
  for (const { link, path } of await allLinks(db)) if (link.f && !link.da) await db.put(`${path}/da`, accountId);
}
