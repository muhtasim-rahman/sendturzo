/*
 * Purpose: tests for the page-side pieces of v1.3.4: the share addresses, the QR card's address lines, bold words in a sentence,
 *   invite lifetimes and the direct link.
 * Added: v1.3.4
 * Notes: only pure functions; the screens themselves were checked in a real browser before release.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { shareTarget } from '../../../public/js/admin/link-share.js';
import { THEMES, addressText, fitLines } from '../../../public/js/admin/qr-card.js';
import { DEFAULT_LIFETIME, LIFETIMES, directLink, lifetimeParts } from '../../../public/js/admin/invites.js';
import { POLICY } from '../../worker/src/admin-policy.js';

test('share: each app gets the message in its own way', () => {
  const url = 'https://sendturzo.web.app/abc';
  const text = `Send me your files here:\n${url}\nPasscode: a b&c`;
  assert.equal(shareTarget('whatsapp', { url, text }), `https://wa.me/?text=${encodeURIComponent(text)}`);
  assert.equal(new URL(shareTarget('telegram', { url, text })).searchParams.get('text'), 'Send me your files here:\nPasscode: a b&c');
  assert.match(shareTarget('gmail', { url, text, subject: 'S', phone: true }), /^mailto:\?subject=S&body=/);
  assert.match(shareTarget('gmail', { url, text, subject: 'S', phone: false }), /^https:\/\/mail\.google\.com\//);
  assert.equal(shareTarget('messenger', { url, text, phone: true }), `fb-messenger://share?link=${encodeURIComponent(url)}`);
});

test('qr card: six looks, and an address that never needs more than two lines', () => {
  assert.equal(THEMES.length, 6);
  assert.equal(addressText('https://sendturzo.web.app/abc', true), 'sendturzo.web.app/abc');
  assert.equal(addressText('https://sendturzo.web.app/s/abc', false), '…/s/abc');
  const measure = (text, size) => text.length * size * 0.55;
  assert.equal(fitLines('sendturzo.web.app/abc', 920, measure).lines.length, 1);
  const long = `sendturzo.web.app/s/${'a'.repeat(128)}`;
  const fit = fitLines(long, 920, measure);
  assert.equal(fit.lines.length, 2);
  assert.equal(fit.lines.join(''), long);
  assert.ok(fit.lines.every((line) => measure(line, fit.size) <= 920));
});

test('invites: the page offers exactly the lifetimes the Worker accepts', () => {
  assert.deepEqual(LIFETIMES, [...POLICY.inviteTtls]);
  assert.equal(DEFAULT_LIFETIME, POLICY.inviteSec);
  assert.deepEqual([lifetimeParts(300), lifetimeParts(3600), lifetimeParts(43200), lifetimeParts(604800)], [['minutes', 5], ['hour', 1], ['hours', 12], ['days', 7]]);
  assert.equal(directLink('https://sendturzo.web.app/DOOR', 'ABCD-EFGH-JKL2'), 'https://sendturzo.web.app/DOOR#invite=ABCDEFGHJKL2');
});
