/*
 * Purpose: test doubles for the Worker: a fake Google (public keys, ID tokens, OAuth token endpoint), a fake Realtime Database
 *   that follows the plain REST rules the client relies on (shallow, server timestamps, PUT/PATCH/DELETE; it REFUSES conditional
 *   headers on purpose), and a `makeWorld` that wires a complete environment, a fake clock and a request helper.
 * Added: v1.1.0 (moved to `@ Creator/worker/tests/` in v1.1.2, then to `@ Creator/tests/` in v1.2.1)
 * Notes: RSA keys are generated at test time; nothing secret is stored in this file. Not a test file itself (no `.test.`).
 */
import { makeHandler, installGlobals } from './target.mjs';
import { b64u } from '../../worker/src/crypto-util.js';
import { hashDoorPath, hashPin } from '../../worker/src/admin-secrets.js';
import { resetDbCaches } from '../../worker/src/rtdb.js';
import { resetGoogleCaches } from '../../worker/src/google-id-token.js';
import { resetMemoryLimits } from '../../worker/src/limits.js';

export const SITE = 'https://site.example';
export const DB_URL = 'https://test-default-rtdb.asia-southeast1.firebasedatabase.app';
export const CLIENT_ID = 'test-client.apps.googleusercontent.com';
export const PIN = '482916';
export const DOOR_PATH = 'Xk3pQ9vL2mTz8RbN5wYc7HdJ4sGf6AaE1uUo0iBn';
const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };

export async function makeServiceAccount() {
  const pair = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  let binary = '';
  for (const byte of der) binary += String.fromCharCode(byte);
  const label = ['PRIVATE', 'KEY'].join(' ');
  const pem = `-----BEGIN ${label}-----\n${btoa(binary).match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
  return JSON.stringify({ client_email: 'worker@test.iam.example', private_key: pem });
}

/* ---------- fake Google ---------- */

export class FakeGoogle {
  constructor() {
    this.kid = 'kid-1';
    this.certFetches = 0;
    this.tokenFetches = 0;
  }

  async init() {
    this.pair = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
    this.jwk = { ...(await crypto.subtle.exportKey('jwk', this.pair.publicKey)), kid: this.kid, alg: 'RS256', use: 'sig' };
    return this;
  }

  async rotate(kid) {
    this.kid = kid;
    await this.init();
  }

  certsResponse() {
    this.certFetches++;
    return new Response(JSON.stringify({ keys: [this.jwk] }), { headers: { 'Cache-Control': 'public, max-age=3600', 'Content-Type': 'application/json' } });
  }

  /** A signed ID token. Any claim can be overridden; `header` and `signWith` let tests forge. */
  async idToken(claims = {}, { header = {}, signWith } = {}) {
    const now = claims.now ?? Math.floor(Date.now() / 1000);
    const payload = {
      iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '100000000000000000001', email: 'owner@example.com', email_verified: true,
      name: 'Owner One', iat: now - 5, exp: now + 3300, nonce: 'n', ...claims,
    };
    delete payload.now;
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: this.kid, ...header }));
    const body = b64u(JSON.stringify(payload));
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', (signWith || this.pair.privateKey), new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64u(signature)}`;
  }
}

/* ---------- fake Realtime Database ---------- */

export class FakeRtdb {
  constructor() {
    this.data = {};
    this.requests = 0;
    this.writes = 0;
    this.log = [];
    this.ticks = 0;
    this.failNext = null; // { method, prefix, status } makes the next matching call fail once
  }

  /** The database's own clock for `{".sv": "timestamp"}`: strictly increasing, like commit order. */
  serverTime() {
    return 1_800_000_000_000 + ++this.ticks;
  }

  getAt(path) {
    let node = this.data;
    for (const part of path.split('/').filter(Boolean)) {
      if (node === null || typeof node !== 'object' || !(part in node)) return null;
      node = node[part];
    }
    return node === undefined ? null : node;
  }

