/*
 * Purpose: shared helpers of the admin routes: the configuration check (admin routes stay dark when a secret is missing),
 *   caller IP, masked email and cleaned name, the opaque admin handle, and requireAdmin (valid session + still whitelisted).
 * Added: v1.1.0
 * Notes: requireAdmin reads `adm/<sub>` on every call, so removing an admin or revoking sessions takes effect at once.
 *   Timestamps are epoch seconds. A session or pre token whose `iat` is not after the record's `r` (revoked at) is dead.
 */
import { hmacB64u } from './crypto-util.js';
import { verifyToken } from './tokens.js';
import { log } from './log.js';
import { HttpError, missing, unauthorized } from './respond.js';

export const SUB_PATTERN = /^\d{5,30}$/;
const REQUIRED = ['SESSION_KEY', 'PIN_PEPPER', 'ADMIN_PIN_HASH', 'ADMIN_PATH_HASH', 'GOOGLE_CLIENT_ID', 'DB_URL', 'FIREBASE_SERVICE_ACCOUNT'];

/** Names of the variables that are missing or too weak. Names only, never values. */
export function missingConfig(env) {
  const out = REQUIRED.filter((name) => typeof env[name] !== 'string' || env[name].trim() === '');
  if (typeof env.SESSION_KEY === 'string' && env.SESSION_KEY.length > 0 && env.SESSION_KEY.length < 32) out.push('SESSION_KEY too short');
  if (typeof env.PIN_PEPPER === 'string' && env.PIN_PEPPER.length > 0 && env.PIN_PEPPER.length < 16) out.push('PIN_PEPPER too short');
  return out;
}

/** Wraps an admin handler: while configuration is incomplete the route is a plain 404 (the door does not exist). */
export function adminOnly(run) {
  return async (ctx) => {
    const gaps = missingConfig(ctx.env);
    if (gaps.length) {
      for (const name of gaps) log('warn', 'admin_dark', { reason: `missing ${name}` }); // one line per variable: the log keeps strings under 80 characters
      throw missing();
    }
    return run(ctx);
  };
}

export const ipOf = (request) => (request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 64);

/** `t***@gmail.com`: enough for the owner to recognise the account, not enough to contact it. */
export function maskEmail(email) {
  if (typeof email !== 'string') return '';
  const at = email.lastIndexOf('@');
  if (at < 1) return '';
  return `${[...email.slice(0, at)][0]}***${email.slice(at)}`.slice(0, 80);
}

/** A display name with control characters removed and a length cap. */
export function cleanName(name) {
  if (typeof name !== 'string') return '';
  return [...name.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, 60).join('');
}

/** v1.3.3: a Google profile photo address, or '' for anything else: the panel's CSP allows only Google's picture host. */
export function cleanPhoto(url) {
  return typeof url === 'string' && url.length <= 300 && /^https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_\-=/.]+$/.test(url) ? url : '';
}

/** Opaque handle for an admin, safe to show the page: the real Google account id never leaves the Worker. */
export async function adminHandle(secret, sub) {
  return (await hmacB64u(secret, `hid:${sub}`)).slice(0, 16);
}

export function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

/** The signed-in admin behind a session token, or throws 401. */
export async function requireAdmin(ctx) {
  const payload = await verifyToken(ctx.env.SESSION_KEY, bearer(ctx.request), 'ses', ctx.nowSec());
  if (!payload || !SUB_PATTERN.test(String(payload.sub))) throw unauthorized();
  const record = await ctx.db().get(`adm/${payload.sub}`);
  if (!record || typeof record !== 'object' || (Number.isInteger(record.r) && payload.iat <= record.r)) throw unauthorized();
  return { sub: payload.sub, payload, record };
}

/** v1.4.1: a sensitive action also needs the PIN typed within the last minute (`su` in the session token, /admin/stepup). */
export async function requireStep(ctx) {
  const admin = await requireAdmin(ctx);
  requireFresh(ctx, admin);
  return admin;
}

export function requireFresh(ctx, admin) {
  if (!(admin.payload.su > ctx.nowSec())) throw new HttpError(403, 'pin_required');
}
