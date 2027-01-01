/*
 * Purpose: tests of what v1.4.1 added to the Worker: the PIN before sensitive actions, the kill switch, the send log, the Bin in
 *   bulk, the admin log, Web Push, the timer, and the guards against guessing and abuse.
 * Added: v1.4.1
 * Notes: everything runs through the real routes against the fakes of helpers/. Push services and Turnstile are faked here; a push
 *   is decrypted with the subscriber's own key, so the encryption is checked the way a browser would.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveWorld, readyDrive } from './helpers/drive-setup.mjs';
import { PIN, SITE } from './helpers/fakes.mjs';
import { runCron } from '../worker/src/router.js';
import { validEndpoint } from '../worker/src/push.js';
import { makeVapid } from '../tools/make-vapid.mjs';

const DAY = 86400;
const DEVICE = 'device-aaaaaaaaaaaaaaaa';
const TURNSTILE = { TURNSTILE_SITE_KEY: '0x4AAAAAAAtestsitekey', TURNSTILE_SECRET: 'turnstile-secret-for-tests' };
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const un64 = (value) => new Uint8Array(Buffer.from(value, 'base64url'));

async function ready(env = {}) {
  const world = await driveWorld();
  Object.assign(world.env, env);
  await readyDrive(world);
  world.pushes = [];
  world.pushStatus = 201;
  const inner = world.deps.fetchFn;
  world.deps.fetchFn = async (url, init) => {
    const href = String(url);
    if (href.startsWith('https://fcm.googleapis.com/fcm/send/')) {
      world.pushes.push({ url: href, headers: init.headers, body: new Uint8Array(init.body) });
      return new Response(null, { status: world.pushStatus });
    }
    if (href.startsWith('https://challenges.cloudflare.com/')) {
      const ok = new URLSearchParams(init.body).get('response') === 'good';
      return new Response(JSON.stringify({ success: ok, hostname: new URL(SITE).hostname }));
    }
    return inner(url, init);
  };
  return world;
}
const make = async (world, fields = {}) => (await world.admin('/admin/links/save', { ttl: DAY, ...fields })).body.link;
const info = (world, code, extra = {}, query = '') => world.call(`/link?c=${code}${query}`, { method: 'GET', origin: null, ...extra });
const begin = (world, code, body = {}, extra = {}) => world.call('/send/start', { body: { code, name: 'Rahim', did: DEVICE, ...body }, ...extra });
async function addFile(world, token, { done = true, size = 500 } = {}) {
  const file = await world.call('/file/start', { body: { token, name: 'a.bin', size } });
  if (done) {
    const id = world.drive.complete(file.body.session);
    await world.call('/file/done', { body: { token, key: file.body.key, id } });
  }
  return file;
}
async function sendOne(world, code, options = {}) {
  const start = await begin(world, code);
  await addFile(world, start.body.token, options);
  await world.call('/send/end', { body: { token: start.body.token } });
  return start.body.token;
}
const sends = async (world, query = {}) => (await world.admin('/admin/sends', query)).body;
const actions = async (world) => (await world.admin('/admin/audit')).body.items.map((l) => l.action);

async function subscriber(id = 'one') {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { pair, auth, pub, sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, keys: { p256dh: b64(pub), auth: b64(auth) } } };
}

/** RFC 8291, the receiving side. */
async function decrypt(who, body) {
  const hkdf = async (salt, ikm, infoBytes, length) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: infoBytes }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), length * 8));
  const text = new TextEncoder();
  const salt = body.slice(0, 16);
  const serverPub = body.slice(21, 21 + body[20]);
  const serverKey = await crypto.subtle.importKey('raw', serverPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: serverKey }, who.pair.privateKey, 256));
  const ikm = await hkdf(who.auth, shared, Buffer.concat([text.encode('WebPush: info\0'), who.pub, serverPub]), 32);
  const cek = await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + body[20])));
  assert.equal(plain.at(-1), 2);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

/* ---------- the PIN before sensitive actions ---------- */

