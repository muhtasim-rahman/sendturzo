/*
 * Purpose: the rules of a send link: its code, its fields and their limits, its state (ready, expired, paused, stopped), and the two
 *   shapes it is shown in (the admin's full view and the sender's small public view).
 * Added: v1.2.0 (open time in seconds, `extend`, v1.2.1; archive status, opens-at, limits, max sends and the page note in v1.3.0)
 * Notes: stored at `lnk/<code>` with short keys (rule R8): s status a|p|x, e expiry (epoch seconds), c created, u updated, t admin label,
 *   f/fn folder id and name ('' means the default-send folder), sf a subfolder per send, ag send again, pn/pm name and message prefill,
 *   lk prefill locked, rn/rm name and message required, pw/ps passcode hash and its salt, lg link language (en or bn or '').
 *   The public view never contains the folder, the label, the passcode hash or anything about the admin. Codes are 10 characters of a
 *   31-letter alphabet without look-alikes (about 50 bits); a custom code is 1 to 128 of a-z, 0-9, `_`, `-`, and not a reserved word
 *   (v1.3.2, the owner's choice; a short code is easy to guess, the panel says so). v1.3.2: `md` most sends per device (0 = no limit),
 *   `da` the Drive account of the link's own folder, `lg` the language of the sender's page (it is no longer in the address).
 *   v1.3.3: `mh` most sends per device in one hour (10 when the field is missing, 0 = no limit), `lg` may be `auto` (the sender's own
 *   device language), `pe` the passcode sealed with TOKEN_KEY so the signed-in admin can look it up again.
 *   All limits are enforced here, never in the page. v1.2.1: how long a link stays open is sent as `ttl` (seconds, 5 minutes to 365 days,
 *   counted from now); the old whole-days `days` is still accepted and becomes a ttl. `extend` (seconds) adds time to a link that is
 *   already saved: to its end when it is still open, to now when it already ended (that is how an old link is reopened).
 *   v1.3.0: status `r` is Archived (closed for senders, kept in the admin's Archived tab until restored); `oa` opens-at (epoch seconds,
 *   0 = open now; the open time counts from it); `fs` largest file, `fc` most files, `ts` most bytes in one send (0 = the default of
 *   no size cap, 100 files, 20 GB); `ms` most sends and `sc` sends started so far (a link with `sc >= ms` is full; the count is
 *   advisory, two sends starting in the same instant may both pass); `nt` a note from the owner shown on the sender's page, and
 *   `nc` 0 when the sender may not close that note (v1.3.1; missing means they may). v1.4.0: `mm` the photo or video shown to
 *   senders (media.js); a link with a passcode only says that there is one, and gives it after the passcode (`/link/media`).
 */
import { hmacB64u, randomB64u, randomCode } from './crypto-util.js';
import { mediaView, readMediaUrl } from './media.js';

export const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const CODE_LENGTH = 10;
export const CODE_PATTERN = /^[a-z0-9_-]{1,128}$/;
export const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{6,40}$/;
export const MAX_LINKS = 200;
export const MAX_DAYS = 365;
export const DEFAULT_DAYS = 7;
export const MIN_TTL = 300;
export const MAX_TTL = MAX_DAYS * 86400;
export const DEFAULT_TTL = DEFAULT_DAYS * 86400;
export const STATUSES = ['a', 'p', 'x', 'r'];
export const DEFAULT_FILES = 100;
export const DEFAULT_TOTAL = 20 * 1024 ** 3;
export const MAX_FILES = 1000;
export const MAX_SIZE = 5 * 1024 ** 4; // 5 TiB, Drive's own limit for one file
export const MAX_SENDS = 10000;
export const DEFAULT_PER_HOUR = 10; // v1.3.3: sends per device per hour
export const LANGUAGES = ['en', 'bn', 'auto'];
export const NOTE_MAX = 300;
/** Words that are real paths of the site or would be confusing: a link may never use them as its code. */
export const RESERVED = new Set(['assets', 'privacy', 'terms', 'sendturzo', 'manifest', 'favicon', 'robots', 'sitemap', 'static', 'health', 'worker', 'support', 'contact', 'upload', 'uploads', 'public', 'private', 'secure', 'logout', 'signin', 'signup', 'webapp', 'service', 'sw-js', 'index', 'default', 'create', 'admin', 'send', 's', 'css', 'js', 'i18n', 'icons', 'vendor', 'sw', 'api', 'hub', 'app', '404']);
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

/** `stopped`, `paused`, `archived`, `expired`, `scheduled` (opens later), `full` or `ready`. What the admin chose wins over time. */
export function stateOf(link, now) {
  if (link.s === 'x') return 'stopped';
  if (link.s === 'p') return 'paused';
  if (link.s === 'r') return 'archived';
  if (link.e <= now) return 'expired';
  if (link.oa > now) return 'scheduled';
  if (link.ms > 0 && (link.sc || 0) >= link.ms) return 'full';
  return 'ready';
}

/** The limits a send is held to: the link's own, or the defaults (no file size cap, 100 files, 20 GB). */
export const limitsOf = (link) => ({ fileSize: link.fs > 0 ? link.fs : 0, files: link.fc > 0 ? link.fc : DEFAULT_FILES, total: link.ts > 0 ? link.ts : DEFAULT_TOTAL });

