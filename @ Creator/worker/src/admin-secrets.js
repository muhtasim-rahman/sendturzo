/*
 * Purpose: the two keyed hashes behind the admin door: the 6-digit PIN and the secret door path. Shared by the Worker
 *   and by tools/make-pin-hash.mjs, so the two can never drift apart.
 * Added: v1.1.0
 * Notes: HMAC-SHA256 keyed with the PIN_PEPPER secret, with a different label per purpose. The Worker keeps only the
 *   results (ADMIN_PIN_HASH, ADMIN_PATH_HASH). A leaked hash is useless without the pepper, and the pepper never sits
 *   next to the hashes in the database. Changing a label would invalidate every stored hash: do not.
 */
import { hmacB64u } from './crypto-util.js';

const PIN_LABEL = 'sendturzo:pin:v1:';
const DOOR_LABEL = 'sendturzo:door:v1:';

export const isValidPin = (value) => typeof value === 'string' && /^\d{6}$/.test(value);
export const isValidDoorPath = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);

export const hashPin = (pepper, pin) => hmacB64u(pepper, PIN_LABEL + pin);
export const hashDoorPath = (pepper, path) => hmacB64u(pepper, DOOR_LABEL + path);
