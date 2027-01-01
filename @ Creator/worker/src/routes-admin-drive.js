/*
 * Purpose: connecting the owner's Google Drive: status with the storage quota, the consent address, the OAuth callback, a short access
 *   token for the Google Picker, saving the main folder, creating one when none can be picked, and disconnecting.
 * Added: v1.2.0 (a folder with a name and a place of the owner's choice in v1.2.1; the folder list for the panel's fallback chooser in
 *   v1.3.0; several accounts and a folder list per account in v1.3.2; admin accounts only, names and photos in v1.3.3)
 * Notes: all routes except the callback need a valid admin session. The refresh token is sealed with TOKEN_KEY (token-crypto.js) and kept in
 *   `drv/<account>`; the default folder lives in `cfg/drive`, the folder lists in `fol/` (drive-accounts.js). Connecting another account adds
 *   it and leaves the default alone. An account cannot be removed while an active link keeps its folder there, nor while it is the
 *   default and another account exists. v1.3.4: any Google account can be connected (only a signed-in admin can start that), and a
 *   removed account's folder list comes back when it is connected again. Nothing here ever deletes or trashes anything in Drive.
 *   The callback is a plain browser visit from Google, so it has no session: it trusts only the signed `state` made by
 *   /admin/drive/connect (10 minutes, one admin) and then sends the browser back to /admin with `#drive=ok|denied|fail` (never a detail).
 *   Without GOOGLE_CLIENT_SECRET and TOKEN_KEY the status says which names are missing and every other route says drive_not_configured.
 *   The access token handed to the Picker is short-lived and limited to files this app created or was given.
 */
import { readJson, isText } from './body.js';
import { b64uDecode, randomB64u, sha256B64u } from './crypto-util.js';
import { signToken, verifyToken } from './tokens.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN, adminOnly, cleanName, cleanPhoto, maskEmail, requireAdmin, requireFresh, requireStep } from './admin-auth.js';
import { audit } from './audit.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, tooMany } from './respond.js';
import { log } from './log.js';
import { openToken, sealToken } from './token-crypto.js';
import { consentUrl, exchangeCode, missingDriveConfig, redirectUri, revokeToken } from './drive-oauth.js';
import { FOLDER_ID, createFolder, driveAccess, findChildFolder, folderNameOk, folderPath, forgetAccess, listFolders, readFolder, driveAbout } from './drive-api.js';
import { accountIds, adoptLinks, allLinks, driveState, followers, linksIn, linksOf, pinFollowers } from './drive-accounts.js';
import { ACCOUNT_PATTERN } from './links.js';

