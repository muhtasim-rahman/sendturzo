/*
 * Purpose: the routes anyone may call: GET /health, GET /hello (country hint for the language) and POST /door
 *   (is this long path the secret admin door?).
 * Added: v1.0.0 (hello and door added in v1.1.0, door outcomes logged in v1.1.2)
 * Notes: /door answers exactly like an unknown route (404 not_found) unless the path is right, and counts wrong guesses
 *   per IP in the database. On success it returns a short-lived signed ticket, a nonce for Google sign-in and the public
 *   Google client id (so the id lives only in a Cloudflare variable, D-17). It never says which part of a check failed.
 */
import { VERSION } from './version.js';
import { readJson } from './body.js';
import { sameSecret } from './secret-compare.js';
import { hashDoorPath, isValidDoorPath } from './admin-secrets.js';
import { randomB64u } from './crypto-util.js';
import { signToken } from './tokens.js';
import { POLICY } from './admin-policy.js';
import { adminOnly } from './admin-auth.js';
import { addHit, counterKey, memoryHit, peekWindow } from './limits.js';
import { missing, tooMany } from './respond.js';
import { log } from './log.js';

async function health() {
  return { ok: true, name: 'sendturzo', version: VERSION };
}

async function hello(ctx) {
  const burst = memoryHit('hello', ctx.ip, POLICY.burst.hello, 60, ctx.nowSec());
  if (!burst.allowed) throw tooMany(burst.retryAfter);
  const country = String((ctx.request.cf && ctx.request.cf.country) || '').toUpperCase();
  return { ok: true, country: /^[A-Z]{2}$/.test(country) ? country : null };
}

async function door(ctx) {
  const { env } = ctx;
  const now = ctx.nowSec();
  const burst = memoryHit('door', ctx.ip, POLICY.burst.door, 60, now);
  if (!burst.allowed) throw tooMany(burst.retryAfter);

  const body = await readJson(ctx.request, 512);
  if (!body || !isValidDoorPath(body.p)) {
    log('info', 'door', { reason: 'bad_shape' });
    throw missing();
  }

  const db = ctx.db();
  const key = await counterKey(env.SESSION_KEY, 'door', ctx.ip);
  const state = await peekWindow(db, key, POLICY.doorFails, now);
  if (state.blocked) {
    log('info', 'door', { reason: 'blocked' });
    throw tooMany(state.retryAfter);
  }

  const given = await hashDoorPath(env.PIN_PEPPER, body.p);
  if (!(await sameSecret(given, env.ADMIN_PATH_HASH))) {
    await addHit(db, key, POLICY.doorFails, now);
    log('info', 'door', { reason: 'wrong_path' }); // the Cloudflare log can now tell a wrong path from a broken Worker; the path itself is never logged
    throw missing();
  }
  const nonce = randomB64u(16);
  const exp = now + POLICY.doorTicketSec;
  const ticket = await signToken(env.SESSION_KEY, { k: 'door', n: nonce, iat: now, exp });
  log('info', 'door', { reason: 'opened' });
  return { ok: true, ticket, nonce, clientId: env.GOOGLE_CLIENT_ID, exp };
}

export const publicRoutes = {
  '/health': { methods: ['GET'], origin: false, run: health },
  '/hello': { methods: ['GET'], origin: false, run: hello },
  '/door': { methods: ['POST'], origin: true, run: adminOnly(door) },
};
