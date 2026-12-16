/*
 * Purpose: tests for Google ID-token verification: the happy path and every way a token can be wrong or forged.
 * Added: v1.1.0
 * Notes: uses the fake Google from tests/helpers/fakes.mjs (own RSA key, own certs endpoint). No network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyGoogleIdToken, resetGoogleCaches } from '../worker/src/google-id-token.js';
import { FakeGoogle, CLIENT_ID } from './helpers/fakes.mjs';

const NOW = 1_800_000_000;

async function setup() {
  resetGoogleCaches();
  const google = await new FakeGoogle().init();
  const fetchFn = async (url) => {
    assert.equal(String(url), 'https://www.googleapis.com/oauth2/v3/certs');
    return google.certsResponse();
  };
  const check = (token, extra = {}) => verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: 'n1', nowSec: NOW, fetchFn, ...extra });
  return { google, check };
}

const rejects = (promise) => assert.rejects(promise, { message: 'invalid_token' });

test('google token: a good token returns sub, email and name', async () => {
  const { google, check } = await setup();
  const who = await check(await google.idToken({ now: NOW, nonce: 'n1' }));
  assert.deepEqual(who, { sub: '100000000000000000001', email: 'owner@example.com', name: 'Owner One' });
});

test('google token: wrong audience, issuer, nonce, expiry and age are refused', async () => {
  const { google, check } = await setup();
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', aud: 'other-client' })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', iss: 'https://evil.example' })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'other' })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', exp: NOW - 120 })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', iat: NOW - 601 })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', iat: NOW + 300 })));
  assert.equal((await check(await google.idToken({ now: NOW, nonce: 'n1', iss: 'accounts.google.com' }))).sub, '100000000000000000001');
});

test('google token: bad subject and unverified email are refused', async () => {
  const { google, check } = await setup();
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', sub: 'abc' })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', sub: '' })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1', email_verified: false })));
});

test('google token: a token signed with another key is refused', async () => {
  const { google, check } = await setup();
  const other = await new FakeGoogle().init();
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }, { signWith: other.pair.privateKey })));
});

test('google token: alg none, HS256, missing kid and garbage are refused', async () => {
  const { google, check } = await setup();
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }, { header: { alg: 'none' } })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }, { header: { alg: 'HS256' } })));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }, { header: { kid: 'unknown' } })));
  for (const junk of ['', 'a.b', 'a.b.c', '...', 'x'.repeat(5000), null, 12]) await rejects(check(junk));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }), { clientId: '' }));
  await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }), { nonce: '' }));
});

test('google token: keys are cached, and a rotated key id triggers one refetch', async () => {
  const { google, check } = await setup();
  await check(await google.idToken({ now: NOW, nonce: 'n1' }));
  await check(await google.idToken({ now: NOW, nonce: 'n1' }));
  assert.equal(google.certFetches, 1);
  await google.rotate('kid-2');
  const rotated = await google.idToken({ now: NOW + 120, nonce: 'n1' });
  const who = await verifyGoogleIdToken(rotated, { clientId: CLIENT_ID, nonce: 'n1', nowSec: NOW + 120, fetchFn: async () => google.certsResponse() });
  assert.equal(who.sub, '100000000000000000001');
  assert.equal(google.certFetches, 2);
});

test('google token: an unknown key id cannot make the Worker refetch on every request', async () => {
  const { google, check } = await setup();
  await check(await google.idToken({ now: NOW, nonce: 'n1' }));
  for (let i = 0; i < 5; i++) await rejects(check(await google.idToken({ now: NOW, nonce: 'n1' }, { header: { kid: `fake-${i}` } })));
  assert.equal(google.certFetches, 1);
});

test('google token: a failing certs endpoint fails closed', async () => {
  resetGoogleCaches();
  const google = await new FakeGoogle().init();
  const token = await google.idToken({ now: NOW, nonce: 'n1' });
  await rejects(verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: 'n1', nowSec: NOW, fetchFn: async () => new Response('x', { status: 500 }) }));
  await rejects(verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: 'n1', nowSec: NOW, fetchFn: async () => new Response('{"keys":"no"}', { status: 200 }) }));
});