test('a sensitive action asks for the PIN; one right PIN covers a minute and does not lengthen the session', async () => {
  const world = await ready();
  await make(world, { code: 'alpha' });
  const bare = (path, body, bearer = world.owner) => world.call(path, { body, bearer, step: false });
  const sensitive = [
    ['/admin/links/delete', { code: 'alpha' }], ['/admin/links/passcode', { code: 'alpha' }], ['/admin/links/save', { orig: 'alpha', passcode: 'secret1' }],
    ['/admin/kill', { on: true }], ['/admin/invite', {}], ['/admin/invites/remove', { id: 'x'.repeat(22) }], ['/admin/allow/add', { email: 'a@b.co' }],
    ['/admin/drive/connect', {}], ['/admin/drive/disconnect', {}], ['/admin/revoke', {}], ['/admin/sends/delete', { id: '1800000000_abcdefghijkl' }],
  ];
  for (const [path, body] of sensitive) {
    const res = await bare(path, body);
    assert.deepEqual([path, res.status, res.body.error], [path, 403, 'pin_required']);
  }
  assert.ok(world.rtdb.getAt('lnk/alpha'), 'nothing happened');
  assert.equal(world.rtdb.getAt('sys/off'), null);

  assert.equal((await bare('/admin/stepup', { pin: '000000' })).body.error, 'wrong_pin');
  const up = await bare('/admin/stepup', { pin: PIN });
  assert.equal(up.status, 200);
  assert.equal(up.body.su, world.now + 60);
  assert.equal((await bare('/admin/kill', { on: true }, up.body.session)).status, 200);
  assert.equal((await bare('/admin/kill', { on: false }, up.body.session)).status, 200, 'no second PIN inside the minute');
  const refreshed = (await bare('/admin/session', {}, up.body.session)).body.session;
  world.now += 61;
  assert.equal((await bare('/admin/kill', { on: true }, up.body.session)).body.error, 'pin_required');
  assert.equal((await bare('/admin/kill', { on: true }, refreshed)).body.error, 'pin_required', 'a refresh keeps the minute, never extends it');
});

test('wrong PINs before a sensitive action are counted and locked like at sign-in', async () => {
  const world = await ready();
  let last;
  for (let i = 0; i < 5; i++) last = await world.call('/admin/stepup', { body: { pin: '111111' }, bearer: world.owner, step: false });
  assert.equal(last.status, 429);
  assert.equal((await world.call('/admin/stepup', { body: { pin: PIN }, bearer: world.owner, step: false })).status, 429);
});

/* ---------- the kill switch ---------- */

test('the kill switch pauses every link at once and gives each its own state back', async () => {
  const world = await ready();
  await make(world, { code: 'alpha' });
  await make(world, { code: 'beta' });
  await world.admin('/admin/links/status', { code: 'beta', status: 'p' });
  const running = (await begin(world, 'alpha')).body.token;

  await world.admin('/admin/kill', { on: true });
  assert.equal((await info(world, 'alpha')).body.state, 'paused');
  assert.deepEqual([(await begin(world, 'alpha')).body.error, (await begin(world, 'alpha')).body.state], ['closed', 'paused']);
  assert.equal((await world.call('/file/start', { body: { token: running, name: 'a.bin', size: 5 } })).body.state, 'paused');
  assert.equal((await world.call('/send/status', { body: { token: running } })).body.state, 'paused');
  assert.equal((await world.call('/send/end', { body: { token: running } })).status, 200, 'what arrived is still recorded');
  assert.equal(world.rtdb.getAt('lnk/alpha/s') ?? 'a', 'a', 'the link itself is untouched');

  await world.admin('/admin/kill', { on: false });
  assert.equal((await info(world, 'alpha')).body.state, 'ready');
  assert.equal((await info(world, 'beta')).body.state, 'paused', 'its own pause stays');
});

/* ---------- the send log ---------- */

