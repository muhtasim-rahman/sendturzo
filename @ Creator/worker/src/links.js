/*
 * Purpose: the rules of a send link: its code, its fields and their limits, its state (ready, expired, paused, stopped), and the two
 *   shapes it is shown in (the admin's full view and the sender's small public view).
 * Added: v1.2.0 (open time in seconds, `extend`, v1.2.1)
 * Notes: stored at `lnk/<code>` with short keys (rule R8): s status a|p|x, e expiry (epoch seconds), c created, u updated, t admin label,
 *   f/fn folder id and name ('' means the default-send folder), sf a subfolder per send, ag send again, pn/pm name and message prefill,
 *   lk prefill locked, rn/rm name and message required, pw/ps passcode hash and its salt, lg link language (en or bn or '').
 *   The public view never contains the folder, the label, the passcode hash or anything about the admin. Codes are 10 characters of a
 *   31-letter alphabet without look-alikes (about 50 bits); a custom code is 6 to 24 of a-z, 0-9, `_`, `-`, and not a reserved word.
 *   All limits are enforced here, never in the page. v1.2.1: how long a link stays open is sent as `ttl` (seconds, 5 minutes to 365 days,
 *   counted from now); the old whole-days `days` is still accepted and becomes a ttl. `extend` (seconds) adds time to a link that is
 *   already saved: to its end when it is still open, to now when it already ended (that is how an old link is reopened).
 */
import { hmacB64u, randomB64u, randomCode } from './crypto-util.js';

export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LENGTH = 10;
export const CODE_PATTERN = /^[a-z0-9_-]{6,24}$/;
export const MAX_LINKS = 200;
export const MAX_DAYS = 365;
export const DEFAULT_DAYS = 7;
export const MIN_TTL = 300;
export const MAX_TTL = MAX_DAYS * 86400;
export const DEFAULT_TTL = DEFAULT_DAYS * 86400;
export const STATUSES = ['a', 'p', 'x'];
/** Words that are real paths of the site or would be confusing: a link may never use them as its code. */
export const RESERVED = new Set(['assets', 'privacy', 'terms', 'sendturzo', 'manifest', 'favicon', 'robots', 'sitemap', 'static', 'health', 'worker', 'support', 'contact', 'upload', 'uploads', 'public', 'private', 'secure', 'logout', 'signin', 'signup', 'webapp', 'service', 'sw-js', 'index', 'default', 'create']);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f]/; // a separate pattern for .test(): a global one remembers its last position

export const newCode = () => randomCode(CODE_ALPHABET, CODE_LENGTH);

/** @returns {'shape'|'reserved'|null} why a custom code is not allowed, or null when it is */
export function codeProblem(code) {
  if (typeof code !== 'string' || !CODE_PATTERN.test(code) || /^[-_]|[-_]$/.test(code)) return 'shape';
  return RESERVED.has(code) ? 'reserved' : null;
}

