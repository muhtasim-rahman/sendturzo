/*
 * Purpose: standard Web Push from the Worker: the site's VAPID key, the RFC 8291 encryption of one message and its delivery to
 *   every device an admin switched notifications on for (`adm/<sub>/push/<id>` = {e: endpoint, p: p256dh, a: auth}).
 * Added: v1.4.1
 * Notes: no setup is needed: without the optional variables VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY the Worker makes a key pair on
 *   first use and keeps the private half sealed with TOKEN_KEY (`cfg/vapid`). Only the push services of browsers are accepted as
 *   endpoints. A device the service no longer knows (404, 410) is forgotten. A failed notification never fails a request.
 */
import { openToken, sealToken } from './token-crypto.js';
import { HttpError } from './respond.js';
import { log } from './log.js';
import { b64u, b64uDecode } from './crypto-util.js';

const MAX_DEVICES = 10;
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /^web\.push\.apple\.com$/];
const text = new TextEncoder();

const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

export function validEndpoint(url) {
  if (typeof url !== 'string' || url.length > 600) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some((host) => host.test(u.hostname));
  } catch {
    return false;
  }
}

export async function vapidKeys(env, db) {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { pub: env.VAPID_PUBLIC_KEY.trim(), priv: env.VAPID_PRIVATE_KEY.trim() };
  if (String(env.TOKEN_KEY || '').length < 32) throw new HttpError(409, 'push_not_ready');
  const stored = await db.get('cfg/vapid');
  if (stored?.pub && stored.priv) {
    const priv = await openToken(env.TOKEN_KEY, stored.priv, 'vapid');
    if (priv) return { pub: stored.pub, priv };
  }
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = b64u(await crypto.subtle.exportKey('raw', pair.publicKey));
  const priv = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
  await db.put('cfg/vapid', { pub, priv: await sealToken(env.TOKEN_KEY, priv, 'vapid') });
  return { pub, priv };
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** The `aes128gcm` body of one message for one subscription (RFC 8291, a single record). */
export async function encryptMessage(subscription, message) {
  const uaPublic = b64uDecode(subscription.p);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const own = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ownPublic = new Uint8Array(await crypto.subtle.exportKey('raw', own.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, own.privateKey, 256));
  const ikm = await hkdf(b64uDecode(subscription.a), shared, join(text.encode('WebPush: info\0'), uaPublic, ownPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(text.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ownPublic.length]), ownPublic, sealed);
}

async function authHeader(keys, endpoint, subject, now) {
  const raw = b64uDecode(keys.pub);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: keys.priv, x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (value) => b64u(text.encode(JSON.stringify(value)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: now + 43200, sub: subject })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(body));
  return `vapid t=${body}.${b64u(signature)}, k=${keys.pub}`;
}

async function deliver(ctx, keys, sub, message) {
  if (!validEndpoint(sub.e)) return 410;
  try {
    const res = await ctx.fetchFn(sub.e, {
      method: 'POST',
      headers: { Authorization: await authHeader(keys, sub.e, String(ctx.env.PUBLIC_SITE).split(',')[0].trim(), ctx.nowSec()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
      body: await encryptMessage(sub, message),
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    return res.status;
  } catch {
    return 0;
  }
}

/** Send `{title, body, url, tag}` to every subscribed device, or only to `only` (`{sub, id}`). @returns {Promise<number>} delivered */
export async function notify(ctx, message, only = null) {
  try {
    const db = ctx.db();
    const admins = (await db.get('adm')) || {};
    const targets = [];
    for (const [sub, record] of Object.entries(admins)) {
      for (const [id, value] of Object.entries(record?.push || {})) if (value?.e && (!only || (only.sub === sub && only.id === id))) targets.push({ sub, id, value });
    }
    if (!targets.length) return 0;
    const keys = await vapidKeys(ctx.env, db);
    let delivered = 0;
    await Promise.all(
      targets.slice(0, MAX_DEVICES).map(async ({ sub, id, value }) => {
        const status = await deliver(ctx, keys, value, JSON.stringify(message));
        if (status === 404 || status === 410) await db.remove(`adm/${sub}/push/${id}`);
        else if (status >= 200 && status < 300) delivered++;
        else log('warn', 'push_refused', { status });
      }),
    );
    return delivered;
  } catch {
    log('warn', 'push_failed', {});
    return 0;
  }
}

/** A failed sign-in or a PIN lock: at most one notification in ten minutes, so nobody can flood the phone. */
export async function notifySignIn(ctx, what) {
  const db = ctx.db();
  const last = Number(await db.get('cfg/pushsign')) || 0;
  if (ctx.nowSec() - last < 600) return;
  await db.put('cfg/pushsign', ctx.nowSec());
  await notify(ctx, { title: 'Failed admin sign-in', body: what, url: '/admin/account', tag: 'signin' });
}