test('the send log: states, filters, one send in full, and removing a record', async () => {
  const world = await ready();
  await make(world, { code: 'alpha', label: 'Photos' });
  await make(world, { code: 'beta' });
  await sendOne(world, 'alpha');
  world.now += 10;
  await sendOne(world, 'beta', { done: false });
  world.now += 10;
  const open = (await begin(world, 'alpha')).body.token;
  await addFile(world, open);
  await addFile(world, open, { done: false });

  let log = await sends(world);
  assert.equal(log.total, 3);
  assert.deepEqual(log.items.map((r) => r.status), ['running', 'failed', 'done']);
  assert.deepEqual([log.items[2].label, log.items[2].files, log.items[2].done, log.items[2].bytes], ['Photos', 1, 1, 500]);
  assert.equal((await sends(world, { status: 'done' })).total, 1);
  assert.equal((await sends(world, { code: 'alpha' })).total, 2);
  assert.equal((await sends(world, { from: world.now - 5 })).total, 1);
  assert.equal((await world.admin('/admin/sends', { status: 'nope' })).status, 400);
  assert.equal((await world.admin('/admin/sends', { code: '../adm' })).status, 400);

  const live = (await world.admin('/admin/live')).body;
  assert.deepEqual([live.running.length, live.running[0].done, live.running[0].files], [1, 1, 2]);
  world.now += 400;
  await world.relogin();
  assert.equal((await sends(world, { status: 'unfinished' })).total, 1, 'no sign of life for a while');
  await world.call('/send/end', { body: { token: open } });
  assert.equal((await sends(world, { status: 'partial' })).total, 1);

  const done = (await sends(world, { status: 'done' })).items[0];
  const one = (await world.admin('/admin/sends/one', { id: done.id })).body.send;
  assert.deepEqual([one.name, one.items.length, one.items[0].state], ['Rahim', 1, 'done']);
  assert.ok(one.folder.id);
  const drives = world.calls.length;
  assert.equal((await world.admin('/admin/sends/delete', { id: done.id })).status, 200);
  assert.ok(!world.calls.slice(drives).some((c) => String(c.url || c).includes('/drive/v3/files') && (c.method === 'DELETE' || c.init?.method === 'DELETE')), 'Drive is never touched');
  assert.equal((await sends(world)).total, 2);
  assert.equal((await world.admin('/admin/sends/one', { id: done.id })).status, 404);
});

test('the send log pages by 20, indexes older records once, follows a new address and outlives its link', async () => {
  const world = await ready();
  await make(world, { code: 'alpha', label: 'Old' });
  for (let i = 0; i < 25; i++) {
    await world.rtdb.setAt(`snd/alpha/send${String(i).padStart(8, '0')}`, { t: world.now - 100 + i, st: 1, n: `n${i}`, f: { k: { n: 'a', s: 1, st: 1 } } });
  }
  const first = await sends(world);
  assert.deepEqual([first.total, first.items.length, first.items[0].name], [25, 20, 'n24']);
  assert.ok(world.subrequests <= 30, `one page stays cheap (${world.subrequests})`);
  const second = await sends(world, { before: first.next });
  assert.deepEqual([second.items.length, second.next, second.items.at(-1).name], [5, '', 'n0']);

  await world.admin('/admin/links/save', { orig: 'alpha', code: 'gamma' });
  assert.equal((await sends(world, { code: 'gamma' })).total, 25);
  await world.admin('/admin/links/delete', { code: 'gamma' });
  await world.admin('/admin/bin/delete', { all: true });
  const after = await sends(world);
  assert.deepEqual([after.total, after.items[0].linkGone], [25, true]);
  world.now += 5;
  await make(world, { code: 'gamma', label: 'New link, same address' });
  assert.equal((await sends(world)).items[0].linkGone, true, 'an old send is not the new link\'s');
});

/* ---------- the Bin in bulk ---------- */

test('Bin: 45 links come back 20 at a time and 45 go for good in one request, each inside the 50-call limit', async () => {
  const world = await ready();
  for (let i = 0; i < 45; i++) {
    await world.rtdb.setAt(`bin/entry${String(i).padStart(7, '0')}`, { c: `old${i}`, x: world.now, l: { t: `L${i}`, c: world.now, e: world.now + DAY, s: 'a' } });
  }
  let rounds = 0;
  let restored = 0;
  let more = true;
  while (more) {
    const res = await world.admin('/admin/bin/restore', { all: true });
    assert.equal(res.status, 200);
    restored += res.body.restored;
    more = res.body.more;
    rounds++;
  }
  assert.deepEqual([restored, rounds], [45, 3]);
  for (let i = 0; i < 45; i++) await world.rtdb.setAt(`bin/entry${String(i).padStart(7, '0')}`, { c: `new${i}`, x: world.now, l: { t: 'x' } });
  const gone = await world.admin('/admin/bin/delete', { all: true });
  assert.deepEqual([gone.status, gone.body.removed], [200, 45]);
  assert.ok(world.subrequests <= 12, `a few calls, however many links (${world.subrequests})`);
});