  setAt(path, value) {
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) {
      this.data = value === null ? {} : value;
      return;
    }
    let node = this.data;
    const trail = [];
    for (const part of parts.slice(0, -1)) {
      if (node[part] === null || typeof node[part] !== 'object') node[part] = {};
      trail.push([node, part]);
      node = node[part];
    }
    const last = parts.at(-1);
    if (value === null) delete node[last];
    else node[last] = JSON.parse(JSON.stringify(value));
    for (let i = trail.length - 1; i >= 0; i--) {
      const [parent, key] = trail[i];
      if (Object.keys(parent[key]).length === 0) delete parent[key];
    }
  }

  /** Behaves like the REST API for the plain calls the Worker uses. Anything else is refused, so a change that starts using
   *  conditional writes (ETag, if-match) fails the tests instead of failing on the live database. */
  async handle(url, init = {}) {
    this.requests++;
    for (let i = 0; i < this.requests % 4; i++) await new Promise((resolve) => setImmediate(resolve)); // shake up the order of parallel calls
    const method = init.method || 'GET';
    const headers = new Headers(init.headers || {});
    if (headers.get('Authorization') !== 'Bearer fake-access-token') return new Response('{"error":"Permission denied"}', { status: 401 });
    if (headers.has('if-match') || headers.has('x-firebase-etag')) return new Response('{"error":"conditional requests are not used by this Worker"}', { status: 400 });
    const parsed = new URL(url);
    for (const key of parsed.searchParams.keys()) if (!['shallow', 'print'].includes(key)) return new Response('{"error":"unexpected query"}', { status: 400 });
    const path = decodeURIComponent(parsed.pathname.replace(/^\//, '').replace(/\.json$/, ''));
    this.log.push(`${method} ${path}`);
    if (this.failNext && this.failNext.method === method && path.startsWith(this.failNext.prefix)) {
      const { status } = this.failNext;
      this.failNext = null;
      return new Response('{"error":"injected"}', { status });
    }

    if (method === 'GET') {
      let value = this.getAt(path);
      if (parsed.searchParams.get('shallow') === 'true' && value && typeof value === 'object') value = Object.fromEntries(Object.keys(value).map((k) => [k, true]));
      return new Response(JSON.stringify(value), { status: 200 });
    }
    this.writes++;
    const silent = parsed.searchParams.get('print') === 'silent';
    const resolve = (value) => (value && typeof value === 'object' && value['.sv'] === 'timestamp' ? this.serverTime() : value);
    if (method === 'PUT') this.setAt(path, resolve(JSON.parse(init.body)));
    else if (method === 'PATCH') for (const [k, v] of Object.entries(JSON.parse(init.body))) this.setAt(`${path}/${k}`, resolve(v));
    else if (method === 'DELETE') this.setAt(path, null);
    else return new Response('{}', { status: 405 });
    return silent ? new Response(null, { status: 204 }) : new Response('null', { status: 200 });
  }
}

/* ---------- the whole world ---------- */

export async function makeWorld({ without = [], overrides = {} } = {}) {
  resetDbCaches();
  resetGoogleCaches();
  resetMemoryLimits();
  const google = await new FakeGoogle().init();
  const rtdb = new FakeRtdb();
  const world = { google, rtdb, now: 1_800_000_000, calls: [] };
  const pepper = 'pepper-value-for-tests-0123456789';
  world.env = {
    PUBLIC_SITE: SITE,
    DB_URL,
    FIREBASE_SERVICE_ACCOUNT: await makeServiceAccount(),
    GOOGLE_CLIENT_ID: CLIENT_ID,
    SESSION_KEY: 'session-key-for-tests-0123456789-abcdefghij',
    PIN_PEPPER: pepper,
    ADMIN_PIN_HASH: await hashPin(pepper, PIN),
    ADMIN_PATH_HASH: await hashDoorPath(pepper, DOOR_PATH),
    ...overrides,
  };
  for (const name of without) delete world.env[name];

  world.hooks = []; // extra fake services (Google Drive, v1.2.0): a hook returns a Response or null
  world.fetchFn = async (url, init) => {
    const target = String(url);
    world.calls.push(target);
    for (const hook of world.hooks) {
      const answer = await hook(target, init);
      if (answer) return answer;
    }
    if (target.startsWith(DB_URL)) return rtdb.handle(target, init);
    if (target === 'https://oauth2.googleapis.com/token') {
      google.tokenFetches++;
      return new Response(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }), { status: 200 });
    }
    if (target === 'https://www.googleapis.com/oauth2/v3/certs') return google.certsResponse();
    return new Response('unexpected', { status: 599 });
  };
  world.deps = { fetchFn: world.fetchFn, nowSec: () => world.now };
  const handle = await makeHandler();
  world.handle = (request) => handle(request, world.env, world.deps); // used by the screen run of the site modules
  installGlobals(world);

  /** Send a request to the Worker. Defaults: POST JSON from the site origin. */
  // v1.4.1: `call` behaves like the panel: when a sensitive action asks for the PIN it gives it once and tries again
  // (`step: false` shows the bare answer). And it is as strict as the real Worker: 50 outgoing calls per request.
  const stepped = new Map();
  world.subrequests = 0;
  const send = async (path, { method = 'POST', body, bearer, origin = SITE, ip = '203.0.113.7', type = 'application/json', cf, raw, ua } = {}) => {
    const headers = { 'CF-Connecting-IP': ip };
    if (ua) headers['User-Agent'] = ua;
    if (origin) headers.Origin = origin;
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    if (type) headers['Content-Type'] = type;
    const request = new Request(`https://worker.example${path}`, { method, headers, body: method === 'GET' ? undefined : (raw ?? JSON.stringify(body ?? {})) });
    if (cf) Object.defineProperty(request, 'cf', { value: cf });
    let used = 0;
    const inner = world.deps.fetchFn;
    const res = await handle(request, world.env, {
      ...world.deps,
      fetchFn: (...args) => {
        world.subrequests = ++used;
        if (used > 50) return Promise.reject(new Error('Too many subrequests.'));
        return inner(...args);
      },
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { status: res.status, body: parsed, text, headers: res.headers };
  };
  world.call = async (path, options = {}) => {
    const { step = true, ...rest } = options;
    const bearer = (step && stepped.get(rest.bearer)) || rest.bearer;
    let res = await send(path, { ...rest, bearer });
    if (step && res.status === 403 && res.body?.error === 'pin_required') {
      const up = await send('/admin/stepup', { bearer, body: { pin: PIN }, ip: rest.ip });
      if (up.status === 200) {
        stepped.set(rest.bearer, up.body.session);
        res = await send(path, { ...rest, bearer: up.body.session });
      }
    }
    return res;
  };

  /** Open the door with the right path. Returns the door response body. */
  world.openDoor = async (options = {}) => (await world.call('/door', { body: { p: DOOR_PATH }, ...options })).body;

  /** Door + Google sign-in. Returns the `/admin/login` response. */
  world.signIn = async ({ sub = '100000000000000000001', email = 'owner@example.com', name = 'Owner One', invite, ip, claims = {} } = {}) => {
    const door = await world.openDoor({ ip });
    const credential = await google.idToken({ now: world.now, sub, email, name, nonce: door.nonce, ...claims });
    const res = await world.call('/admin/login', { body: { ticket: door.ticket, credential, ...(invite ? { invite } : {}) }, ip });
    return { ...res, door };
  };

  /** Full sign-in including the PIN. Returns the `/admin/pin` response. */
  world.unlock = async (options = {}) => {
    const login = await world.signIn(options);
    if (login.status !== 200) return login;
    return world.call('/admin/pin', { body: { pre: login.body.pre, pin: options.pin || PIN, ...(options.remember ? { remember: true } : {}) }, ip: options.ip, ua: options.ua });
  };
  return world;
}
