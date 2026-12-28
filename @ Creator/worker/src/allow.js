/*
 * Purpose: the admin email allow-list: when it has entries, only those Google accounts can be or become an admin.
 * Added: v1.3.2 (on/off switch and the Gmail spelling rule in v1.3.3)
 * Notes: `allow/<key>` = {m: masked address, c: added}; the key is a keyed hash of the lower-case address, so the database holds no
 *   address. v1.3.3: `cfg/allow.on` is the switch. Off (or an empty list) means "no restriction": the invite code is the gate, and the
 *   entries stay saved. Without that value a non-empty list counts as on, so an older list keeps working. Gmail ignores dots and
 *   "+tag", so both spellings are one account; an entry saved before v1.3.3 under the exact spelling still matches that spelling.
 *   The optional Cloudflare variable ADMIN_EMAILS (comma separated) is always allowed: it is the way back when the list is wrong. It
 *   never restricts anything by itself. Being on the list never makes anyone an admin: a new person still needs an invite code.
 */
import { counterKey } from './limits.js';

export const MAX_ALLOWED = 20;
const SHAPE = /^[^\s@<>,;"']{1,64}@[^\s@<>,;"']{1,190}\.[^\s@<>,;"'.]{2,24}$/;

export function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && SHAPE.test(email) ? email : '';
}

/** `mu***n@gmail.com`: the owner can tell two entries apart, the database still holds no address. */
export function maskAllowed(email) {
  const [local, domain] = String(email).split('@');
  const chars = [...local];
  const head = chars.slice(0, chars.length > 3 ? 2 : 1).join('');
  const tail = chars.length > 3 ? chars[chars.length - 1] : '';
  return `${head}***${tail}@${domain}`;
}

/** v1.3.3: Gmail ignores dots and "+tag" in the part before the @, so both spellings name one account. */
export function canonicalEmail(value) {
  const email = normalizeEmail(value);
  if (!email) return '';
  const [local, domain] = email.split('@');
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return email;
  const clean = local.split('+')[0].replace(/\./g, '');
  return clean ? `${clean}@gmail.com` : email;
}

const keyOf = async (env, email) => (await counterKey(env.SESSION_KEY, 'allow', email)).slice(0, 22);

/** The key new entries are stored under. */
export const emailKey = (env, email) => keyOf(env, canonicalEmail(email));

/** Every key an address may be stored under: the Gmail-neutral one first, then the exact one used before v1.3.3. */
export async function emailKeys(env, email) {
  const exact = normalizeEmail(email);
  if (!exact) return [];
  return [...new Set([await keyOf(env, canonicalEmail(exact)), await keyOf(env, exact)])];
}

/** The keys kept with an admin record or a sign-in proof (`eh`, and `ex` when the exact spelling differs). */
export const keysOf = (holder) => [holder?.eh, holder?.ex].filter((key) => typeof key === 'string' && key);

export async function envKeys(env) {
  const out = new Set();
  for (const part of String(env.ADMIN_EMAILS || '').split(/[\s,;]+/)) for (const key of await emailKeys(env, part)) out.add(key);
  return out;
}

/** How many addresses ADMIN_EMAILS names. */
export const envCount = (env) => new Set(String(env.ADMIN_EMAILS || '').split(/[\s,;]+/).map(canonicalEmail).filter(Boolean)).size;

/** The entries and whether the list is being enforced. */
export async function allowState(db) {
  const [entries, flag] = await Promise.all([db.get('allow'), db.get('cfg/allow')]);
  const list = entries && typeof entries === 'object' ? entries : {};
  const filled = Object.keys(list).length > 0;
  return { list, on: filled && (flag && typeof flag.on === 'boolean' ? flag.on : true) };
}

/** May an account with these email keys be an admin? The switch off (or an empty list) = yes. */
export async function keyAllowed(ctx, keys) {
  const { list, on } = await allowState(ctx.db());
  if (!on) return true;
  const mine = [].concat(keys).filter(Boolean);
  if (mine.some((key) => Object.hasOwn(list, key))) return true;
  const env = await envKeys(ctx.env);
  return mine.some((key) => env.has(key));
}
