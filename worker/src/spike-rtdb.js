/*
 * Purpose: spike S-5. Signs a Google service-account JWT with WebCrypto, exchanges it for an access token (cached per
 *   isolate), reads the Realtime Database over REST with it, and checks that an anonymous read is refused.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1 when the real RTDB client is written (it will reuse signJwt and the cache).
 *   Worker timers do not advance during pure CPU work, so CPU time must be read from the Cloudflare dashboard
 *   (Workers, sendturzo, Metrics, CPU time). The figures returned here are wall-clock times around network calls only.
 */
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';

let cache = null; // { token, expiresAt } kept while the isolate lives

export function base64url(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function pemToDer(pem) {
  const body = pem.replace(/-----BEGIN [A-Z ]+-----/, '').replace(/-----END [A-Z ]+-----/, '').replace(/\s+/g, '');
  const binary = atob(body);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
  return der.buffer;
}

/** RS256 JWT for the service-account OAuth flow. `nowSec` is injectable for tests. */
export async function signJwt(account, nowSec = Math.floor(Date.now() / 1000)) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(account.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${base64url(signature)}`;
}

export function parseAccount(raw) {
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    // A fixed message: the parser's own message can quote the start of the secret.
    throw new Error('service account JSON is not valid JSON');
  }
  if (!account || !account.client_email || !account.private_key) throw new Error('service account JSON is incomplete');
  return account;
}

export function resetTokenCache() {
  cache = null;
}

/** Access token for the Realtime Database. `cached` tells whether the isolate already had a valid one. */
export async function getAccessToken(account, fetchFn = fetch, nowMs = Date.now()) {
  if (cache && cache.expiresAt - 60000 > nowMs) return { token: cache.token, cached: true };
  const assertion = await signJwt(account, Math.floor(nowMs / 1000));
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const data = await res.json();
  cache = { token: data.access_token, expiresAt: nowMs + (Number(data.expires_in) || 3600) * 1000 };
  return { token: cache.token, cached: false };
}

export function checkDbUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !/\.(firebasedatabase\.app|firebaseio\.com)$/.test(url.hostname)) throw new Error('DB_URL is not a Realtime Database URL');
  return url.origin;
}

/** Runs the S-5 measurement. Returns plain numbers and statuses, never data or tokens. */
export async function runDbSpike(env, fetchFn = fetch) {
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.DB_URL) return { ok: false, error: 'not_configured' };
  const base = checkDbUrl(env.DB_URL);
  const account = parseAccount(env.FIREBASE_SERVICE_ACCOUNT);
  const t0 = Date.now();
  const { token, cached } = await getAccessToken(account, fetchFn);
  const t1 = Date.now();
  const authed = await fetchFn(`${base}/.json?shallow=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
  const t2 = Date.now();
  const anon = await fetchFn(`${base}/.json?shallow=true`, { signal: AbortSignal.timeout(10000) });
  const t3 = Date.now();
  return {
    ok: true,
    tokenCached: cached,
    authedStatus: authed.status,
    anonStatus: anon.status,
    anonymousDenied: anon.status === 401 || anon.status === 403,
    wallMs: { token: t1 - t0, authedRead: t2 - t1, anonymousRead: t3 - t2, total: t3 - t0 },
    note: 'CPU time is not measurable here: read it in the Cloudflare dashboard (Workers, sendturzo, Metrics, CPU time).',
  };
}
