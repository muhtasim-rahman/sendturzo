/*
 * Purpose: invite codes for new admins: alphabet, normalising what a person types, the database key and the display form.
 * Added: v1.1.0
 * Notes: 12 characters from a 32-letter alphabet without look-alikes (no 0, O, 1, I), about 60 bits. The database holds only
 *   a keyed hash of the code (`inv/<hash>`), so a leaked database does not leak usable invites.
 */
import { hmacB64u } from './crypto-util.js';

export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITE_LENGTH = 12;

/** Upper-case, drop spaces and dashes. Returns the clean code, or null when it cannot be a valid code. */
export function normalizeInvite(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const clean = value.toUpperCase().replace(/[\s-]/g, '');
  return new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_LENGTH}}$`).test(clean) ? clean : null;
}

export const formatInvite = (code) => code.match(/.{1,4}/g).join('-');

export async function inviteKey(secret, code) {
  return (await hmacB64u(secret, `inv:${code}`)).slice(0, 22);
}
