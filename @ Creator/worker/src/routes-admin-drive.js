/*
 * Purpose: connecting the owner's Google Drive: status with the storage quota, the consent address, the OAuth callback, a short access
 *   token for the Google Picker, saving the main folder, creating one when none can be picked, and disconnecting.
 * Added: v1.2.0 (a folder with a name and a place of the owner's choice in v1.2.1; the folder list for the panel's fallback chooser in v1.3.0)
 * Notes: all routes except the callback need a valid admin session. The refresh token is sealed with TOKEN_KEY (token-crypto.js) and kept in
 *   `drv/<account>`; the chosen folders live in `cfg/drive` (`a` account, `f`/`fn` main folder id and name, `d` the default-send folder
 *   inside it). The callback is a plain browser visit from Google, so it has no session: it trusts only the signed `state` made by
 *   /admin/drive/connect (10 minutes, one admin) and then sends the browser back to /admin with `#drive=ok|denied|fail` (never a detail).
 *   Without GOOGLE_CLIENT_SECRET and TOKEN_KEY the status says which names are missing and every other route says drive_not_configured.
 *   The access token handed to the Picker is short-lived and limited to files this app created or was given.
 */
import { readJson, isText } from './body.js';
import { b64uDecode, randomB64u, sha256B64u } from './crypto-util.js';
import { signToken, verifyToken } from './tokens.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN, adminOnly, maskEmail, requireAdmin } from './admin-auth.js';
import { memoryHit } from './limits.js';
import { HttpError, bad, tooMany } from './respond.js';
import { log } from './log.js';
import { openToken, sealToken } from './token-crypto.js';
import { consentUrl, exchangeCode, missingDriveConfig, redirectUri, revokeToken } from './drive-oauth.js';
import { FOLDER_ID, createFolder, driveAccess, ensureChildFolder, findChildFolder, folderNameOk, forgetAccess, listFolders, readFolder, storageQuota } from './drive-api.js';

export const DEFAULT_SEND_FOLDER = 'default-send';
const ACCOUNT_ID = /^[A-Za-z0-9_-]{6,40}$/;
const burst = (ctx) => {
  const hit = memoryHit('drive', ctx.ip, POLICY.burst.drive, 60, ctx.nowSec());
  if (!hit.allowed) throw tooMany(hit.retryAfter);
};

/** The connected account (`{id, record}`) and the saved folder choices, or nulls. Used by the link routes too. */
export async function driveState(db) {
  const cfg = (await db.get('cfg/drive')) || {};
  let id = typeof cfg.a === 'string' && ACCOUNT_ID.test(cfg.a) ? cfg.a : null;
  if (!id) id = Object.keys((await db.shallow('drv')) || {}).find((key) => ACCOUNT_ID.test(key)) || null;
  const record = id ? await db.get(`drv/${id}`) : null;
  return { account: record && typeof record === 'object' ? { id, record } : null, cfg };
}

function needDrive(ctx) {
  if (missingDriveConfig(ctx.env).length) throw new HttpError(409, 'drive_not_configured');
}

async function status(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const gaps = missingDriveConfig(ctx.env);
  if (gaps.length) return { ok: true, configured: false, missing: gaps };
  const { account, cfg } = await driveState(ctx.db());
  const out = { ok: true, configured: true, connected: Boolean(account), picker: typeof ctx.env.PICKER_API_KEY === 'string' && ctx.env.PICKER_API_KEY !== '', defaultFolder: typeof ctx.env.DEFAULT_FOLDER_ID === 'string' && FOLDER_ID.test(ctx.env.DEFAULT_FOLDER_ID) };
  if (!account) return out;
  out.email = typeof account.record.em === 'string' ? account.record.em : '';
  out.folder = cfg.f && cfg.d ? { id: cfg.f, name: cfg.fn || '' } : null;
  try {
    const token = await driveAccess(ctx, account.id, account.record);
    out.quota = await storageQuota(ctx, account.id, token);
  } catch (error) {
    if (error instanceof HttpError && error.code === 'drive_reconnect') out.reconnect = true;
    else if (error instanceof HttpError) out.unavailable = true;
    else throw error;
  }
  return out;
}

