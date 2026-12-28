/*
 * Purpose: the pure helpers behind a sender's send: cleaning the name and the file name, the name of the send's Drive folder, what is
 *   kept about the sender's connection and device, the limit checks, and the one-line mime type.
 * Added: v1.3.0
 * Notes: no database or network here, so every rule is tested alone (tests/sends.test.mjs). What is kept about a sender is exactly the list in
 *   docs/PRIVACY-RULES.md section 3: the name and message typed, the IP address, country / region / city / network name / time zone from
 *   Cloudflare, and platform / screen size / languages / time zone / connection type from the page. The user agent comes from the request
 *   header. Everything is cut to a small length first, so a page cannot fill the database with one field.
 */
const SPACES = /\s+/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** Text typed by a person: control and direction-override characters out, spaces folded, cut to `max` characters. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return [...value.replace(CONTROL, ' ').replace(SPACES, ' ').trim()].slice(0, max).join('');
}

/** A file name for Drive: no control characters and no slashes, at most 200 characters, never empty or only dots. */
export function cleanFileName(value) {
  const name = cleanText(String(value ?? '').replace(/[\\/]+/g, '_'), 200);
  return name === '' || /^\.+$/.test(name) ? 'file' : name;
}

/** A mime type in the plain `type/subtype` form, or `application/octet-stream`. */
export const cleanMime = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,60}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,80}$/.test(value) ? value.toLowerCase() : 'application/octet-stream');

/** The part of a folder name made from the sender's name: letters, digits and the few marks Drive folders may carry here, at most 30 characters. */
export function senderLabel(name) {
  const text = cleanText(String(name ?? '').replace(/[^\p{L}\p{M}\p{N} _.,()&-]/gu, ' '), 30).replace(/^[^\p{L}\p{M}\p{N}]+/u, '');
  return text === '' ? 'Sender' : text;
}

/** `2026-12-21_1530` in the owner's time zone (an IANA name such as Asia/Dhaka; anything unusable falls back to UTC). */
export function stamp(nowSec, timeZone) {
  const parts = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowSec * 1000));
  let list;
  try {
    list = parts(timeZone || 'UTC');
  } catch {
    list = parts('UTC');
  }
  const at = (type) => list.find((p) => p.type === type)?.value ?? '00';
  return `${at('year')}-${at('month')}-${at('day')}_${at('hour')}${at('minute')}`;
}

/** The name of the folder made for one send: `<Name>_<date>_<time>`; `n` (2, 3, ...) is added when that name is already taken. */
export const sendFolderName = (name, nowSec, timeZone, n = 1) => `${senderLabel(name)}_${stamp(nowSec, timeZone)}${n > 1 ? `_${n}` : ''}`;

const short = (value, max) => (typeof value === 'string' ? cleanText(value, max) : '');
const dimension = (value) => (Number.isInteger(value) && value >= 0 && value <= 20000 ? value : 0);

/** What the page may say about the device. Unknown fields are dropped, known ones are cut short. */
export function cleanDevice(input) {
  const d = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const languages = Array.isArray(d.ln) ? d.ln.filter((x) => typeof x === 'string').slice(0, 6).map((x) => cleanText(x, 16)).join(',') : '';
  return { pl: short(d.pl, 40), sw: dimension(d.sw), sh: dimension(d.sh), ln: languages.slice(0, 80), tz: short(d.tz, 60), cn: short(d.cn, 16) };
}

/** Country, region, city, network name and time zone that Cloudflare gives the Worker. No coordinates, no postal code. */
export function cleanGeo(cf) {
  const c = cf && typeof cf === 'object' ? cf : {};
  return { c: short(c.country, 2).toUpperCase(), r: short(c.region, 60), y: short(c.city, 60), o: short(c.asOrganization, 80), z: short(c.timezone, 60) };
}

/**
 * Is one more file allowed? `done` is what the send already holds (files not abandoned, and their bytes).
 * @returns {null | 'too_large' | 'too_many_files' | 'too_big_total' | 'bad_size'}
 */
export function fileProblem(size, done, limits) {
  if (!Number.isInteger(size) || size < 1) return 'bad_size';
  if (limits.fileSize > 0 && size > limits.fileSize) return 'too_large';
  if (done.files + 1 > limits.files) return 'too_many_files';
  if (done.bytes + size > limits.total) return 'too_big_total';
  return null;
}

/** Files and bytes already counted in a send record (`f` children), not counting the ones given up (`st` 3). */
export function tally(send) {
  let files = 0;
  let bytes = 0;
  for (const f of Object.values((send && send.f) || {})) {
    if (!f || typeof f !== 'object' || f.st === 3) continue;
    files++;
    bytes += Number(f.s) || 0;
  }
  return { files, bytes };
}

/**
 * v1.3.3: how many sends a device started in the last hour (`times` = the stored start times), and when the next one is free when it is
 * at `max`. @returns {{used: number, again: number}} `again` is 0 while the device may still send
 */
export function hourUse(times, now, max) {
  const recent = Object.values(times || {}).filter((t) => Number.isInteger(t) && t > now - 3600).sort((a, b) => a - b);
  return { used: recent.length, again: max > 0 && recent.length >= max ? recent[recent.length - max] + 3600 : 0 };
}

/** v1.3.2: the day (`2026-12-24`) in the owner's time zone, the key of every statistic. */
export const dayOf = (nowSec, timeZone) => stamp(nowSec, timeZone).slice(0, 10);
