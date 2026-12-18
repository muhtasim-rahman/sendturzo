/*
 * Purpose: Google service-account helpers: parse the JSON secret, sign the RS256 JWT for the OAuth token exchange,
 *   and validate the Realtime Database URL.
 * Added: v1.1.0 (promoted from the v1.0.0 spike code)
 * Notes: pure functions plus WebCrypto. The private key is imported per call and never kept (the access token it buys is
 *   cached in rtdb.js). Error texts are fixed strings: a parser message could quote the start of the secret.
 */
import { b64u } from './crypto-util.js';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DB_SCOPE = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';

export function pemToDer(pem) {
  const body = pem.replace(/-----BEGIN [A-Z ]+-----/, '').replace(/-----END [A-Z ]+-----/, '').replace(/\s+/g, '');
  const binary = atob(body);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
  return der.buffer;
}

/** RS256 JWT for the service-account OAuth flow. `nowSec` is injectable for tests. */
export async function signJwt(account, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64u(JSON.stringify({ iss: account.client_email, scope: DB_SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(account.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${b64u(signature)}`;
}

export function parseAccount(raw) {
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    throw new Error('service account JSON is not valid JSON');
  }
  if (!account || !account.client_email || !account.private_key) throw new Error('service account JSON is incomplete');
  return account;
}

export function checkDbUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !/\.(firebasedatabase\.app|firebaseio\.com)$/.test(url.hostname)) throw new Error('DB_URL is not a Realtime Database URL');
  return url.origin;
}
