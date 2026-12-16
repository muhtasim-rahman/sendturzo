/*
 * Purpose: the browser side of the Worker API: one fetch wrapper with timeout and typed errors, and a named function per route.
 * Added: v1.1.0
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
  }
}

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
    throw new ApiError(0, 'network');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok === false) throw new ApiError(res.status, (data && data.error) || 'server_error', data || {});
  return data;
}

export const hello = (opts) => call('/hello', { method: 'GET', ...opts });
export const door = (p, opts) => call('/door', { body: { p }, ...opts });
export const login = (ticket, credential, invite, opts) => call('/admin/login', { body: { ticket, credential, ...(invite ? { invite } : {}) }, ...opts });
export const pin = (pre, code, opts) => call('/admin/pin', { body: { pre, pin: code }, ...opts });
export const refreshSession = (token, opts) => call('/admin/session', { bearer: token, ...opts });
export const revokeSessions = (token, opts) => call('/admin/revoke', { bearer: token, ...opts });
export const createInvite = (token, opts) => call('/admin/invite', { bearer: token, ...opts });
export const listAdmins = (token, opts) => call('/admin/admins', { bearer: token, ...opts });
export const removeAdmin = (token, hid, opts) => call('/admin/admins/remove', { bearer: token, body: { hid }, ...opts });
