/*
 * Purpose: signed, expiring tokens (HMAC-SHA256) for the admin door ticket, the Google-stage "pre" token and the admin session.
 * Added: v1.1.0
 * Notes: format is `<base64url(JSON)>.<base64url(HMAC)>`. The payload always carries `k` (kind) and `exp` (epoch seconds);
 *   verifyToken checks the signature first (constant time), then the kind and the expiry. Tokens are not encrypted, so
 *   they must never hold anything the holder may not see. Changing SESSION_KEY revokes every token at once.
 */
import { b64u, b64uDecode, hmac, hmacVerify } from './crypto-util.js';

const MAX_TOKEN_CHARS = 4096;

export async function signToken(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  return `${body}.${b64u(await hmac(secret, body))}`;
}

/** @returns the payload, or null when the token is malformed, forged, of another kind or expired. */
export async function verifyToken(secret, token, kind, nowSec) {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_CHARS || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const signature = b64uDecode(parts[1]);
  if (!signature || !(await hmacVerify(secret, parts[0], signature))) return null;
  const raw = b64uDecode(parts[0]);
  if (!raw) return null;
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || payload.k !== kind) return null;
  if (!Number.isInteger(payload.exp) || payload.exp <= nowSec) return null;
  return payload;
}
