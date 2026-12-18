/*
 * Purpose: small crypto helpers shared by the Worker modules: base64url, random values and codes, HMAC-SHA256, SHA-256.
 * Added: v1.1.0
 * Notes: WebCrypto only, no dependencies. HMAC keys are imported once per secret string and kept while the isolate
 *   lives (at most 8). Everything that compares secrets goes through hmacVerify or secret-compare.js (constant time).
 */
const encoder = new TextEncoder();

export const utf8 = (text) => encoder.encode(text);

export function b64u(input) {
  const bytes = typeof input === 'string' ? utf8(input) : new Uint8Array(input);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode base64url text. Returns null when the text is not valid base64url. */
export function b64uDecode(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export const randomB64u = (byteCount) => b64u(crypto.getRandomValues(new Uint8Array(byteCount)));

/** Random string from `alphabet` without modulo bias (rejection sampling). */
export function randomCode(alphabet, length) {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

const keys = new Map();

async function hmacKey(secret) {
  let key = keys.get(secret);
  if (!key) {
    key = await crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    if (keys.size >= 8) keys.clear();
    keys.set(secret, key);
  }
  return key;
}

export async function hmac(secret, message) {
  return new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), utf8(message)));
}

export const hmacB64u = async (secret, message) => b64u(await hmac(secret, message));

/** Constant-time check that `signature` (bytes) is the HMAC of `message`. */
export async function hmacVerify(secret, message, signature) {
  return crypto.subtle.verify('HMAC', await hmacKey(secret), signature, utf8(message));
}

export async function sha256B64u(text) {
  return b64u(await crypto.subtle.digest('SHA-256', utf8(text)));
}
