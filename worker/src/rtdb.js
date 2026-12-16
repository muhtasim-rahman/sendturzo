/*
 * Purpose: the Realtime Database client of the Worker. Talks to the REST API with a service-account access token that is
 *   cached for the life of the isolate (spike S-5: the token exchange is the only costly step, later calls are cheap).
 *   Offers get, put, patch, remove and an ETag based transaction for counters and one-time claims.
 * Added: v1.1.0
 * Notes: the database rules are deny-all, so this client is the only way data is read or written (rule R3). Paths are
 *   validated (letters, digits, `_`, `-`, `/`), so a caller cannot reach another node by injection. Failures throw a
 *   DbError whose message is fixed; the response body is never copied into an error. Conditional writes use the
 *   documented `X-Firebase-ETag` request header and the `if-match` header (`null_etag` for a missing node) [verify on the live database].
 */
import { signJwt, parseAccount, checkDbUrl, TOKEN_URL } from './service-account.js';

export class DbError extends Error {
  constructor(status) {
    super('database_error');
    this.status = status;
  }
}

const PATH = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;
const TIMEOUT_MS = 8000;

let tokenCache = null; // { token, expiresAt } in ms, kept while the isolate lives
let accountCache = null; // { raw, account } so the JSON is parsed once

export function resetDbCaches() {
  tokenCache = null;
  accountCache = null;
}

function accountFrom(raw) {
  if (!accountCache || accountCache.raw !== raw) accountCache = { raw, account: parseAccount(raw) };
  return accountCache.account;
}

/** Access token for the Realtime Database. `cached` tells whether the isolate already had a valid one. */
export async function getAccessToken(account, fetchFn = fetch, nowMs = Date.now()) {
  if (tokenCache && tokenCache.expiresAt - 60000 > nowMs) return { token: tokenCache.token, cached: true };
  const assertion = await signJwt(account, Math.floor(nowMs / 1000));
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new DbError(res.status);
  const data = await res.json();
  if (!data || typeof data.access_token !== 'string') throw new DbError(0);
  tokenCache = { token: data.access_token, expiresAt: nowMs + (Number(data.expires_in) || 3600) * 1000 };
  return { token: tokenCache.token, cached: false };
}

/**
 * @param {object} env Worker environment (DB_URL, FIREBASE_SERVICE_ACCOUNT)
 * @param {{fetchFn?: typeof fetch, nowMs?: () => number}} [deps] injectable for tests
 */
export function createDb(env, { fetchFn = fetch, nowMs = () => Date.now() } = {}) {
  const base = checkDbUrl(env.DB_URL);
  const account = accountFrom(env.FIREBASE_SERVICE_ACCOUNT);

  async function call(method, path, { body, headers = {}, query = '' } = {}, retried = false) {
    if (!PATH.test(path)) throw new DbError(0);
    const { token } = await getAccessToken(account, fetchFn, nowMs());
    const res = await fetchFn(`${base}/${path}.json${query}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401 && !retried) {
      tokenCache = null; // the cached token may have been revoked: get a fresh one once
      return call(method, path, { body, headers, query }, true);
    }
    return res;
  }

  const must = (res) => {
    if (!res.ok) throw new DbError(res.status);
    return res;
  };

  const api = {
    async get(path) {
      return must(await call('GET', path)).json();
    },
    /** Child keys of a node without their values (`{key: true}`), or null when the node is empty. */
    async shallow(path) {
      return must(await call('GET', path, { query: '?shallow=true' })).json();
    },
    async getWithEtag(path) {
      const res = must(await call('GET', path, { headers: { 'X-Firebase-ETag': 'true' } }));
      const etag = res.headers.get('ETag');
      if (!etag) throw new DbError(0);
      return { value: await res.json(), etag };
    },
    async put(path, value) {
      must(await call('PUT', path, { body: value, query: '?print=silent' }));
    },
    async patch(path, values) {
      must(await call('PATCH', path, { body: values, query: '?print=silent' }));
    },
    async remove(path) {
      must(await call('DELETE', path, { query: '?print=silent' }));
    },
    /** Write only if the node still has the version `etag`. Returns false when someone else changed it first. */
    async putIf(path, value, etag) {
      const res = await call('PUT', path, { body: value, headers: { 'if-match': etag }, query: '?print=silent' });
      if (res.status === 412) return false;
      must(res);
      return true;
    },
    async removeIf(path, etag) {
      const res = await call('DELETE', path, { headers: { 'if-match': etag }, query: '?print=silent' });
      if (res.status === 412) return false;
      must(res);
      return true;
    },
    /**
     * Read-modify-write that cannot lose an update. `updater(current)` returns the new value, `null` to delete the node,
     * or `undefined` to leave it alone. Retries when another request changed the node in between.
     * @returns {Promise<{committed: boolean, value: any}>}
     */
    async transaction(path, updater, tries = 5) {
      for (let attempt = 0; attempt < tries; attempt++) {
        const { value, etag } = await api.getWithEtag(path);
        const next = updater(value);
        if (next === undefined) return { committed: false, value };
        const done = next === null ? await api.removeIf(path, etag) : await api.putIf(path, next, etag);
        if (done) return { committed: true, value: next };
      }
      throw new DbError(409);
    },
  };
  return api;
}