/** Check and shape the fields of a save request. Returns `{value}` (only the fields that were sent) or `{error}`. */
export function readLinkFields(body, now = Math.floor(Date.now() / 1000)) {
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
    if (body.language !== '' && !LANGUAGES.includes(body.language)) return { error: 'bad_request' };
    out.lg = body.language || 'en';
  }
  if ('passcode' in body) {
    if (body.passcode === null || body.passcode === '') out.passcode = null;
    else if (typeof body.passcode !== 'string' || body.passcode.length < 4 || body.passcode.length > 32 || HAS_CONTROL.test(body.passcode)) return { error: 'bad_passcode' };
    else out.passcode = body.passcode;
  }
  for (const [name, key, max] of [['maxFileSize', 'fs', MAX_SIZE], ['maxFiles', 'fc', MAX_FILES], ['maxTotal', 'ts', MAX_SIZE], ['maxSends', 'ms', MAX_SENDS], ['maxPerDevice', 'md', MAX_SENDS], ['maxPerHour', 'mh', MAX_SENDS]]) {
    if (name in body) {
      if (!Number.isInteger(body[name]) || body[name] < 0 || body[name] > max) return { error: 'bad_limit' };
      out[key] = body[name];
    }
  }
  if ('note' in body) {
    if (typeof body.note !== 'string') return { error: 'bad_request' };
    out.nt = clean(body.note, NOTE_MAX);
  }
  if ('media' in body) {
    if (typeof body.media !== 'string') return { error: 'bad_request' };
    const url = body.media.trim() ? readMediaUrl(body.media) : null;
    if (body.media.trim() && !url) return { error: 'bad_media' };
    out.media = url ? url.href : '';
  }
  if ('noteClose' in body) {
    if (typeof body.noteClose !== 'boolean') return { error: 'bad_request' };
    out.nc = body.noteClose ? 1 : 0;
  }
  if ('opensAt' in body) {
    const at = body.opensAt;
    if (!Number.isInteger(at) || at < 0 || at > now + MAX_TTL) return { error: 'bad_opens' };
    out.oa = at;
  }
  if ('folder' in body) {
    if (body.folder !== '' && body.folder !== null && !(typeof body.folder === 'string' && /^[A-Za-z0-9_-]{10,100}$/.test(body.folder))) return { error: 'bad_request' };
    out.folder = body.folder || '';
  }
  if ('account' in body) {
    if (body.account !== '' && !(typeof body.account === 'string' && ACCOUNT_PATTERN.test(body.account))) return { error: 'bad_request' };
    out.account = body.account;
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
    e: Math.max(now, fields.oa || 0) + (fields.ttl || DEFAULT_TTL),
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
    pe: '',
    mh: fields.mh ?? DEFAULT_PER_HOUR,
    lg: fields.lg || 'auto', // v1.4.1: the owner's default for a new link
    md: fields.md || 0,
    da: '',
    fs: fields.fs || 0,
    fc: fields.fc || 0,
    ts: fields.ts || 0,
    ms: fields.ms || 0,
    sc: 0,
    nt: fields.nt || '',
    nc: fields.nc ?? 1,
    oa: fields.oa || 0,
  };
}

/** The language of a link's page: 'en', 'bn' or 'auto'. Links saved before v1.3.2 with "automatic" ('') open in English. */
export const languageOf = (link) => (LANGUAGES.includes(link.lg) ? link.lg : 'en');

/** v1.3.3: links saved before the hourly limit have no field: they get the default too. */
export const perHourOf = (link) => (Number.isInteger(link.mh) ? link.mh : DEFAULT_PER_HOUR);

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
    passcodeViewable: Boolean(link.pw && link.pe), // the passcode itself is only given by /admin/links/passcode
    language: languageOf(link),
    maxPerDevice: link.md || 0,
    maxPerHour: perHourOf(link),
    account: link.da || '',
    limits: { fileSize: link.fs || 0, files: link.fc || 0, total: link.ts || 0 },
    maxSends: link.ms || 0,
    sends: link.sc || 0,
    note: link.nt || '',
    noteClose: link.nc !== 0,
    opensAt: link.oa || 0,
    media: mediaView(link.mm),
  };
}

/** What a sender's page may know. Nothing about where the files go, who made the link or what it is called. */
export function publicView(link, now, off = false) {
  const own = stateOf(link, now);
  // v1.4.1: the kill switch shows every working link as paused and leaves the link itself alone.
  const state = off && ['ready', 'scheduled', 'full'].includes(own) ? 'paused' : own;
  return {
    ok: true,
    // An archived link looks stopped to a sender: they are not told how the owner files links.
    state: state === 'archived' ? 'stopped' : state,
    expires: link.e,
    opensAt: link.oa > now ? link.oa : 0,
    // v1.3.2: the server's clock (for the countdown; a phone's own clock can be wrong) and the language of the page.
    now,
    language: languageOf(link),
    note: link.nt || '',
    noteClose: link.nc !== 0,
    limits: limitsOf(link),
    passcode: Boolean(link.pw),
    prefillName: link.pn || '',
    prefillMessage: link.pm || '',
    lock: link.lk === 1,
    requireName: link.rn === 1,
    requireMessage: link.rm === 1,
    sendAgain: link.ag !== 0,
    ...(state === 'ready' && mediaView(link.mm) ? { media: link.pw ? { locked: true } : mediaView(link.mm) } : {}),
  };
}
