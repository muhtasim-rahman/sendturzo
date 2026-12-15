/*
 * Purpose: constant-time comparison of secrets (keys, tokens, hashes).
 * Added: v1.0.0
 * Notes: both values are hashed with SHA-256 first, so the loop always runs over 32 bytes whatever the input lengths
 *   are (rule R3). Used by the spike key check now; PIN and token checks reuse it from v1.1.
 */
export async function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false;
  const encoder = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}
