/*
 * Purpose: verify a Google ID token (the JWT from "Sign in with Google") inside the Worker, with no library.
 * Added: v1.1.0
 * Notes: checks, in order: three parts, alg exactly RS256, signature against Google's public keys (cached per isolate,
 *   refetched once when a key id is unknown), issuer, audience (our client id), issued-at not too old, expiry, nonce
 *   (bound to the door ticket, so a token cannot be replayed on another visit), subject, verified email. Every failure
 *   throws the same Error('invalid_token'): callers answer generically and never explain which check failed.
 *   Keys come from https://www.googleapis.com/oauth2/v3/certs (JWK format). Name and email are returned only to be masked
 *   or shortened by the caller.
 */
import { b64uDecode } from './crypto-util.js';

export const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_SEC = 60;
const MIN_REFETCH_SEC = 60;

let keyCache = { jwks: new Map(), expiresAt: 0, fetchedAt: 0 };
const importedKeys = new Map();

export function resetGoogleCaches() {
  keyCache = { jwks: new Map(), expiresAt: 0, fetchedAt: 0 };
  importedKeys.clear();
}

const invalid = () => new Error('invalid_token');

async function loadKeys(fetchFn, nowSec) {
  const res = await fetchFn(CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw invalid();
  const data = await res.json();
  if (!data || !Array.isArray(data.keys)) throw invalid();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') || '')?.[1]) || 3600;
  const jwks = new Map();
  for (const key of data.keys) if (key && key.kty === 'RSA' && typeof key.kid === 'string') jwks.set(key.kid, key);
  keyCache = { jwks, expiresAt: nowSec + Math.min(Math.max(maxAge, 60), 21600), fetchedAt: nowSec };
  importedKeys.clear();
}

async function keyFor(kid, fetchFn, nowSec) {
  if (keyCache.expiresAt <= nowSec) await loadKeys(fetchFn, nowSec);
  else if (!keyCache.jwks.has(kid) && nowSec - keyCache.fetchedAt >= MIN_REFETCH_SEC) await loadKeys(fetchFn, nowSec); // rotation
  const jwk = keyCache.jwks.get(kid);
  if (!jwk) throw invalid();
  let key = importedKeys.get(kid);
  if (!key) {
    key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    importedKeys.set(kid, key);
  }
  return key;
}

function parsePart(part) {
  const bytes = b64uDecode(part);
  if (!bytes) throw invalid();
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object') throw invalid();
    return value;
  } catch {
    throw invalid();
  }
}

/**
 * @param {string} idToken the JWT from Google
 * @param {{clientId: string, nonce: string, nowSec: number, fetchFn?: typeof fetch, maxAgeSec?: number}} options
 * @returns {Promise<{sub: string, email: string|null, name: string|null, picture?: string}>} `picture` since v1.3.3
 */
export async function verifyGoogleIdToken(idToken, { clientId, nonce, nowSec, fetchFn = fetch, maxAgeSec = 600 }) {
  if (typeof idToken !== 'string' || idToken.length > 4096 || !clientId || !nonce) throw invalid();
  const parts = idToken.split('.');
  if (parts.length !== 3) throw invalid();
  const header = parsePart(parts[0]);
  const claims = parsePart(parts[1]);
  const signature = b64uDecode(parts[2]);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !signature) throw invalid();

  const key = await keyFor(header.kid, fetchFn, nowSec);
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) throw invalid();

  if (!ISSUERS.has(claims.iss) || claims.aud !== clientId) throw invalid();
  if (!Number.isInteger(claims.exp) || claims.exp + CLOCK_SKEW_SEC <= nowSec) throw invalid();
  if (!Number.isInteger(claims.iat) || claims.iat - CLOCK_SKEW_SEC > nowSec || claims.iat + maxAgeSec < nowSec) throw invalid();
  if (claims.nonce !== nonce) throw invalid();
  if (typeof claims.sub !== 'string' || !/^\d{5,30}$/.test(claims.sub)) throw invalid();
  if (claims.email !== undefined && claims.email_verified !== true && claims.email_verified !== 'true') throw invalid();

  return {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    name: typeof claims.name === 'string' ? claims.name : null,
    ...(typeof claims.picture === 'string' ? { picture: claims.picture } : {}),
  };
}
