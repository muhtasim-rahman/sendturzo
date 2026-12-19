/*
 * Purpose: encrypt and decrypt a secret string (the Drive refresh token) so the database never holds it in the clear.
 * Added: v1.2.0
 * Notes: AES-256-GCM through WebCrypto. The key is the SHA-256 of TOKEN_KEY (a Cloudflare secret of at least 32 characters), a fresh
 *   random 12-byte IV is made for every seal, and a `context` string (for example `drv:<account>`) is bound in as additional data, so a
 *   sealed value cannot be moved to another record. The sealed form is `v1.<iv>.<ciphertext+tag>`, all base64url. Opening a value that was
 *   changed, made with another key or bound to another context returns null; it never throws and never says why.
 */
import { b64u, b64uDecode, utf8 } from './crypto-util.js';

const VERSION = 'v1';
const keys = new Map();

async function keyFor(secret) {
  let key = keys.get(secret);
  if (!key) {
    const raw = await crypto.subtle.digest('SHA-256', utf8(`sendturzo-token-key:${secret}`));
    key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (keys.size >= 4) keys.clear();
    keys.set(secret, key);
  }
  return key;
}

export async function sealToken(secret, plain, context = '') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(context) }, await keyFor(secret), utf8(plain));
  return `${VERSION}.${b64u(iv)}.${b64u(sealed)}`;
}

/** @returns {Promise<string|null>} the plain text, or null for anything that does not open */
export async function openToken(secret, sealed, context = '') {
  try {
    const [version, ivText, bodyText, extra] = String(sealed).split('.');
    if (version !== VERSION || extra !== undefined) return null;
    const iv = b64uDecode(ivText);
    const body = b64uDecode(bodyText);
    if (!iv || iv.length !== 12 || !body || body.length < 17) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(context) }, await keyFor(secret), body);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
