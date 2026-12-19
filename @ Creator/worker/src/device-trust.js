/*
 * Purpose: "remember this device" for admins: a signed device token that lets a browser come back to /admin without the secret
 *   door path and without Google, while the PIN is still asked. Issue, resolve, list, drop.
 * Added: v1.2.0
 * Notes: the token is `{k:'dev', sub, did, iat, exp}` signed with SESSION_KEY (exp = 90 days after it was made). The database holds the
 *   other half: `adm/<sub>/d/<did> = {l label, c created, u last used, e sliding expiry}`. A token is only good while that child
 *   exists, `e` is in the future, the admin is still whitelisted and the admin has not signed out everywhere (`adm/<sub>/r`).
 *   Deleting the child (or the admin) kills the device at once. A device token is NOT a session: resolving it only hands back a
 *   Google-stage proof, the PIN is still required. No IP and no raw user agent is stored, only a coarse label such as "Chrome, Windows".
 *   Plain REST only (D-34): no conditional writes.
 */
import { randomB64u } from './crypto-util.js';
import { signToken, verifyToken } from './tokens.js';
import { POLICY } from './admin-policy.js';
import { SUB_PATTERN } from './admin-auth.js';
import { isText } from './body.js';

const DID = /^[A-Za-z0-9_-]{12}$/;
export const isDeviceId = (value) => typeof value === 'string' && DID.test(value);

/** A short, coarse label from a User-Agent header: browser and system family only. Never the full string. */
export function deviceLabel(ua) {
  const text = typeof ua === 'string' ? ua.slice(0, 400) : '';
  const browser = /\bEdg(?:e|A|iOS)?\//.test(text) ? 'Edge'
    : /\bOPR\/|\bOpera\b/.test(text) ? 'Opera'
    : /SamsungBrowser\//.test(text) ? 'Samsung Internet'
    : /\bFirefox\/|\bFxiOS\//.test(text) ? 'Firefox'
    : /\bChrome\/|\bCriOS\//.test(text) ? 'Chrome'
    : /\bSafari\//.test(text) ? 'Safari'
    : 'Browser';
  const system = /\bAndroid\b/.test(text) ? 'Android'
    : /\biPhone\b|\biPad\b|\biPod\b/.test(text) ? 'iOS'
    : /\bWindows\b/.test(text) ? 'Windows'
    : /\bMac OS X\b|\bMacintosh\b/.test(text) ? 'macOS'
    : /\bCrOS\b/.test(text) ? 'ChromeOS'
    : /\bLinux\b|\bX11\b/.test(text) ? 'Linux'
    : 'device';
  return `${browser}, ${system}`;
}

/** Which device children to delete before adding one more: expired ones, then the least recently used when over the limit. */
export function devicesToDrop(devices, now, keep = POLICY.deviceMax - 1) {
  const drop = [];
  const live = [];
  for (const [id, value] of Object.entries(devices || {})) {
    if (!value || typeof value !== 'object' || !(value.e > now)) drop.push(id);
    else live.push([id, value.u || value.c || 0]);
  }
  live.sort((a, b) => a[1] - b[1]);
  while (live.length > keep) drop.push(live.shift()[0]);
  return drop;
}

/** Remember a device for admin `sub`. @returns {Promise<{token: string, exp: number}>} */
export async function issueDevice(ctx, sub, now) {
  const db = ctx.db();
  const did = randomB64u(9);
  const exp = now + POLICY.deviceMaxSec;
  const token = await signToken(ctx.env.SESSION_KEY, { k: 'dev', sub, did, iat: now, exp });
  const label = deviceLabel(ctx.request.headers.get('User-Agent'));
  const patch = Object.fromEntries(devicesToDrop(await db.get(`adm/${sub}/d`), now).map((id) => [id, null]));
  patch[did] = { l: label, c: now, u: now, e: Math.min(now + POLICY.deviceSec, exp) };
  await db.patch(`adm/${sub}/d`, patch);
  return { token, exp };
}

/**
 * The admin behind a device token, or null (for every reason: forged, expired, removed, signed out everywhere, admin gone).
 * Also extends the sliding expiry, at most once a day.
 */
export async function resolveDevice(ctx, token, now) {
  const payload = await verifyToken(ctx.env.SESSION_KEY, token, 'dev', now);
  if (!payload || !SUB_PATTERN.test(String(payload.sub)) || !isDeviceId(payload.did)) return null;
  const db = ctx.db();
  const record = await db.get(`adm/${payload.sub}`);
  if (!record || typeof record !== 'object') return null;
  if (Number.isInteger(record.r) && payload.iat <= record.r) return null;
  const device = record.d && typeof record.d === 'object' ? record.d[payload.did] : null;
  if (!device || typeof device !== 'object' || !(device.e > now)) return null;
  if (now - (device.u || 0) >= POLICY.deviceTouchSec) {
    try {
      await db.patch(`adm/${payload.sub}/d/${payload.did}`, { u: now, e: Math.min(now + POLICY.deviceSec, payload.exp) });
    } catch {
      // The device still works; the expiry just is not extended this time.
    }
  }
  return { sub: payload.sub, did: payload.did, record };
}

/** The remembered devices of `sub`, newest use first, safe to show the admin. */
export async function listDevices(db, sub, now) {
  const all = (await db.get(`adm/${sub}/d`)) || {};
  const out = [];
  for (const [id, value] of Object.entries(all)) {
    if (!isDeviceId(id) || !value || typeof value !== 'object' || !(value.e > now)) continue;
    out.push({ id, l: isText(value.l, 0, 60) ? value.l : '', c: value.c || 0, u: value.u || 0 });
  }
  return out.sort((a, b) => b.u - a.u);
}