const clean = (value, max) => (typeof value === 'string' ? [...value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('') : '');
const flag = (value, fallback) => (typeof value === 'boolean' ? (value ? 1 : 0) : fallback);

/** `ready`, `expired`, `paused` or `stopped`. Stopped and paused win over expired so the admin sees what they chose. */
export function stateOf(link, now) {
  if (link.s === 'x') return 'stopped';
  if (link.s === 'p') return 'paused';
  return link.e > now ? 'ready' : 'expired';
}

/** Check and shape the fields of a save request. Returns `{value}` (only the fields that were sent) or `{error}`. */
export function readLinkFields(body) {
  const out = {};
  if ('label' in body) {
    if (typeof body.label !== 'string') return { error: 'bad_request' };
    out.t = clean(body.label, 40);
  }
  const timeFields = ['days', 'ttl', 'extend'].filter((name) => name in body);
  if (timeFields.length > 1) return { error: 'bad_request' };
  if ('days' in body) {
    if (!Number.isInteger(body.days) || body.days < 1 || body.days > MAX_DAYS) return { error: 'bad_days' };
    out.ttl = body.days * 86400;
  }
  for (const name of ['ttl', 'extend']) {
    if (name in body) {
      if (!Number.isInteger(body[name]) || body[name] < MIN_TTL || body[name] > MAX_TTL) return { error: 'bad_ttl' };
      out[name] = body[name];
    }
  }
  if ('status' in body) {
    if (!STATUSES.includes(body.status)) return { error: 'bad_request' };
    out.s = body.status;
  }
  for (const [name, key] of [['subfolder', 'sf'], ['sendAgain', 'ag'], ['lock', 'lk'], ['requireName', 'rn'], ['requireMessage', 'rm']]) {
    if (name in body) {
      if (typeof body[name] !== 'boolean') return { error: 'bad_request' };
      out[key] = body[name] ? 1 : 0;
    }
  }
  for (const [name, key, max] of [['prefillName', 'pn', 60], ['prefillMessage', 'pm', 200]]) {
    if (name in body) {
      if (typeof body[name] !== 'string') return { error: 'bad_request' };
      out[key] = clean(body[name], max);
    }
  }
  if ('language' in body) {
    if (!['', 'en', 'bn'].includes(body.language)) return { error: 'bad_request' };
    out.lg = body.language;
  }
  if ('passcode' in body) {
    if (body.passcode === null || body.passcode === '') out.passcode = null;
    else if (typeof body.passcode !== 'string' || body.passcode.length < 4 || body.passcode.length > 32 || HAS_CONTROL.test(body.passcode)) return { error: 'bad_passcode' };
    else out.passcode = body.passcode;
  }
  if ('folder' in body) {
    if (body.folder !== '' && body.folder !== null && !(typeof body.folder === 'string' && /^[A-Za-z0-9_-]{10,100}$/.test(body.folder))) return { error: 'bad_request' };
    out.folder = body.folder || '';
  }
  return { value: out };
}

/** Passcodes are stored as a keyed hash with a per-link salt, so the same passcode on two links looks different. */
export async function hashPasscode(pepper, salt, passcode) {
  return (await hmacB64u(pepper, `link-pw:${salt}:${passcode}`)).slice(0, 22);
}

export const newSalt = () => randomB64u(9);

/** A new record from the checked fields. `now` is epoch seconds. */
export function freshLink(fields, now) {
  return {
    s: fields.s || 'a',
    e: now + (fields.ttl || DEFAULT_TTL),
    c: now,
    u: now,
    t: fields.t || '',
    f: '',
    fn: '',
    sf: fields.sf ?? 1,
    ag: fields.ag ?? 1,
    pn: fields.pn || '',
    pm: fields.pm || '',
    lk: fields.lk ?? 0,
    rn: fields.rn ?? 0,
    rm: fields.rm ?? 0,
    pw: '',
    ps: '',
    lg: fields.lg || '',
  };
}

/** What the admin sees for one link. */
export function adminView(code, link, now) {
  return {
    code,
    state: stateOf(link, now),
    status: link.s,
    expires: link.e,
    created: link.c,
    label: link.t || '',
    folder: link.f ? { id: link.f, name: link.fn || '' } : null,
    subfolder: link.sf !== 0,
    sendAgain: link.ag !== 0,
    prefillName: link.pn || '',
    prefillMessage: link.pm || '',
    lock: link.lk === 1,
    requireName: link.rn === 1,
    requireMessage: link.rm === 1,
    passcode: Boolean(link.pw),
    language: link.lg || '',
  };
}

/** What a sender's page may know. Nothing about where the files go, who made the link or what it is called. */
export function publicView(link, now) {
  return {
    ok: true,
    state: stateOf(link, now),
    expires: link.e,
    passcode: Boolean(link.pw),
    prefillName: link.pn || '',
    prefillMessage: link.pm || '',
    lock: link.lk === 1,
    requireName: link.rn === 1,
    requireMessage: link.rm === 1,
    sendAgain: link.ag !== 0,
  };
}