async function connect(ctx) {
  burst(ctx);
  needDrive(ctx);
  const admin = await requireAdmin(ctx);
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
  const previous = (await db.get('cfg/drive')) || {};
  await db.put(`drv/${id}`, { rt: await sealToken(ctx.env.TOKEN_KEY, tokens.refresh_token, `drv:${id}`), em: maskEmail(claims.email), c: now });
  const patch = { a: id };
  if (previous.a && previous.a !== id) Object.assign(patch, { f: null, fn: null, d: null }); // folders belong to the other account
  await db.patch('cfg/drive', patch);
  forgetAccess(id);
  log('info', 'drive_connected', { reason: 'ok' });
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

async function disconnect(ctx) {
  burst(ctx);
  await requireAdmin(ctx);
  const db = ctx.db();
  const { account } = await driveState(db);
  if (account) {
    const refresh = await openToken(ctx.env.TOKEN_KEY || '', account.record.rt, `drv:${account.id}`);
    if (refresh) await revokeToken(ctx, refresh);
    forgetAccess(account.id);
    await db.remove(`drv/${account.id}`);
  }
  await db.remove('cfg/drive');
  return { ok: true };
}

async function picker(ctx) {
  burst(ctx);
  needDrive(ctx);
  await requireAdmin(ctx);
  if (typeof ctx.env.PICKER_API_KEY !== 'string' || !ctx.env.PICKER_API_KEY) throw new HttpError(409, 'picker_not_configured');
  const { account } = await driveState(ctx.db());
  if (!account) throw new HttpError(409, 'drive_not_connected');
  const token = await driveAccess(ctx, account.id, account.record);
  return { ok: true, token, apiKey: ctx.env.PICKER_API_KEY, appId: String(ctx.env.GOOGLE_CLIENT_ID).split('-')[0], startIn: FOLDER_ID.test(String(ctx.env.DEFAULT_FOLDER_ID || '')) ? ctx.env.DEFAULT_FOLDER_ID : '' };
}

/** Save the chosen main folder and make sure `default-send` exists inside it. */
async function saveFolder(ctx, accountId, token, folder) {
  const inside = await ensureChildFolder(ctx, accountId, token, DEFAULT_SEND_FOLDER, folder.id);
  await ctx.db().patch('cfg/drive', { a: accountId, f: folder.id, fn: folder.name, d: inside.id });
  return { id: folder.id, name: folder.name };
}

async function chooseFolder(ctx) {
  burst(ctx);
  needDrive(ctx);
  const body = await readJson(ctx.request, 512);
  // `useDefault` means the folder named by DEFAULT_FOLDER_ID, which the page never sees; Drive still has to allow the app to use it.
  const id = body && body.useDefault === true ? String(ctx.env.DEFAULT_FOLDER_ID || '') : body && body.id;
  if (!body || !isText(id, 10, 100, /^[A-Za-z0-9_-]+$/)) throw bad();
  await requireAdmin(ctx);
  const { account } = await driveState(ctx.db());
  if (!account) throw new HttpError(409, 'drive_not_connected');
  const token = await driveAccess(ctx, account.id, account.record);
  const folder = await readFolder(ctx, account.id, token, id);
  if (!folder) throw new HttpError(400, 'folder_unavailable');
  return { ok: true, folder: await saveFolder(ctx, account.id, token, folder) };
}

/**
 * Make a folder with the owner's own name. `parentId` is a folder the owner picked in the Google Picker (the app may use it), or
 * missing / "root" for the top of My Drive. A folder of that name already inside the parent is reused, so pressing twice never makes
 * a duplicate. `makeMain` (default true) also makes it the main folder; a link's own folder passes false and only gets the id back.
 */
async function newFolder(ctx) {
  burst(ctx);
  needDrive(ctx);
  await requireAdmin(ctx);
  const body = await readJson(ctx.request, 512);
  if (!body || !folderNameOk(body.name)) throw bad();
  const parent = body.parentId === undefined || body.parentId === null || body.parentId === '' ? 'root' : body.parentId;
  if (parent !== 'root' && !(typeof parent === 'string' && FOLDER_ID.test(parent))) throw bad();
  if (body.makeMain !== undefined && typeof body.makeMain !== 'boolean') throw bad();
  const { account } = await driveState(ctx.db());
  if (!account) throw new HttpError(409, 'drive_not_connected');
  const token = await driveAccess(ctx, account.id, account.record);
  if (parent !== 'root' && !(await readFolder(ctx, account.id, token, parent))) throw new HttpError(400, 'folder_unavailable');
  const existing = await findChildFolder(ctx, account.id, token, body.name, parent);
  const made = existing || (await createFolder(ctx, account.id, token, body.name, parent));
  const folder = body.makeMain === false ? { id: made.id, name: made.name } : await saveFolder(ctx, account.id, token, made);
  return { ok: true, folder, reused: Boolean(existing) };
}

/** v1.3.0: the folders the app can use, so the panel can offer its own list when Google's Picker will not open. */
async function folders(ctx) {
  burst(ctx);
  needDrive(ctx);
  await requireAdmin(ctx);
  const { account } = await driveState(ctx.db());
  if (!account) throw new HttpError(409, 'drive_not_connected');
  const token = await driveAccess(ctx, account.id, account.record);
  return { ok: true, folders: await listFolders(ctx, account.id, token) };
}

export const adminDriveRoutes = {
  '/admin/drive': { methods: ['POST'], origin: true, run: adminOnly(status) },
  '/admin/drive/connect': { methods: ['POST'], origin: true, run: adminOnly(connect) },
  '/admin/drive/callback': { methods: ['GET'], origin: false, run: adminOnly(callback) },
  '/admin/drive/disconnect': { methods: ['POST'], origin: true, run: adminOnly(disconnect) },
  '/admin/drive/picker': { methods: ['POST'], origin: true, run: adminOnly(picker) },
  '/admin/drive/folder': { methods: ['POST'], origin: true, run: adminOnly(chooseFolder) },
  '/admin/drive/newfolder': { methods: ['POST'], origin: true, run: adminOnly(newFolder) },
  '/admin/drive/folders': { methods: ['POST'], origin: true, run: adminOnly(folders) },
};
