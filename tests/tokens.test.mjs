/*
 * Purpose: tests for the signed tokens, the shared crypto helpers and the two keyed admin hashes.
 * Added: v1.1.0
 * Notes: no network. Covers forgery, tampering, wrong kind, expiry, malformed input and the base64url round trip.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { signToken, verifyToken } from '../worker/src/tokens.js';
import { b64u, b64uDecode, randomCode, hmacB64u } from '../worker/src/crypto-util.js';
import { hashPin, hashDoorPath, isValidPin, isValidDoorPath } from '../worker/src/admin-secrets.js';

const KEY = 'k'.repeat(40);
const NOW = 1_800_000_000;

test('token: round trip returns the payload', async () => {
  const token = await signToken(KEY, { k: 'ses', sub: '123', exp: NOW + 60 });
  assert.deepEqual(await verifyToken(KEY, token, 'ses', NOW), { k: 'ses', sub: '123', exp: NOW + 60 });
});

test('token: wrong key, wrong kind, expired and exp missing are all refused', async () => {
  const token = await signToken(KEY, { k: 'ses', exp: NOW + 60 });
  assert.equal(await verifyToken('x'.repeat(40), token, 'ses', NOW), null);
  assert.equal(await verifyToken(KEY, token, 'pre', NOW), null);
  assert.equal(await verifyToken(KEY, token, 'ses', NOW + 60), null);
  assert.equal(await verifyToken(KEY, await signToken(KEY, { k: 'ses' }), 'ses', NOW), null);
  assert.equal(await verifyToken(KEY, await signToken(KEY, { k: 'ses', exp: 'soon' }), 'ses', NOW), null);
});

test('token: tampering with body or signature is refused', async () => {
  const token = await signToken(KEY, { k: 'ses', sub: '1', exp: NOW + 60 });
  const [body, sig] = token.split('.');
  const forged = b64u(JSON.stringify({ k: 'ses', sub: '2', exp: NOW + 60 }));
  assert.equal(await verifyToken(KEY, `${forged}.${sig}`, 'ses', NOW), null);
  assert.equal(await verifyToken(KEY, `${body}.${sig.slice(0, -2)}AA`, 'ses', NOW), null);
  assert.equal(await verifyToken(KEY, `${body}.`, 'ses', NOW), null);
});

test('token: garbage, wrong types and oversize input never throw', async () => {
  for (const bad of ['', 'abc', 'a.b.c', '.', null, undefined, 42, {}, 'x'.repeat(5000)]) assert.equal(await verifyToken(KEY, bad, 'ses', NOW), null);
  assert.equal(await verifyToken('', 'a.b', 'ses', NOW), null);
});

test('base64url: round trip, invalid text, bytes', () => {
  const bytes = new Uint8Array([0, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual([...b64uDecode(b64u(bytes))], [...bytes]);
  assert.equal(b64uDecode('a+b'), null);
  assert.equal(b64uDecode('abcde'), null);
  assert.equal(b64u('hello?>'), 'aGVsbG8_Pg');
});

test('randomCode: right length, only alphabet characters, not constant', () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seen = new Set();
  for (let i = 0; i < 50; i++) {
    const code = randomCode(alphabet, 12);
    assert.match(code, /^[A-HJ-NP-Z2-9]{12}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 50);
});

test('admin hashes: stable, keyed by the pepper, separate per purpose', async () => {
  const a = await hashPin('pepper-one-0123456789', '123456');
  assert.equal(a, await hashPin('pepper-one-0123456789', '123456'));
  assert.notEqual(a, await hashPin('pepper-two-0123456789', '123456'));
  assert.notEqual(a, await hashPin('pepper-one-0123456789', '123457'));
  assert.notEqual(await hashPin('pepper-one-0123456789', 'x'.repeat(32)), await hashDoorPath('pepper-one-0123456789', 'x'.repeat(32)));
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await hmacB64u('k', 'm'), await hmacB64u('k', 'm'));
});

test('admin hashes: PIN and door path validation', () => {
  for (const ok of ['000000', '123456', '999999']) assert.equal(isValidPin(ok), true);
  for (const bad of ['12345', '1234567', '12345a', ' 12345', '', null, 123456]) assert.equal(isValidPin(bad), false);
  assert.equal(isValidDoorPath('a'.repeat(32)), true);
  assert.equal(isValidDoorPath('a'.repeat(128)), true);
  for (const bad of ['a'.repeat(31), 'a'.repeat(129), `${'a'.repeat(31)}/`, `${'a'.repeat(31)}.`, null]) assert.equal(isValidDoorPath(bad), false);
});
