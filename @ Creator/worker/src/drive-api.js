/*
 * Purpose: the few Google Drive calls the Worker makes: a cached access token for the connected account, the storage quota, reading a
 *   folder, finding or creating a folder.
 * Added: v1.2.0 (listing the folders the app can see, and starting and checking an upload, in v1.3.0)
 * Notes: the access token is made from the encrypted refresh token and kept in the isolate for its life (minus a minute), so most calls
 *   cost no extra token request. With the `drive.file` scope the app only sees files it created or the admin picked, which is why a folder
 *   chosen in the Picker is verified here before it is saved. A dead refresh token (the admin revoked access, or a Testing-mode token passed
 *   its 7 days) becomes `drive_reconnect`. Folder ids are checked against a strict pattern before they are put in a URL or a query.
 */
import { HttpError } from './respond.js';
import { openToken } from './token-crypto.js';
import { OAuthError, refreshAccess } from './drive-oauth.js';

const API = 'https://www.googleapis.com/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const FOLDER_ID = /^[A-Za-z0-9_-]{10,100}$/;
const cache = new Map();

export const resetDriveCaches = () => cache.clear();

/** A working access token for the connected account, or throws 409 drive_reconnect / 502 drive_unavailable. */
export async function driveAccess(ctx, accountId, record) {
  const now = ctx.nowSec();
  const hit = cache.get(accountId);
  if (hit && hit.exp > now) return hit.token;
  const refresh = await openToken(ctx.env.TOKEN_KEY, record && record.rt, `drv:${accountId}`);
  if (!refresh) throw new HttpError(409, 'drive_reconnect');
  try {
    const res = await refreshAccess(ctx, refresh);
    const life = Number.isInteger(res.expires_in) ? res.expires_in : 3000;
    cache.set(accountId, { token: res.access_token, exp: now + Math.max(60, life - 60) });
    return res.access_token;
  } catch (error) {
    cache.delete(accountId);
    if (error instanceof OAuthError && error.code === 'invalid_grant') throw new HttpError(409, 'drive_reconnect');
    throw new HttpError(502, 'drive_unavailable');
  }
}

export const forgetAccess = (accountId) => cache.delete(accountId);

async function driveJson(ctx, accountId, token, path, init = {}) {
  let res;
  try {
    res = await ctx.fetchFn(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, signal: AbortSignal.timeout(10000) });
  } catch {
    throw new HttpError(502, 'drive_unavailable');
  }
  if (res.status === 401) {
    cache.delete(accountId);
    throw new HttpError(409, 'drive_reconnect');
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(502, 'drive_unavailable');
  try {
    return await res.json();
  } catch {
    throw new HttpError(502, 'drive_unavailable');
  }
}

/**
 * Storage and (v1.3.3) the account's own name and photo, in one call. The `drive.file` scope may read its own `about`.
 * @returns {Promise<{quota: {limit: number|null, usage: number}, name: string, photo: string}>} limit is null for unlimited storage
 */
export async function driveAbout(ctx, accountId, token) {
  const data = await driveJson(ctx, accountId, token, '/about?fields=storageQuota,user(displayName,photoLink)');
  const quota = (data && data.storageQuota) || {};
  const user = (data && data.user) || {};
  const number = (value) => (typeof value === 'string' && /^\d{1,18}$/.test(value) ? Number(value) : null);
  return { quota: { limit: number(quota.limit), usage: number(quota.usage) ?? 0 }, name: typeof user.displayName === 'string' ? user.displayName : '', photo: typeof user.photoLink === 'string' ? user.photoLink : '' };
}

/** The folder with this id if the app may use it, else null. */
export async function readFolder(ctx, accountId, token, id) {
  if (!FOLDER_ID.test(id)) return null;
  const data = await driveJson(ctx, accountId, token, `/files/${id}?fields=id,name,mimeType,trashed,capabilities(canAddChildren)`);
  if (!data || data.mimeType !== FOLDER_MIME || data.trashed === true || !data.capabilities || data.capabilities.canAddChildren !== true) return null;
  return { id: String(data.id), name: String(data.name || '').slice(0, 60) };
}

/** v1.2.1: a folder name the owner typed. Letters and digits of any script, spaces and `_ - . , ( ) &`; 1 to 60 characters; no quotes or slashes. */
export const FOLDER_NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _.,()&-]{0,59}$/u;
export const folderNameOk = (name) => typeof name === 'string' && name === name.trim() && FOLDER_NAME.test(name) && [...name].length <= 60 && !/^\.+$/.test(name);

export async function findChildFolder(ctx, accountId, token, name, parentId) {
  if (!(parentId === 'root' || FOLDER_ID.test(parentId)) || !folderNameOk(name)) return null;
  const q = `mimeType='${FOLDER_MIME}' and name='${name}' and '${parentId}' in parents and trashed=false`;
  const data = await driveJson(ctx, accountId, token, `/files?pageSize=1&fields=files(id,name)&q=${encodeURIComponent(q)}`);
  const first = data && Array.isArray(data.files) ? data.files[0] : null;
  return first && FOLDER_ID.test(String(first.id)) ? { id: String(first.id), name: String(first.name || '') } : null;
}

