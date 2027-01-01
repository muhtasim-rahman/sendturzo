/*
 * Purpose: the browser side of the Worker API: one fetch wrapper with timeout and typed errors, and a named function per route.
 * Added: v1.1.0 (resume, invite check, device, Drive and link routes added in v1.2.0; the folder list and the sender's routes in v1.3.0)
 * Notes: API_BASE is the one environment value that stays in code (D-17): the browser calls it and the CSP lists it; the gate
 *   checks it equals public/app.json "api". No cookies are sent (credentials omitted); the admin session travels as a Bearer
 *   header. Errors carry only the Worker's short code, a status and small numbers such as retryAfter.
 */
export const API_BASE = 'https://sendturzo.programs-turzo.workers.dev';
const TIMEOUT_MS = 15000;

export class ApiError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfter = Number.isInteger(extra.retryAfter) ? extra.retryAfter : 0;
    this.left = Number.isInteger(extra.left) ? extra.left : null;
    this.state = typeof extra.state === 'string' ? extra.state.slice(0, 16) : ''; // v1.3.0: why a link is closed (paused, stopped, expired, full, scheduled)
    this.siteKey = typeof extra.siteKey === 'string' ? extra.siteKey.slice(0, 64) : ''; // v1.4.1: Turnstile is asked
    this.request = ''; // v1.4.1: which request failed, for the error details
    this.at = Date.now();
  }
}

const failed = (error, method, path) => {
  error.request = `${method} ${path.split('?')[0]}`;
  return error;
};