/* ---------- the admin log ---------- */

test('admin actions are logged without secrets and forgotten after 180 days', async () => {
  const world = await ready();
  await make(world, { code: 'alpha', passcode: 'open-sesame' });
  await world.admin('/admin/links/passcode', { code: 'alpha' });
  await world.admin('/admin/kill', { on: true });
  const invite = (await world.admin('/admin/invite')).body.code;
  const list = await actions(world);
  for (const action of ['drive.connect', 'folder.default', 'link.create', 'link.passcode_seen', 'kill.on', 'invite.create']) assert.ok(list.includes(action), action);
  const stored = JSON.stringify(world.rtdb.getAt('au'));
  for (const secret of ['open-sesame', invite, invite.replace(/-/g, ''), PIN]) assert.ok(!stored.includes(secret), secret);
  world.now += 181 * DAY;
  await world.relogin();
  assert.deepEqual(await actions(world), ['signin']);
});

/* ---------- Web Push ---------- */

test('push: no setup needed, a browser can read the message, and only push services are accepted', async () => {
  const world = await ready();
  const state = (await world.admin('/admin/push')).body;
  assert.equal(un64(state.key).length, 65);
  assert.ok(!JSON.stringify(world.rtdb.getAt('cfg/vapid')).includes('"d"'));
  const who = await subscriber();
  assert.equal((await world.admin('/admin/push/on', { sub: who.sub })).status, 200);
  assert.equal((await world.admin('/admin/push', { endpoint: who.sub.endpoint })).body.on, true);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x']) {
    assert.equal(validEndpoint(bad), false, bad);
    assert.equal((await world.admin('/admin/push/on', { sub: { endpoint: bad, keys: who.sub.keys } })).body.error, 'bad_push');
  }
  assert.equal((await world.admin('/admin/push/test', { endpoint: who.sub.endpoint })).status, 200);
  const sent = world.pushes.at(-1);
  assert.equal((await decrypt(who, sent.body)).body, 'Notifications work on this device.');
  const [, jwt, key] = /^vapid t=([^,]+), k=(.+)$/.exec(sent.headers.Authorization);
  const [head, claims, signature] = jwt.split('.');
  const pub = await crypto.subtle.importKey('raw', un64(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, un64(signature), new TextEncoder().encode(`${head}.${claims}`)));
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).aud, 'https://fcm.googleapis.com');
});

test('push: your own keys from the tool are used and work', async () => {
  const own = await makeVapid();
  const world = await ready({ VAPID_PUBLIC_KEY: own.pub, VAPID_PRIVATE_KEY: own.priv });
  assert.equal((await world.admin('/admin/push')).body.key, own.pub);
  const who = await subscriber();
  await world.admin('/admin/push/on', { sub: who.sub });
  assert.equal((await world.admin('/admin/push/test', { endpoint: who.sub.endpoint })).status, 200);
  assert.equal((await decrypt(who, world.pushes.at(-1).body)).title, 'SendTurzo');
  assert.equal(world.rtdb.getAt('cfg/vapid'), null);
});

test('push: finished and failed sends notify, a dead subscription is dropped, a forgotten device is too', async () => {
  const world = await ready();
  const who = await subscriber();
  await world.admin('/admin/push/on', { sub: { ...who.sub, device: 'phone-aaaaaa' } });
  await make(world, { code: 'alpha' });
  await sendOne(world, 'alpha');
  assert.equal((await decrypt(who, world.pushes.at(-1).body)).title, 'Send finished');
  await sendOne(world, 'alpha', { done: false });
  assert.equal((await decrypt(who, world.pushes.at(-1).body)).title, 'Send failed');
  world.pushStatus = 410;
  await sendOne(world, 'alpha');
  const [sub] = Object.keys(world.rtdb.getAt('adm'));
  assert.equal(world.rtdb.getAt(`adm/${sub}/push`), null);
  await world.admin('/admin/push/on', { sub: { ...who.sub, device: 'phone-aaaaaa' } });
  await world.rtdb.setAt(`adm/${sub}/d/phone-aaaaaa`, { c: world.now, u: world.now });
  assert.equal((await world.admin('/admin/devices/remove', { id: 'phone-aaaaaa' })).status, 200);
  assert.equal(world.rtdb.getAt(`adm/${sub}/push`), null);
});

