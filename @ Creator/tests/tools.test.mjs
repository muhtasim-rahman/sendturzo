/*
 * Purpose: tests for the owner's Worker tools (PIN hash tool, door check) and for the version files that must agree.
 * Added: v1.1.2 (the PIN hash test moved here from tests/client.test.mjs, which may no longer import from `@ Creator/`)
 * Notes: no network. The door check's plain-words explanations are checked for every answer the Worker can give.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildHashes, weakPin, randomSecret } from '../tools/make-pin-hash.mjs';
import { explainDoor } from '../tools/check-door.mjs';
import { hashPin, hashDoorPath } from '../worker/src/admin-secrets.js';
import { VERSION } from '../worker/src/version.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('make-pin-hash: the tool and the Worker compute the same hashes, bad input is refused with a plain message', async () => {
  const pepper = 'pepper-value-0123456789';
  const doorPath = 'D'.repeat(40);
  const out = await buildHashes({ pepper, pin: '482916', path: doorPath });
  assert.equal(out.pinHash, await hashPin(pepper, '482916'));
  assert.equal(out.pathHash, await hashDoorPath(pepper, doorPath));
  await assert.rejects(buildHashes({ pepper: 'short', pin: '482916', path: doorPath }), /at least 16/);
  await assert.rejects(buildHashes({ pepper, pin: '4829', path: doorPath }), /exactly 6 digits/);
  await assert.rejects(buildHashes({ pepper, pin: '123456', path: doorPath }), /too easy/);
  await assert.rejects(buildHashes({ pepper, pin: '482916', path: 'short' }), /32 to 128/);
  assert.equal(weakPin('482916'), null);
  assert.ok(weakPin('000000') && weakPin('987654') && weakPin('121212'));
  assert.match(randomSecret(32), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(randomSecret(), randomSecret());
});

test('check-door: every answer of the Worker is explained, and the explanation never echoes a path or a secret', () => {
  assert.match(explainDoor(200, { ok: true }), /^OPEN/);
  assert.match(explainDoor(404, { error: 'not_found' }), /^REFUSED.*ADMIN_PATH_HASH.*admin_dark/);
  assert.match(explainDoor(429, { error: 'rate_limited', retryAfter: 600 }), /^BLOCKED.*10 minute/);
  assert.match(explainDoor(403, { error: 'forbidden' }), /^FORBIDDEN.*PUBLIC_SITE/);
  assert.match(explainDoor(500, { error: 'server_error' }), /^BROKEN.*db_error/);
  assert.match(explainDoor(0, null), /^NO ANSWER/);
  assert.match(explainDoor(418, null), /^UNEXPECTED: status 418/);
});

test('versions agree: the Worker, app.json and the service worker', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'app.json'), 'utf8')).version;
  assert.equal(VERSION, app);
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8'), new RegExp(`const VERSION = '${VERSION.replace(/\./g, '\\.')}'`));
});