/** @returns {Promise<object>} the parsed body when ok, otherwise throws ApiError('network' for a failed request) */
export async function call(path, { method = 'POST', body, bearer, fetchFn = (...a) => fetch(...a) } = {}) {
  const headers = {};
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  let res;
  try {
    res = await fetchFn(`${API_BASE}${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      credentials: 'omit',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw failed(new ApiError(0, 'network'), method, path);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok === false) throw failed(new ApiError(res.status, (data && data.error) || 'server_error', data || {}), method, path);
  return data;
}

export const hello = (opts) => call('/hello', { method: 'GET', ...opts });
export const door = (p, opts) => call('/door', { body: { p }, ...opts });
export const login = (ticket, credential, invite, opts) => call('/admin/login', { body: { ticket, credential, ...(invite ? { invite } : {}) }, ...opts });
export const pin = (pre, code, opts = {}) => call('/admin/pin', { body: { pre, pin: code, ...(opts.remember ? { remember: true } : {}) }, ...opts });
export const refreshSession = (token, opts) => call('/admin/session', { bearer: token, ...opts });
export const revokeSessions = (token, opts) => call('/admin/revoke', { bearer: token, ...opts });
export const createInvite = (token, ttl, opts) => call('/admin/invite', { bearer: token, body: { ttl }, ...opts });
export const listInvites = (token, opts) => call('/admin/invites', { bearer: token, ...opts });
export const removeInvite = (token, id, opts) => call('/admin/invites/remove', { bearer: token, body: { id }, ...opts });
export const listAdmins = (token, opts) => call('/admin/admins', { bearer: token, ...opts });
export const removeAdmin = (token, hid, opts) => call('/admin/admins/remove', { bearer: token, body: { hid }, ...opts });
export const resume = (device, opts) => call('/admin/resume', { body: { device }, ...opts });
export const checkInvite = (ticket, invite, opts) => call('/admin/invite/check', { body: { ticket, invite }, ...opts });
export const listDevices = (token, opts) => call('/admin/devices', { bearer: token, ...opts });
export const removeDevice = (token, id, opts) => call('/admin/devices/remove', { bearer: token, body: { id }, ...opts });
export const driveStatus = (token, opts) => call('/admin/drive', { bearer: token, ...opts });
export const driveConnect = (token, opts) => call('/admin/drive/connect', { bearer: token, ...opts });
export const driveDisconnect = (token, account = '', opts) => call('/admin/drive/disconnect', { bearer: token, body: account ? { account } : {}, ...opts });
export const drivePicker = (token, account = '', opts) => call('/admin/drive/picker', { bearer: token, body: account ? { account } : {}, ...opts });
export const driveFolder = (token, body, opts) => call('/admin/drive/folder', { bearer: token, body, ...opts });
export const driveFolders = (token, account = '', opts) => call('/admin/drive/folders', { bearer: token, body: account ? { account } : {}, ...opts });
export const driveFolderLabel = (token, body, opts) => call('/admin/drive/folder/label', { bearer: token, body, ...opts });
export const driveFolderRemove = (token, body, opts) => call('/admin/drive/folder/remove', { bearer: token, body, ...opts });
export const driveNewFolder = (token, body, opts) => call('/admin/drive/newfolder', { bearer: token, body, ...opts });
/** v1.4.0: no default folder any more (links that used it keep that folder). */
export const driveFolderUndefault = (token, opts) => call('/admin/drive/folder/undefault', { bearer: token, body: {}, ...opts });
/** v1.4.0: where a picked folder sits, as far as the app may read it. */
export const drivePath = (token, body, opts) => call('/admin/drive/path', { bearer: token, body, ...opts });
export const listLinks = (token, opts) => call('/admin/links', { bearer: token, ...opts });
export const saveLink = (token, body, opts) => call('/admin/links/save', { bearer: token, body, ...opts });
export const setLinkStatus = (token, code, status, target = {}, opts) => call('/admin/links/status', { bearer: token, body: { code, status, ...target }, ...opts });
export const deleteLink = (token, code, opts) => call('/admin/links/delete', { bearer: token, body: { code }, ...opts });
/** v1.3.2: `did` = this browser's random id (per-device limit, counting people); `first` = count this load as a visit. */
/** v1.3.2: `did` = this browser's random id (per-device limit, counting people); `first` = count this load as a visit. v1.4.1:
 *  `human` = the Turnstile proof, when one was asked for. */
export const linkInfo = (code, { did = '', first = false, human = '', ...opts } = {}) => call(`/link?c=${encodeURIComponent(code)}${did ? `&d=${encodeURIComponent(did)}` : ''}${first ? '&v=1' : ''}${human ? `&h=${encodeURIComponent(human)}` : ''}`, { method: 'GET', ...opts });

/* v1.3.0: the sender's routes. The send token travels in the body (never in a URL or a header another site could read). */
export const linkPass = (code, passcode, { human = '', ...opts } = {}) => call('/link/pass', { body: { code, passcode, ...(human ? { human } : {}) }, ...opts });
/** v1.4.0: the photo or video of a link that asks for a passcode, with the proof that it was right. */
export const linkMedia = (code, pass, { human = '', ...opts } = {}) => call('/link/media', { body: { code, pass, ...(human ? { human } : {}) }, ...opts });
export const sendStart = (body, opts) => call('/send/start', { body, ...opts });
export const fileStart = (token, body, opts) => call('/file/start', { body: { token, ...body }, ...opts });
export const fileDone = (token, body, opts) => call('/file/done', { body: { token, ...body }, ...opts });
export const sendEnd = (token, opts) => call('/send/end', { body: { token }, ...opts });
export const sendStatus = (token, opts) => call('/send/status', { body: { token }, ...opts });

/* v1.3.2: the bin, the statistics and the email allow-list. `target` is `{id}` or `{all: true}`. */
export const listBin = (token, opts) => call('/admin/bin', { bearer: token, ...opts });
export const restoreBin = (token, target, opts) => call('/admin/bin/restore', { bearer: token, body: target, ...opts });
export const eraseBin = (token, target, opts) => call('/admin/bin/delete', { bearer: token, body: target, ...opts });
export const readStats = (token, body, opts) => call('/admin/stats', { bearer: token, body, ...opts });
export const listAllowed = (token, opts) => call('/admin/allow', { bearer: token, ...opts });
export const addAllowed = (token, email, opts) => call('/admin/allow/add', { bearer: token, body: { email }, ...opts });
export const removeAllowed = (token, id, opts) => call('/admin/allow/remove', { bearer: token, body: { id }, ...opts });
/* v1.3.3 */
export const switchAllowed = (token, on, opts) => call('/admin/allow/toggle', { bearer: token, body: { on }, ...opts });
export const linkPasscode = (token, code, opts) => call('/admin/links/passcode', { bearer: token, body: { code }, ...opts });
/** v1.4.0: what a media address is. */
export const linkMediaCheck = (token, url, opts) => call('/admin/links/media', { bearer: token, body: { url }, ...opts });
/* v1.4.1: the PIN again, the send log, the admin log, the kill switch, notifications and the Turnstile proof. */
export const stepUp = (token, code, opts) => call('/admin/stepup', { bearer: token, body: { pin: code }, ...opts });
export const listSends = (token, query, opts) => call('/admin/sends', { bearer: token, body: query, ...opts });
export const readSend = (token, id, opts) => call('/admin/sends/one', { bearer: token, body: { id }, ...opts });
export const removeSend = (token, id, opts) => call('/admin/sends/delete', { bearer: token, body: { id }, ...opts });
export const readAudit = (token, before = '', opts) => call('/admin/audit', { bearer: token, body: before ? { before } : {}, ...opts });
export const killSwitch = (token, on, opts) => call('/admin/kill', { bearer: token, body: on === undefined ? {} : { on }, ...opts });
export const readLive = (token, opts) => call('/admin/live', { bearer: token, ...opts });
export const pushState = (token, endpoint = '', opts) => call('/admin/push', { bearer: token, body: endpoint ? { endpoint } : {}, ...opts });
export const pushOn = (token, sub, opts) => call('/admin/push/on', { bearer: token, body: { sub }, ...opts });
export const pushOff = (token, endpoint, opts) => call('/admin/push/off', { bearer: token, body: { endpoint }, ...opts });
export const pushTest = (token, endpoint, opts) => call('/admin/push/test', { bearer: token, body: { endpoint }, ...opts });
export const humanProof = (token, opts) => call('/human', { body: { token }, ...opts });
export const serverHealth = (opts) => call('/health', { method: 'GET', ...opts });
