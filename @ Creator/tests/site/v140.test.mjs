/*
 * Purpose: tests for the pure parts of the v1.4.0 site code: number stepping, the install steps per browser, the media popup's
 *   "hidden for 3 hours", and the sender's content policy for media.
 * Added: v1.4.0
 * Notes: no browser here; the screens themselves were checked in headless Chromium.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { nextValue } from '../../../public/js/core/stepper.js';
import { beside } from '../../../public/js/core/anchor.js';
import { installGuide } from '../../../public/js/send/install-card.js';
import { SNOOZE_SEC, snooze, snoozed } from '../../../public/js/send/media-popup.js';
import * as R from '../../tools/gate/rules.mjs';

test('stepper: up, down, limits, empty and clocks', () => {
  assert.equal(nextValue('5', 1), '6');
  assert.equal(nextValue('5', -1), '4');
  assert.equal(nextValue('', 1, { min: 1 }), '1');
  assert.equal(nextValue('', -1, { min: 1 }), '');
  assert.equal(nextValue('1', -1, { min: 1, emptyBelow: true }), '', 'under 1 means no limit again');
  assert.equal(nextValue('1', -1, { min: 1 }), '1');
  assert.equal(nextValue('100', 1, { max: 100 }), '100');
  assert.equal(nextValue('12.5', 1), '13.5');
  assert.equal(nextValue('59', 1, { min: 0, max: 59, wrap: true, pad: 2 }), '00');
  assert.equal(nextValue('00', -1, { min: 0, max: 59, wrap: true, pad: 2 }), '59');
  assert.equal(nextValue('09', 1, { min: 1, max: 12, wrap: true, pad: 2 }), '10');
  assert.equal(nextValue('abc', 1), 'abc', 'what is not a number is left alone');
});

test('install: the steps fit the browser', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  assert.equal(installGuide(chrome), 'desktop');
  assert.equal(installGuide('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'), 'android');
  assert.equal(installGuide('Mozilla/5.0 (Linux; Android 14) SamsungBrowser/27.0 Chrome/125 Mobile Safari/537.36'), 'samsung');
  assert.equal(installGuide('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1'), 'ios');
  assert.equal(installGuide('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15'), 'safariMac');
  assert.equal(installGuide('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', 5), 'ios', 'an iPad says it is a Mac');
  assert.equal(installGuide('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'), 'firefox');
  assert.equal(installGuide('Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0'), 'firefoxAndroid');
  assert.equal(installGuide('Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36 [FB_IAB/FB4A]'), 'inapp');
});

test('media popup: the close button hides one address for 3 hours', () => {
  const all = snooze({ old: { u: 'x', e: 10 } }, 'abc', 'https://e.com/a.png', 1000);
  assert.equal(all.old, undefined, 'ended entries are dropped');
  assert.equal(snoozed(all, 'abc', 'https://e.com/a.png', 1001), true);
  assert.equal(snoozed(all, 'abc', 'https://e.com/a.png', 1000 + SNOOZE_SEC), false);
  assert.equal(snoozed(all, 'abc', 'https://e.com/new.png', 1001), false, 'a new picture shows at once');
  assert.equal(snoozed(all, 'other', 'https://e.com/a.png', 1001), false);
  assert.equal(snoozed(null, 'abc', 'u', 1), false);
});

test('content policy: any https host only for pictures and video on the sender page; three players as frames', async () => {
  const rule = (source, value) => [{ source, headers: [{ key: 'Content-Security-Policy', value }] }];
  assert.deepEqual(R.checkThirdPartyPaths(rule('/send{,/**}', "img-src 'self' https:; media-src https:; frame-src https://www.youtube-nocookie.com"), ''), []);
  assert.equal(R.checkThirdPartyPaths(rule('/send{,/**}', 'script-src https:'), '').length, 1);
  assert.equal(R.checkThirdPartyPaths(rule('/send{,/**}', 'connect-src https:'), '').length, 1);
  assert.equal(R.checkThirdPartyPaths(rule('/admin{,/**}', 'img-src https:'), '').length, 1);
  assert.equal(R.checkThirdPartyPaths(rule('/send{,/**}', 'frame-src https://evil.example'), '').length, 1);
  const hosting = JSON.parse(await readFile(new URL('../../../firebase.json', import.meta.url))).hosting;
  const csp = (source) => hosting.headers.find((h) => h.source === source).headers.find((h) => h.key === 'Content-Security-Policy').value;
  assert.doesNotMatch(csp('**'), /https:(?!\/\/)/);
  assert.doesNotMatch(csp('/admin{,/**}'), /https:(?!\/\/)/);
  assert.match(csp('/send{,/**}'), /img-src [^;]*https:(;| )/);
});

test('compact popup: under the button, above when there is no room, never in the middle', () => {
  const view = { width: 390, height: 760 };
  const card = { width: 300, height: 160 };
  const under = beside({ top: 100, bottom: 140, left: 330, right: 370 }, card, view);
  assert.deepEqual(under, { left: 70, top: 148, origin: 'right top' });
  const above = beside({ top: 700, bottom: 740, left: 20, right: 60 }, card, view);
  assert.deepEqual(above, { left: 20, top: 532, origin: 'left bottom' });
  const none = beside(null, card, view);
  assert.equal(none.top > view.height / 2, true, 'without a button it sits low');
  const tall = beside({ top: 300, bottom: 340, left: 10, right: 50 }, { width: 300, height: 700 }, view);
  assert.equal(tall.top >= 10 && tall.top + 700 <= 750, true, 'always inside the screen');
});