test('the timer reports a silent send once; a sender who returns is simply in progress again', async () => {
  const world = await ready();
  const who = await subscriber();
  await world.admin('/admin/push/on', { sub: who.sub });
  await make(world, { code: 'alpha' });
  const token = (await begin(world, 'alpha')).body.token;
  await addFile(world, token, { done: false });
  await runCron(world.env, world.deps);
  assert.equal(world.pushes.length, 0, 'still fresh');
  world.now += 901;
  await runCron(world.env, world.deps);
  await runCron(world.env, world.deps);
  assert.equal(world.pushes.length, 1);
  assert.equal((await decrypt(who, world.pushes[0].body)).title, 'Send not finished');
  await world.relogin();
  assert.equal((await sends(world, { status: 'unfinished' })).total, 1);
  await world.call('/send/status', { body: { token } });
  assert.equal((await sends(world, { status: 'running' })).total, 1);
});

/* ---------- guessing and abuse ---------- */

test('guessing addresses: Turnstile from the 5th wrong one, a wait from the 10th; a proof belongs to one address', async () => {
  const world = await ready(TURNSTILE);
  await make(world, { code: 'alpha' });
  for (let i = 0; i < 20; i++) assert.equal((await info(world, 'gone-link')).status, 404, 'an open page of a deleted link never locks');
  for (let i = 0; i < 4; i++) assert.equal((await info(world, `nope${i}`)).status, 404);
  const asked = await info(world, 'alpha');
  assert.deepEqual([asked.status, asked.body.error, asked.body.siteKey], [403, 'challenge', TURNSTILE.TURNSTILE_SITE_KEY]);
  assert.equal((await info(world, 'alpha', { ip: '198.51.100.9' })).status, 200, 'others are not asked');
  assert.equal((await world.call('/human', { body: { token: 'bad' } })).body.error, 'challenge_failed');
  const { human } = (await world.call('/human', { body: { token: 'good' } })).body;
  assert.equal((await info(world, 'alpha', {}, `&h=${human}`)).status, 200);
  assert.equal((await info(world, 'alpha', {}, '&h=forged.proof')).status, 403);
  for (let i = 4; i < 9; i++) assert.equal((await info(world, `nope${i}`, {}, `&h=${human}`)).status, 404);
  const locked = await info(world, 'alpha', {}, `&h=${human}`);
  assert.equal(locked.status, 429);
  assert.ok(locked.body.retryAfter > 0);
});

test('sending has no limit by address; a link with unusually many sends asks for Turnstile instead of refusing', async () => {
  const plain = await ready();
  await make(plain, { code: 'alpha', maxPerDevice: 0, maxPerHour: 0 });
  for (let i = 0; i < 40; i++) assert.equal((await begin(plain, 'alpha', { did: `device-${String(i).padStart(16, '0')}` })).status, 200, `send ${i}`);

  const world = await ready(TURNSTILE);
  await make(world, { code: 'beta', maxPerDevice: 0, maxPerHour: 0 });
  await make(world, { code: 'calm' });
  for (let i = 0; i < 15; i++) assert.equal((await begin(world, 'beta')).status, 200);
  assert.equal((await begin(world, 'beta')).body.error, 'challenge');
  assert.equal((await begin(world, 'calm')).status, 200, 'counted per link');
  const { human } = (await world.call('/human', { body: { token: 'good' } })).body;
  assert.equal((await begin(world, 'beta', { human })).status, 200);
});

test('forged and foreign requests are refused on the new routes', async () => {
  const world = await ready();
  for (const path of ['/admin/sends', '/admin/sends/one', '/admin/audit', '/admin/kill', '/admin/live', '/admin/push', '/admin/stepup']) {
    const anonymous = await world.call(path, { body: { pin: PIN, id: '1800000000_abcdefghijkl' }, step: false });
    assert.equal(anonymous.status, 401, path);
    assert.equal((await world.call(path, { body: {}, bearer: `${world.owner}x`, step: false })).status < 500, true);
    assert.equal((await world.call(path, { body: {}, bearer: world.owner, origin: 'https://evil.example' })).status, 403, path);
  }
  assert.equal((await world.call('/admin/sends', { raw: '{"code":"'.padEnd(5000, 'a'), bearer: world.owner })).status, 400);
});
