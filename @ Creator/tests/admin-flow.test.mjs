/*
 * Purpose: end-to-end tests of the admin door in the Worker: dark when unconfigured, the door ticket, Google sign-in,
 *   first-admin claim, PIN with lockout, invites, session refresh and idle expiry, revoke, removal, origin and body rules.
 * Added: v1.1.0
 * Notes: everything runs through `handle()` with a fake Google and a fake database (tests/helpers/fakes.mjs), a fake clock
 *   and no network. These tests are the "done when" list of PLAN.md v1.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, DOOR_PATH, PIN, SITE } from './helpers/fakes.mjs';
import { counterKey } from '../worker/src/limits.js';

const OWNER = { sub: '100000000000000000001', email: 'owner@example.com', name: 'Owner One' };
const SECOND = { sub: '100000000000000000002', email: 'second@example.com', name: 'Second Two' };
const STRANGER = { sub: '100000000000000000009', email: 'stranger@example.com', name: 'Stranger' };

async function claimed(world) {
  const res = await world.unlock(OWNER);
  assert.equal(res.status, 200);
  return res.body;
}

test('dark: with any secret missing every admin route is a plain 404 and nothing is written', async () => {
  for (const name of ['SESSION_KEY', 'PIN_PEPPER', 'ADMIN_PIN_HASH', 'ADMIN_PATH_HASH', 'GOOGLE_CLIENT_ID', 'DB_URL', 'FIREBASE_SERVICE_ACCOUNT']) {
    const world = await makeWorld({ without: [name] });
    for (const path of ['/door', '/admin/login', '/admin/pin', '/admin/session', '/admin/revoke', '/admin/invite', '/admin/invites', '/admin/invites/remove', '/admin/admins', '/admin/admins/remove']) {
      const res = await world.call(path, { body: { p: DOOR_PATH } });
      assert.equal(res.status, 404, `${name} missing, ${path}`);
      assert.deepEqual(res.body, { ok: false, error: 'not_found' });
    }
    assert.equal(world.rtdb.requests, 0);
  }
  const weak = await makeWorld({ overrides: { SESSION_KEY: 'short' } });
  assert.equal((await weak.call('/door', { body: { p: DOOR_PATH } })).status, 404);
});

test('door: the right path gives a ticket, a nonce and the client id; wrong paths look like any other 404', async () => {
  const world = await makeWorld();
  const ok = await world.call('/door', { body: { p: DOOR_PATH } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.clientId, world.env.GOOGLE_CLIENT_ID);
  assert.ok(ok.body.ticket.length > 20 && ok.body.nonce.length >= 16);
  assert.equal(ok.body.exp, world.now + 900);
  const unknown = await world.call('/nope', { body: {} });
  const wrong = await world.call('/door', { body: { p: DOOR_PATH.replace('X', 'Y') } });
  assert.equal(wrong.status, 404);
  assert.equal(wrong.text, unknown.text);
  for (const p of ['short', 'a'.repeat(200), 'has/slash'.padEnd(40, 'x'), 42, null]) assert.equal((await world.call('/door', { body: { p } })).status, 404);
});

test('door: after 30 wrong guesses an IP is blocked, even for the right path; another IP is not', async () => {
  const world = await makeWorld();
  for (let i = 0; i < 30; i++) {
    world.now += 4; // keep under the per-minute guard of this isolate
    assert.equal((await world.call('/door', { body: { p: `${'a'.repeat(31)}${i % 10}` }, ip: '198.51.100.1' })).status, 404);
  }
  world.now += 4;
  const blocked = await world.call('/door', { body: { p: DOOR_PATH }, ip: '198.51.100.1' });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.body.retryAfter > 0);
  assert.equal(blocked.headers.get('retry-after'), String(blocked.body.retryAfter));
  assert.equal((await world.call('/door', { body: { p: DOOR_PATH }, ip: '198.51.100.2' })).status, 200);
});

test('door: the database holds no raw IP and no door path afterwards', async () => {
  const world = await makeWorld();
  await world.call('/door', { body: { p: 'b'.repeat(40) }, ip: '198.51.100.77' });
  const stored = JSON.stringify(world.rtdb.data);
  assert.ok(!stored.includes('198.51.100.77') && !stored.includes('b'.repeat(40)));
  assert.equal(Object.keys(world.rtdb.data.sec).length, 1);
});

test('login: a stranger, a forged ticket, a replayed token and a wrong client are all refused with the same body', async () => {
  const world = await makeWorld();
  await claimed(world); // first admin exists, so strangers have no claim path
  const door = await world.openDoor();
  const good = (extra = {}) => world.google.idToken({ now: world.now, nonce: door.nonce, ...OWNER, ...extra });

  const stranger = await world.call('/admin/login', { body: { ticket: door.ticket, credential: await good({ ...STRANGER }) } });
  const badTicket = await world.call('/admin/login', { body: { ticket: `${door.ticket}x`, credential: await good() } });
  const otherNonce = await world.call('/admin/login', { body: { ticket: door.ticket, credential: await good({ nonce: 'someone-elses' }) } });
  const wrongAud = await world.call('/admin/login', { body: { ticket: door.ticket, credential: await good({ aud: 'other' }) } });
  const garbage = await world.call('/admin/login', { body: { ticket: door.ticket, credential: 'not.a.jwt' } });
  for (const res of [stranger, badTicket, otherNonce, wrongAud, garbage]) {
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, { ok: false, error: 'denied' });
  }
  const ok = await world.call('/admin/login', { body: { ticket: door.ticket, credential: await good() } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.stage, 'pin');
});

test('login: a refused stranger leaves no record except the keyed counter', async () => {
  const world = await makeWorld();
  await claimed(world);
  const before = JSON.stringify(world.rtdb.data.adm) + JSON.stringify(world.rtdb.data.inv ?? null);
  const res = await world.signIn(STRANGER);
  assert.equal(res.status, 403);
  assert.equal(JSON.stringify(world.rtdb.data.adm) + JSON.stringify(world.rtdb.data.inv ?? null), before);
  assert.ok(!JSON.stringify(world.rtdb.data).includes(STRANGER.sub));
  assert.ok(!JSON.stringify(world.rtdb.data).includes('stranger@'));
});

test('login: ten refusals from one IP block that IP for an hour, then it recovers', async () => {
  const world = await makeWorld();
  await claimed(world);
  for (let i = 0; i < 10; i++) {
    world.now += 6;
    assert.equal((await world.signIn({ ...STRANGER, ip: '198.51.100.9' })).status, 403);
  }
  world.now += 6;
  const blocked = await world.signIn({ ...OWNER, ip: '198.51.100.9' });
  assert.equal(blocked.status, 429);
  world.now += 3700;
  assert.equal((await world.signIn({ ...OWNER, ip: '198.51.100.9' })).status, 200);
});

test('first admin: Google + PIN claims the empty whitelist, once', async () => {
  const world = await makeWorld();
  const login = await world.signIn(OWNER);
  assert.equal(login.status, 200);
  assert.equal(world.rtdb.getAt('adm'), null, 'nothing is written before the PIN');
  const wrong = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: '000000' } });
  assert.deepEqual([wrong.status, wrong.body.error, wrong.body.left], [401, 'wrong_pin', 4]);
  assert.equal(world.rtdb.getAt('adm'), null, 'a wrong PIN claims nothing');
  const done = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(done.status, 200);
  assert.equal(done.body.first, true);
  assert.deepEqual(done.body.me, { n: 'Owner One', l: 'o***@example.com' });
  const stored = world.rtdb.getAt(`adm/${OWNER.sub}`);
  assert.deepEqual([stored.l, stored.n, stored.c], ['o***@example.com', 'Owner One', world.now]);
  assert.ok(!JSON.stringify(world.rtdb.data).includes('owner@example.com'), 'the full email is never stored');
  assert.equal((await world.signIn(SECOND)).status, 403, 'the claim path closes after the first admin');
});

test('first admin: the claim proof is single-purpose; the PIN answer hands over a normal proof for later unlocks', async () => {
  const world = await makeWorld();
  const login = await world.signIn(OWNER);
  const done = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(done.status, 200);
  assert.equal(done.body.preExp, world.now + 43200);
  // the old claim proof cannot claim or sign in again
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 403);
  // the new proof unlocks with the PIN alone, as many times as needed in 12 hours, and never again after that
  world.now += 700;
  const again = await world.call('/admin/pin', { body: { pre: done.body.pre, pin: PIN } });
  assert.equal(again.status, 200);
  assert.equal(again.body.first, false);
  assert.equal(again.body.pre, undefined, 'a normal proof is not re-issued, so 12 hours is an absolute limit');
  assert.equal((await world.call('/admin/session', { bearer: again.body.session })).status, 200);
  world.now += 43200;
  assert.equal((await world.call('/admin/pin', { body: { pre: done.body.pre, pin: PIN } })).status, 401);
});

test('invite: the invite proof is single-purpose too, and the new admin can unlock again with the PIN', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  const made = await world.call('/admin/invite', { bearer: session });
  const login = await world.signIn({ ...SECOND, invite: made.body.code });
  const done = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(done.status, 200);
  assert.ok(done.body.pre);
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 403, 'the invite proof cannot be replayed');
  assert.equal((await world.call('/admin/pin', { body: { pre: done.body.pre, pin: PIN } })).status, 200);
});

test('first admin: two people racing for the claim, only one wins', async () => {
  const world = await makeWorld();
  const a = await world.signIn({ ...OWNER, ip: '198.51.100.21' });
  const b = await world.signIn({ ...SECOND, ip: '198.51.100.22' });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const [ra, rb] = await Promise.all([
    world.call('/admin/pin', { body: { pre: a.body.pre, pin: PIN }, ip: '198.51.100.21' }),
    world.call('/admin/pin', { body: { pre: b.body.pre, pin: PIN }, ip: '198.51.100.22' }),
  ]);
  assert.deepEqual([ra.status, rb.status].sort(), [200, 403]);
  assert.equal(Object.keys(world.rtdb.getAt('adm')).length, 1);
});

test('pin: five wrong PINs lock, a right PIN is refused while locked, the lock escalates and then ends', async () => {
  const world = await makeWorld();
  await claimed(world);
  const login = await world.signIn(OWNER);
  const wrong = () => world.call('/admin/pin', { body: { pre: login.body.pre, pin: '111111' } });
  const left = [];
  for (let i = 0; i < 4; i++) left.push((await wrong()).body.left);
  assert.deepEqual(left, [4, 3, 2, 1]);
  const fifth = await wrong();
  assert.deepEqual([fifth.status, fifth.body.error, fifth.body.retryAfter], [429, 'locked', 30]);
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 429, 'locked even for the right PIN');
  world.now += 31;
  const later = [];
  for (let i = 0; i < 3; i++) { // 6th, 7th: the same 30 seconds; 8th: one step up
    const res = await wrong();
    later.push(res.body.retryAfter);
    world.now += res.body.retryAfter + 1;
  }
  assert.deepEqual(later, [30, 30, 60]);
  const ok = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(ok.status, 200);
  const again = await wrong();
  assert.equal(again.body.left, 4, 'a right PIN resets the count');
});

test('pin: a burst of parallel wrong PINs cannot outrun the lockout, and the right PIN is refused afterwards', async () => {
  const world = await makeWorld();
  await claimed(world);
  const login = await world.signIn(OWNER);
  const replies = await Promise.all(Array.from({ length: 25 }, () => world.call('/admin/pin', { body: { pre: login.body.pre, pin: '333333' } })));
  const wrong = replies.filter((r) => r.status === 401).length;
  assert.ok(wrong <= 5, `${wrong} wrong PINs were looked at`);
  assert.ok(replies.every((r) => r.status === 401 || r.status === 429));
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 429);
});

test('pin: records from v1.1.0 (a counter object) in the database are ignored, not mistaken for attempts', async () => {
  const world = await makeWorld();
  await claimed(world);
  for (const [scope, value] of [['pin-ip', '203.0.113.7'], ['pin-account', OWNER.sub]]) {
    world.rtdb.setAt(`sec/${await counterKey(world.env.SESSION_KEY, scope, value)}`, { n: 9, w: world.now - 5, l: world.now + 500, e: world.now + 1000 });
  }
  assert.equal((await world.unlock(OWNER)).status, 200);
});

test('database failures: the answer stays generic, the log says what failed, and a failed claim leaves the door open to retry', async () => {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(JSON.parse(line));
  try {
    const world = await makeWorld();
    const login = await world.signIn(OWNER);
    world.rtdb.failNext = { method: 'PUT', prefix: 'adm/', status: 403 };
    const failed = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
    assert.deepEqual([failed.status, failed.body], [500, { ok: false, error: 'server_error' }]);
    const entry = lines.find((l) => l.event === 'db_error');
    assert.deepEqual([entry.status, entry.reason, entry.route], [403, 'PUT adm', '/admin/pin']);
    assert.equal(world.rtdb.getAt('claim'), null, 'the claim was released');
    assert.equal(world.rtdb.getAt('adm'), null);
    world.now += 130; // the failed try used one of the attempts; start again with a fresh proof
    assert.equal((await world.unlock(OWNER)).status, 200, 'the first admin can still be claimed');
  } finally {
    console.log = original;
  }
});

test('pin: the lock follows the IP too, so a new sign-in does not reset it', async () => {
  const world = await makeWorld();
  await claimed(world);
  const first = await world.signIn({ ...OWNER, ip: '198.51.100.30' });
  for (let i = 0; i < 5; i++) await world.call('/admin/pin', { body: { pre: first.body.pre, pin: '222222' }, ip: '198.51.100.30' });
  const second = await world.signIn({ ...OWNER, ip: '198.51.100.30' });
  assert.equal(second.status, 200);
  assert.equal((await world.call('/admin/pin', { body: { pre: second.body.pre, pin: PIN }, ip: '198.51.100.30' })).status, 429);
});

test('pin: bad shapes are a 400, an expired or forged pre token is a 401', async () => {
  const world = await makeWorld();
  const login = await world.signIn(OWNER);
  for (const pin of ['12345', '1234567', 'abcdef', 123456, null]) assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin } })).status, 400);
  assert.equal((await world.call('/admin/pin', { body: { pre: `${login.body.pre}x`, pin: PIN } })).status, 401);
  world.now += 901;
  assert.equal((await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } })).status, 401);
});

test('session: refresh keeps it alive, ten idle minutes end it, twelve hours end it for good', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  world.now += 300;
  const r1 = await world.call('/admin/session', { bearer: session });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.exp, world.now + 600);
  world.now += 599;
  const r2 = await world.call('/admin/session', { bearer: r1.body.session });
  assert.equal(r2.status, 200);
  world.now += 601;
  assert.equal((await world.call('/admin/session', { bearer: r2.body.session })).status, 401, 'idle for ten minutes');

  const world2 = await makeWorld();
  let token = (await claimed(world2)).session;
  for (let i = 0; i < 80; i++) {
    world2.now += 540;
    const r = await world2.call('/admin/session', { bearer: token });
    if (r.status !== 200) {
      assert.ok(i >= 70, `ended after ${i} refreshes`);
      return;
    }
    token = r.body.session;
  }
  assert.fail('a session must not live forever');
});

test('session: no token, a pre token and a forged token are refused', async () => {
  const world = await makeWorld();
  const login = await world.signIn(OWNER);
  for (const bearer of [undefined, 'junk', login.body.pre]) assert.equal((await world.call('/admin/session', { bearer })).status, 401);
});

test('revoke: ends every session and pre token issued before it', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  world.now += 5;
  const other = await world.unlock(OWNER);
  const pre = (await world.signIn(OWNER)).body.pre;
  world.now += 5;
  assert.equal((await world.call('/admin/revoke', { bearer: session })).status, 200);
  assert.equal((await world.call('/admin/session', { bearer: session })).status, 401);
  assert.equal((await world.call('/admin/session', { bearer: other.body.session })).status, 401);
  assert.equal((await world.call('/admin/pin', { body: { pre, pin: PIN } })).status, 401);
  world.now += 5;
  assert.equal((await world.unlock(OWNER)).status, 200, 'signing in again works');
});

test('invite: an admin makes a code, a new person signs in with it and the PIN, the code works once', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  const made = await world.call('/admin/invite', { bearer: session });
  assert.equal(made.status, 200);
  assert.match(made.body.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(made.body.exp, world.now + 1800);
  assert.ok(!JSON.stringify(world.rtdb.data).includes(made.body.code.replace(/-/g, '')), 'only a hash of the code is stored');

  assert.equal((await world.signIn(SECOND)).status, 403, 'no code, no entry');
  assert.equal((await world.signIn({ ...SECOND, invite: 'AAAA-BBBB-CCCC' })).status, 403, 'wrong code');
  assert.equal(world.rtdb.getAt(`adm/${SECOND.sub}`), null);

  const login = await world.signIn({ ...SECOND, invite: made.body.code.toLowerCase() });
  assert.equal(login.status, 200);
  assert.equal(world.rtdb.getAt(`adm/${SECOND.sub}`), null, 'nothing is written before the PIN');
  const wrongPin = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: '000001' } });
  assert.equal(wrongPin.status, 401);
  const done = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(done.status, 200);
  assert.equal(done.body.first, false);
  assert.equal(world.rtdb.getAt(`adm/${SECOND.sub}`).n, 'Second Two');
  assert.equal(world.rtdb.getAt('inv'), null, 'the invite is gone');
  assert.equal((await world.signIn({ ...STRANGER, invite: made.body.code })).status, 403, 'the code cannot be used again');
});

test('invite: expired codes, parallel redemption and the pending limit', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  const old = await world.call('/admin/invite', { bearer: session });
  world.now += 86401;
  assert.equal((await world.signIn({ ...SECOND, invite: old.body.code })).status, 403);

  const fresh = await world.call('/admin/invite', { bearer: (await world.unlock(OWNER)).body.session });
  const a = await world.signIn({ ...SECOND, invite: fresh.body.code, ip: '198.51.100.41' });
  const b = await world.signIn({ ...STRANGER, invite: fresh.body.code, ip: '198.51.100.42' });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const [ra, rb] = await Promise.all([
    world.call('/admin/pin', { body: { pre: a.body.pre, pin: PIN }, ip: '198.51.100.41' }),
    world.call('/admin/pin', { body: { pre: b.body.pre, pin: PIN }, ip: '198.51.100.42' }),
  ]);
  assert.deepEqual([ra.status, rb.status].sort(), [200, 403]);

  const world2 = await makeWorld();
  const token = (await claimed(world2)).session;
  for (let i = 0; i < 5; i++) assert.equal((await world2.call('/admin/invite', { bearer: token })).status, 200);
  const sixth = await world2.call('/admin/invite', { bearer: token });
  assert.deepEqual([sixth.status, sixth.body.error], [429, 'too_many_invites']);
});

test('admins: list shows masked data and opaque handles; self and last admin cannot be removed', async () => {
  const world = await makeWorld();
  const { session } = await claimed(world);
  const solo = await world.call('/admin/admins', { bearer: session });
  assert.equal(solo.body.admins.length, 1);
  assert.equal(solo.body.admins[0].me, true);
  assert.ok(!solo.text.includes(OWNER.sub) && !solo.text.includes('owner@example.com'));
  const self = solo.body.admins[0].hid;
  assert.deepEqual((await world.call('/admin/admins/remove', { bearer: session, body: { hid: self } })).body.error, 'cannot_remove_self');

  const invite = await world.call('/admin/invite', { bearer: session });
  const login = await world.signIn({ ...SECOND, invite: invite.body.code });
  const second = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  assert.equal(second.status, 200);
  const both = await world.call('/admin/admins', { bearer: session });
  assert.equal(both.body.admins.length, 2);
  const target = both.body.admins.find((a) => !a.me);
  assert.equal((await world.call('/admin/admins/remove', { bearer: session, body: { hid: 'A'.repeat(16) } })).status, 404);
  assert.equal((await world.call('/admin/admins/remove', { bearer: session, body: { hid: target.hid } })).status, 200);
  assert.equal(world.rtdb.getAt(`adm/${SECOND.sub}`), null);
  assert.equal((await world.call('/admin/session', { bearer: second.body.session })).status, 401, 'a removed admin loses the session at once');
  assert.equal((await world.call('/admin/admins/remove', { bearer: session, body: { hid: self } })).status, 400);
});

test('admin routes need a session', async () => {
  const world = await makeWorld();
  await claimed(world);
  for (const path of ['/admin/invite', '/admin/admins', '/admin/revoke']) assert.equal((await world.call(path, {})).status, 401, path);
  assert.equal((await world.call('/admin/admins/remove', { body: { hid: 'A'.repeat(16) } })).status, 401);
});

test('origin and body rules: no Origin, a foreign Origin, wrong type, bad JSON and huge bodies are refused', async () => {
  const world = await makeWorld();
  assert.equal((await world.call('/door', { origin: null, body: { p: DOOR_PATH } })).status, 403);
  assert.equal((await world.call('/door', { origin: 'https://evil.example', body: { p: DOOR_PATH } })).status, 403);
  assert.equal((await world.call('/door', { type: 'text/plain', body: { p: DOOR_PATH } })).status, 404);
  assert.equal((await world.call('/door', { type: null, raw: JSON.stringify({ p: DOOR_PATH }) })).status, 404);
  assert.equal((await world.call('/door', { raw: '{broken' })).status, 404);
  assert.equal((await world.call('/door', { raw: JSON.stringify({ p: 'x'.repeat(2000) }) })).status, 404);
  assert.equal((await world.call('/admin/login', { raw: JSON.stringify({ ticket: 'x'.repeat(20000), credential: 'y' }) })).status, 400);
  assert.equal((await world.call('/admin/login', { type: 'text/plain', body: {} })).status, 400);
  assert.equal((await world.call('/admin/login', { raw: '[1,2]' })).status, 400);
  assert.equal((await world.call('/door', { method: 'GET' })).status, 405);
  assert.equal((await world.call('/door', { method: 'OPTIONS', origin: SITE })).status, 204);
});

test('hello: gives a country hint and nothing else', async () => {
  const world = await makeWorld();
  assert.deepEqual((await world.call('/hello', { method: 'GET', origin: null, cf: { country: 'bd' } })).body, { ok: true, country: 'BD' });
  assert.deepEqual((await world.call('/hello', { method: 'GET', origin: null })).body, { ok: true, country: null });
  assert.deepEqual((await world.call('/hello', { method: 'GET', origin: null, cf: { country: 'XXX' } })).body, { ok: true, country: null });
});

test('responses never carry secrets, the PIN hash, the path hash or the service account', async () => {
  const world = await makeWorld();
  const everything = [];
  const door = await world.call('/door', { body: { p: DOOR_PATH } });
  everything.push(door.text);
  const login = await world.signIn(OWNER);
  everything.push(login.text);
  const done = await world.call('/admin/pin', { body: { pre: login.body.pre, pin: PIN } });
  everything.push(done.text, (await world.call('/admin/admins', { bearer: done.body.session })).text);
  const joined = everything.join('\n');
  for (const name of ['SESSION_KEY', 'PIN_PEPPER', 'ADMIN_PIN_HASH', 'ADMIN_PATH_HASH', 'FIREBASE_SERVICE_ACCOUNT']) assert.ok(!joined.includes(world.env[name]), name);
  assert.ok(!joined.includes(DOOR_PATH) && !joined.includes(OWNER.sub));
});
