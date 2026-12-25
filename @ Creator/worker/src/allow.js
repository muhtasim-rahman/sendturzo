/*
 * Purpose: the admin email allow-list: when it has entries, only those Google accounts can be or become an admin.
 * Added: v1.3.2
 * Notes: `allow/<key>` = {m: masked address, c: added}; the key is a keyed hash of the lower-case address, so the database holds no
 *   address. An empty list means "no restriction" (the invite code is the gate, as before). The optional Cloudflare variable ADMIN_EMAILS
 *   (comma separated) is always allowed: it is the way back when the list is wrong. It never restricts anything by itself.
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

export const emailKey = async (env, email) => (await counterKey(env.SESSION_KEY, 'allow', normalizeEmail(email))).slice(0, 22);

export async function envKeys(env) {
  const out = new Set();
  for (const part of String(env.ADMIN_EMAILS || '').split(/[\s,;]+/)) if (normalizeEmail(part)) out.add(await emailKey(env, part));
  return out;
}

export const allowList = async (db) => {
  const list = await db.get('allow');
  return list && typeof list === 'object' ? list : {};
};

/** May the account with this email key be an admin? `list` empty = yes. */
export async function keyAllowed(ctx, key, list = null) {
  const entries = list || (await allowList(ctx.db()));
  if (!Object.keys(entries).length) return true;
  if (!key) return false;
  return Object.hasOwn(entries, key) || (await envKeys(ctx.env)).has(key);
}