const MAX_FOLDERS = 30;
const burst = (ctx) => {
  const hit = memoryHit('drive', ctx.ip, POLICY.burst.drive, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

function needDrive(ctx) {
  if (missingDriveConfig(ctx.env).length) throw new HttpError(409, 'drive_not_configured');
}

/** One account as the panel shows it: state, storage and its folders. A failing account never hides the others. */
async function accountView(ctx, id, record, cfg, folders, links) {
  const now = ctx.nowSec();
  const out = { id, email: typeof record.em === 'string' ? record.em : '', name: typeof record.nm === 'string' ? record.nm : '', photo: cleanPhoto(record.ph), isDefault: id === cfg.a, inUse: linksOf(links, id, cfg.a, now), folders: [] };
  out.folders = Object.entries(folders || {})
    .filter(([fid, f]) => FOLDER_ID.test(fid) && f && typeof f === 'object')
    .map(([fid, f]) => ({ id: fid, name: f.n || '', label: f.l || '', path: f.p || '', added: f.c || 0, isDefault: id === cfg.a && fid === cfg.f, inUse: linksIn(links, id, fid, cfg.a, now) + (id === cfg.a && fid === cfg.f ? followers(links, now) : 0) }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.added - b.added);
  try {
    const token = await driveAccess(ctx, id, record);
    const about = await driveAbout(ctx, id, token);
    out.quota = about.quota;
    // The name and photo are saved only when they changed, so an ordinary view writes nothing.
    const name = cleanName(about.name);
    const photo = cleanPhoto(about.photo);
    if ((name && name !== record.nm) || (photo && photo !== record.ph)) {
      await ctx.db().patch(`drv/${id}`, { nm: name || record.nm || null, ph: photo || record.ph || null });
      out.name = name || out.name;
      out.photo = photo || out.photo;
    }
  } catch (error) {
    if (error instanceof HttpError && error.code === 'drive_reconnect') out.reconnect = true;
    else if (error instanceof HttpError) out.unavailable = true;
    else throw error;
  }
  return out;
}

async function status(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const gaps = missingDriveConfig(ctx.env);
  if (gaps.length) return { ok: true, configured: false, missing: gaps };
  const db = ctx.db();
  const { account, cfg } = await driveState(db);
  const out = { ok: true, configured: true, connected: Boolean(account), picker: typeof ctx.env.PICKER_API_KEY === 'string' && ctx.env.PICKER_API_KEY !== '', defaultFolder: typeof ctx.env.DEFAULT_FOLDER_ID === 'string' && FOLDER_ID.test(ctx.env.DEFAULT_FOLDER_ID), accounts: [] };
  if (!account) return out;
  const shown = { ...cfg, a: account.id };
  const [records, folders, links] = await Promise.all([db.get('drv'), db.get('fol'), allLinks(db)]);
  const lists = folders || {};
  // The folder chosen before v1.3.2 joins the list on its first showing.
  if (cfg.f && !(lists[shown.a] && lists[shown.a][cfg.f])) {
    const entry = { n: cfg.fn || '', l: '', p: '', c: ctx.nowSec() };
    await db.put(`fol/${shown.a}/${cfg.f}`, entry);
    lists[shown.a] = { ...lists[shown.a], [cfg.f]: entry };
  }
  for (const [id, record] of Object.entries(records || {})) {
    if (ACCOUNT_PATTERN.test(id) && record && typeof record === 'object') out.accounts.push(await accountView(ctx, id, record, shown, lists[id], links));
  }
  out.accounts.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const main = out.accounts.find((a) => a.isDefault) || {};
  out.email = main.email || '';
  out.folder = cfg.f ? { id: cfg.f, name: cfg.fn || '' } : null;
  if (main.quota) out.quota = main.quota;
  if (main.reconnect) out.reconnect = true;
  if (main.unavailable) out.unavailable = true;
  return out;
}

async function connect(ctx) {
  burst(ctx);
  needDrive(ctx);
  const admin = await requireStep(ctx);
  const now = ctx.nowSec();
  const state = await signToken(ctx.env.SESSION_KEY, { k: 'drv', sub: admin.sub, n: randomB64u(8), iat: now, exp: now + 600 });
  return { ok: true, url: consentUrl(ctx.env, redirectUri(ctx.url), state) };
}

const back = (ctx, outcome) => new Response(null, { status: 302, headers: { Location: `${String(ctx.env.PUBLIC_SITE).replace(/\/+$/, '')}/admin#drive=${outcome}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

/** The browser comes back from Google. No session here: the signed `state` is the only thing trusted. */
async function callback(ctx) {
  burst(ctx);
  const now = ctx.nowSec();
  if (missingDriveConfig(ctx.env).length) return back(ctx, 'fail');
  const state = await verifyToken(ctx.env.SESSION_KEY, ctx.url.searchParams.get('state') || '', 'drv', now);
  if (!state || !SUB_PATTERN.test(String(state.sub))) return back(ctx, 'fail');
  const db = ctx.db();
  const admin = await db.get(`adm/${state.sub}`);
  if (!admin || typeof admin !== 'object' || (Number.isInteger(admin.r) && state.iat <= admin.r)) return back(ctx, 'fail');
  const code = ctx.url.searchParams.get('code') || '';
  if (ctx.url.searchParams.get('error') || !isText(code, 1, 2048)) return back(ctx, 'denied');
  let tokens;
  try {
    tokens = await exchangeCode(ctx, code, redirectUri(ctx.url));
  } catch {
    return back(ctx, 'fail');
  }
  if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) return back(ctx, 'fail');
  const claims = readIdToken(tokens.id_token);
  const id = (await sha256B64u(`drv:${claims.sub || tokens.refresh_token.slice(0, 12)}`)).slice(0, 12);
  const known = await db.get(`drv/${id}`);
  const previous = (await db.get('cfg/drive')) || {};
  const keepDefault = previous.a && previous.a !== id && (await db.get(`drv/${previous.a}`));
  await db.put(`drv/${id}`, { rt: await sealToken(ctx.env.TOKEN_KEY, tokens.refresh_token, `drv:${id}`), em: maskEmail(claims.email), ...(known?.nm ? { nm: known.nm } : {}), ...(known?.ph ? { ph: known.ph } : {}), c: now });
  if (keepDefault) await adoptLinks(db, previous.a); // a second account: the default stays, older links are tied to it
  else {
    const patch = { a: id };
    if (previous.a && previous.a !== id) Object.assign(patch, { f: null, fn: null, d: null }); // the default folder belonged to an account that is gone
    // v1.3.4: a disconnected default account comes back with the default folder it had.
    const memory = previous.a === id && previous.f ? null : await db.get(`drvmem/${id}`);
    if (memory?.f) Object.assign(patch, { f: memory.f, fn: memory.fn || '' });
    await db.patch('cfg/drive', patch);
    await db.remove(`drvmem/${id}`);
  }
  forgetAccess(id);
  log('info', 'drive_connected', { reason: 'ok' });
  await audit(ctx, { record: admin }, 'drive.connect');
  return back(ctx, 'ok');
}

/** Read the display fields of the ID token Google just returned over TLS. Used only to show which account is connected. */
function readIdToken(token) {
  try {
    const bytes = b64uDecode(String(token).split('.')[1]);
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    return { sub: /^\d{5,30}$/.test(String(claims.sub)) ? String(claims.sub) : '', email: typeof claims.email === 'string' ? claims.email : '' };
  } catch {
    return { sub: '', email: '' };
  }
}

/** The account a request names (or the default one), with a working access token. */
async function accountToken(ctx, want) {
  const { account, cfg } = await driveState(ctx.db(), want);
  if (!account) throw new HttpError(409, 'drive_not_connected');
  return { account, cfg, token: await driveAccess(ctx, account.id, account.record) };
}

/** The `account` field of a body: '' when it is not there. */
function accountOf(body) {
  const want = body.account === undefined || body.account === null ? '' : body.account;
  if (want !== '' && !(typeof want === 'string' && ACCOUNT_PATTERN.test(want))) throw bad();
  return want;
}

async function disconnect(ctx) {
  burst(ctx);
  const body = (await readJson(ctx.request, 256)) || {};
  const want = accountOf(body);
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const { account, cfg } = await driveState(db, want);
  if (!account) {
    await db.remove('cfg/drive');
    return { ok: true };
  }
  const defaultId = cfg.a || account.id;
  const count = linksOf(await allLinks(db), account.id, defaultId, ctx.nowSec());
  if (count) throw new HttpError(409, 'account_in_use', { count });
  // v1.4.0: only an account that holds the default folder has to hand it over first.
  if (cfg.f && account.id === defaultId && (await accountIds(db)).length > 1) throw new HttpError(409, 'account_is_default');
  const refresh = await openToken(ctx.env.TOKEN_KEY || '', account.record.rt, `drv:${account.id}`);
  if (refresh) await revokeToken(ctx, refresh);
  forgetAccess(account.id);
  // v1.3.4: the folder list stays (hidden while the account is gone) and comes back when it is connected again. Links of the
  // archive and the Bin keep naming this account, so they are written down as such before the default can change.
  if (account.id === defaultId) {
    await adoptLinks(db, account.id);
    if (cfg.f) await db.put(`drvmem/${account.id}`, { f: cfg.f, fn: cfg.fn || '' });
  }
  await db.remove(`drv/${account.id}`);
  if (account.id === defaultId) await db.remove('cfg/drive');
  await audit(ctx, admin, 'drive.disconnect');
  return { ok: true };
}

async function picker(ctx) {
  burst(ctx);
  needDrive(ctx);
  const body = (await readJson(ctx.request, 256)) || {};
  const want = accountOf(body);
  await requireAdmin(ctx);
  if (typeof ctx.env.PICKER_API_KEY !== 'string' || !ctx.env.PICKER_API_KEY) throw new HttpError(409, 'picker_not_configured');
  const { token } = await accountToken(ctx, want);
  return { ok: true, token, apiKey: ctx.env.PICKER_API_KEY, appId: String(ctx.env.GOOGLE_CLIENT_ID).split('-')[0], startIn: !want && FOLDER_ID.test(String(ctx.env.DEFAULT_FOLDER_ID || '')) ? ctx.env.DEFAULT_FOLDER_ID : '' };
}

/** Make `folder` the default; older links with their own folder are tied to the account they used until now. */
async function makeDefault(ctx, accountId, folder) {
  const db = ctx.db();
  const { cfg } = await driveState(db);
  if (cfg.a && cfg.a !== accountId) await adoptLinks(db, cfg.a);
  await db.patch('cfg/drive', { a: accountId, f: folder.id, fn: folder.name, d: null });
}

/**
 * Put a folder on the account's list (or refresh its name and path), and make it the default only when asked to (v1.4.0: there need
 * not be a default). @returns {Promise<{id: string, name: string}>}
 */
async function keepFolder(ctx, accountId, token, folder, wanted) {
  const db = ctx.db();
  const list = (await db.get(`fol/${accountId}`)) || {};
  if (!list[folder.id] && Object.keys(list).length >= MAX_FOLDERS) throw new HttpError(409, 'too_many_folders');
  const before = list[folder.id] || {};
  await db.remove(`folx/${accountId}/${folder.id}`);
  await db.put(`fol/${accountId}/${folder.id}`, { n: folder.name, l: before.l || '', p: (await folderPath(ctx, accountId, token, folder.id)) || before.p || '', c: before.c || ctx.nowSec() });
  if (wanted === true) await makeDefault(ctx, accountId, folder);
  return { id: folder.id, name: folder.name };
}

async function chooseFolder(ctx) {
  burst(ctx);
  needDrive(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || (body.makeDefault !== undefined && typeof body.makeDefault !== 'boolean')) throw bad();
  // `useDefault` means the folder named by DEFAULT_FOLDER_ID, which the page never sees; Drive still has to allow the app to use it.
  const id = body.useDefault === true ? String(ctx.env.DEFAULT_FOLDER_ID || '') : body.id;
  if (!isText(id, 10, 100, /^[A-Za-z0-9_-]+$/)) throw bad();
  const want = accountOf(body);
  const admin = await requireAdmin(ctx);
  if (body.makeDefault === true) requireFresh(ctx, admin); // v1.4.1: it changes where files go
  const { account, token } = await accountToken(ctx, want);
  const folder = await readFolder(ctx, account.id, token, id);
  if (!folder) throw new HttpError(400, 'folder_unavailable');
  const kept = await keepFolder(ctx, account.id, token, folder, body.makeDefault);
  await audit(ctx, admin, body.makeDefault === true ? 'folder.default' : 'folder.add', kept.name);
  return { ok: true, folder: kept };
}

/**
 * Make a folder with the owner's own name. `parentId` is a folder the owner picked in the Google Picker (the app may use it), or
 * missing / "root" for the top of My Drive. A folder of that name already inside the parent is reused, so pressing twice never makes
 * a duplicate. It joins the account's folder list; `makeDefault` also makes it the default.
 */
async function newFolder(ctx) {
  burst(ctx);
  needDrive(ctx);
  const admin = await requireAdmin(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !folderNameOk(body.name)) throw bad();
  const parent = body.parentId === undefined || body.parentId === null || body.parentId === '' ? 'root' : body.parentId;
  if (parent !== 'root' && !(typeof parent === 'string' && FOLDER_ID.test(parent))) throw bad();
  if (body.makeDefault !== undefined && typeof body.makeDefault !== 'boolean') throw bad();
  if (body.makeDefault === true) requireFresh(ctx, admin);
  const { account, token } = await accountToken(ctx, accountOf(body));
  if (parent !== 'root' && !(await readFolder(ctx, account.id, token, parent))) throw new HttpError(400, 'folder_unavailable');
  const existing = await findChildFolder(ctx, account.id, token, body.name, parent);
  const made = existing || (await createFolder(ctx, account.id, token, body.name, parent));
  const kept = await keepFolder(ctx, account.id, token, made, body.makeDefault);
  await audit(ctx, admin, 'folder.add', kept.name);
  return { ok: true, folder: kept, reused: Boolean(existing) };
}

/** The owner's own name for a listed folder. */
async function labelFolder(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.account, 6, 40, ACCOUNT_PATTERN) || !isText(body.id, 10, 100, FOLDER_ID) || typeof body.label !== 'string') throw bad();
  await requireAdmin(ctx);
  const db = ctx.db();
  const path = `fol/${body.account}/${body.id}`;
  if (!(await db.get(path))) throw new HttpError(404, 'not_found');
  await db.patch(path, { l: [...body.label.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()].slice(0, 40).join('') });
  return { ok: true };
}

/** v1.4.0: the full place of a folder picked for \"New folder\", as far as the app may read it. */
async function pathOf(ctx) {
  burst(ctx);
  needDrive(ctx);
  const body = await readJson(ctx.request, 256);
  if (!body || !isText(body.id, 10, 100, FOLDER_ID)) throw bad();
  const want = accountOf(body);
  await requireAdmin(ctx);
  const { account, token } = await accountToken(ctx, want);
  return { ok: true, path: await folderPath(ctx, account.id, token, body.id) };
}

/** v1.4.0: no default folder any more. Links that followed it keep sending into it, now as their own folder. */
async function clearDefault(ctx) {
  burst(ctx);
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const { cfg } = await driveState(db);
  if (!cfg.f) return { ok: true, moved: 0 };
  const moved = await pinFollowers(db, cfg);
  await db.patch('cfg/drive', { f: null, fn: null, d: null });
  await audit(ctx, admin, 'folder.undefault');
  return { ok: true, moved };
}

/** Take a folder off the list; nothing changes in Drive. A folder an active link uses stays (also as the default, v1.4.0). */
async function removeFolder(ctx) {
  burst(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !isText(body.account, 6, 40, ACCOUNT_PATTERN) || !isText(body.id, 10, 100, FOLDER_ID)) throw bad();
  const admin = await requireStep(ctx);
  const db = ctx.db();
  const { cfg } = await driveState(db);
  const isDefault = cfg.a === body.account && cfg.f === body.id;
  const links = await allLinks(db);
  const count = linksIn(links, body.account, body.id, cfg.a, ctx.nowSec()) + (isDefault ? followers(links, ctx.nowSec()) : 0);
  if (count) throw new HttpError(409, 'folder_in_use', { count });
  if (isDefault) {
    await pinFollowers(db, cfg); // archived and binned links: they will be asked for a folder when they come back
    await db.patch('cfg/drive', { f: null, fn: null, d: null });
  }
  await db.remove(`fol/${body.account}/${body.id}`);
  await db.put(`folx/${body.account}/${body.id}`, ctx.nowSec()); // remembered: an old link may not quietly come back into it
  await audit(ctx, admin, 'folder.remove');
  return { ok: true };
}

/** v1.3.0: the folders the app can use, so the panel can offer its own list when Google's Picker will not open. */
async function folders(ctx) {
  burst(ctx);
  needDrive(ctx);
  const body = (await readJson(ctx.request, 256)) || {};
  const want = accountOf(body);
  await requireAdmin(ctx);
  const { account, token } = await accountToken(ctx, want);
  return { ok: true, folders: await listFolders(ctx, account.id, token) };
}

export const adminDriveRoutes = {
  '/admin/drive': { methods: ['POST'], origin: true, run: adminOnly(status) },
  '/admin/drive/connect': { methods: ['POST'], origin: true, run: adminOnly(connect) },
  '/admin/drive/callback': { methods: ['GET'], origin: false, run: adminOnly(callback) },
  '/admin/drive/disconnect': { methods: ['POST'], origin: true, run: adminOnly(disconnect) },
  '/admin/drive/picker': { methods: ['POST'], origin: true, run: adminOnly(picker) },
  '/admin/drive/folder': { methods: ['POST'], origin: true, run: adminOnly(chooseFolder) },
  '/admin/drive/folder/label': { methods: ['POST'], origin: true, run: adminOnly(labelFolder) },
  '/admin/drive/folder/remove': { methods: ['POST'], origin: true, run: adminOnly(removeFolder) },
  '/admin/drive/folder/undefault': { methods: ['POST'], origin: true, run: adminOnly(clearDefault) },
  '/admin/drive/path': { methods: ['POST'], origin: true, run: adminOnly(pathOf) },
  '/admin/drive/newfolder': { methods: ['POST'], origin: true, run: adminOnly(newFolder) },
  '/admin/drive/folders': { methods: ['POST'], origin: true, run: adminOnly(folders) },
};