/** v1.3.0: the folders this app can see (the ones it made and the ones the owner picked), for the panel's own folder list. At most 100. */
export async function listFolders(ctx, accountId, token) {
  const q = `mimeType='${FOLDER_MIME}' and trashed=false`;
  const data = await driveJson(ctx, accountId, token, `/files?pageSize=100&orderBy=name&fields=files(id,name)&q=${encodeURIComponent(q)}`);
  const files = data && Array.isArray(data.files) ? data.files : [];
  return files.filter((f) => f && FOLDER_ID.test(String(f.id))).map((f) => ({ id: String(f.id), name: String(f.name || '').slice(0, 60) }));
}

const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
export const SESSION_PREFIX = `${UPLOAD}?`;

/**
 * v1.3.0: start a resumable upload. The sender's own Origin is forwarded so Google lets that page send the bytes straight to the session
 * address (spike S-1). `tag` (`<send>.<file>`) is stored on the file so it can be matched to its record when it is done.
 * @returns {Promise<string>} the session address; it is a secret for as long as the upload runs, so callers never log it
 */
export async function startUpload(ctx, accountId, token, { name, mime, size, parentId, modified, tag, origin }) {
  if (!FOLDER_ID.test(parentId)) throw new HttpError(400, 'bad_request');
  const body = { name, parents: [parentId], appProperties: { sk: tag } };
  if (modified) body.modifiedTime = modified;
  let res;
  try {
    res = await ctx.fetchFn(`${UPLOAD}?uploadType=resumable&fields=id,name,size,md5Checksum`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size), Origin: origin },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new HttpError(502, 'drive_unavailable');
  }
  if (res.status === 401) {
    cache.delete(accountId);
    throw new HttpError(409, 'drive_reconnect');
  }
  if (res.status === 403 || res.status === 429) throw new HttpError(503, 'drive_busy');
  const location = res.headers.get('Location') || '';
  if (!res.ok || !location.startsWith(SESSION_PREFIX)) throw new HttpError(502, 'drive_unavailable');
  return location;
}

/** What Drive holds for an uploaded file, for the integrity check; null when it is not there. */
export async function readUploaded(ctx, accountId, token, id) {
  if (!FOLDER_ID.test(id)) return null;
  const data = await driveJson(ctx, accountId, token, `/files/${id}?fields=id,size,parents,trashed,appProperties,md5Checksum`);
  if (!data || data.trashed === true) return null;
  return { id: String(data.id), size: /^\d{1,16}$/.test(String(data.size)) ? Number(data.size) : -1, parents: Array.isArray(data.parents) ? data.parents.map(String) : [], tag: data.appProperties && typeof data.appProperties.sk === 'string' ? data.appProperties.sk : '', md5: typeof data.md5Checksum === 'string' ? data.md5Checksum : '' };
}

export async function createFolder(ctx, accountId, token, name, parentId) {
  if (!(parentId === 'root' || FOLDER_ID.test(parentId)) || !folderNameOk(name)) throw new HttpError(400, 'bad_request');
  const data = await driveJson(ctx, accountId, token, '/files?fields=id,name', { method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }) });
  if (!data || !FOLDER_ID.test(String(data.id))) throw new HttpError(502, 'drive_unavailable');
  return { id: String(data.id), name: String(data.name || name) };
}

/** Find the folder called `name` inside `parentId`, creating it when it is not there yet. */
export async function ensureChildFolder(ctx, accountId, token, name, parentId) {
  return (await findChildFolder(ctx, accountId, token, name, parentId)) || createFolder(ctx, accountId, token, name, parentId);
}

/** v1.3.2: a folder's name and parents, or null when the app may not see it (`drive.file` hides what it did not make or was not given). */
async function readParents(ctx, accountId, token, id) {
  if (!FOLDER_ID.test(id)) return null;
  try {
    return await driveJson(ctx, accountId, token, `/files/${id}?fields=name,parents`);
  } catch (error) {
    if (error instanceof HttpError && error.code === 'drive_reconnect') throw error;
    return null;
  }
}

/**
 * v1.3.2: where a folder sits, as far as the app is allowed to read: "My Drive / Work / Inbox", or "… / Inbox" when a parent is hidden.
 * At most six levels up, so one folder costs at most seven calls, and it is only asked for when a folder is added.
 */
export async function folderPath(ctx, accountId, token, id) {
  const first = await readParents(ctx, accountId, token, id);
  if (!first) return '';
  const names = [String(first.name || '').slice(0, 60)];
  let parent = Array.isArray(first.parents) ? String(first.parents[0] || '') : '';
  for (let level = 0; parent && level < 6; level++) {
    const data = await readParents(ctx, accountId, token, parent);
    if (!data) {
      names.unshift('…');
      parent = '';
      break;
    }
    names.unshift(String(data.name || '').slice(0, 60));
    parent = Array.isArray(data.parents) ? String(data.parents[0] || '') : '';
  }
  if (parent) names.unshift('…');
  return names.join(' / ').slice(0, 300);
}
