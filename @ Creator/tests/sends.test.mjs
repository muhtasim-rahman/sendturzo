/*
 * Purpose: tests of the pure rules behind a send: cleaning names, the send's folder name, what is kept about the sender, the limit checks.
 * Added: v1.3.0
 * Notes: no database or network; see send-flow.test.mjs for the routes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDevice, cleanFileName, cleanGeo, cleanMime, cleanText, fileProblem, senderLabel, sendFolderName, stamp, tally } from '../worker/src/sends.js';

test('cleanText: control and direction characters out, spaces folded, cut by characters', () => {
  assert.equal(cleanText('  Rahim \u0007  Uddin\n', 60), 'Rahim Uddin');
  assert.equal(cleanText('a\u202eb', 10), 'a b', 'a right-to-left override cannot hide the end of a name');
  assert.equal(cleanText(5, 10), '');
  assert.equal([...cleanText('\u{20000}'.repeat(50), 10)].length, 10, 'counts characters, not UTF-16 units');
});

test('cleanFileName and cleanMime', () => {
  assert.equal(cleanFileName('a/b\\c.txt'), 'a_b_c.txt');
  assert.equal(cleanFileName('..'), 'file');
  assert.equal(cleanFileName(''), 'file');
  assert.equal(cleanFileName(undefined), 'file');
  assert.equal(cleanFileName('x'.repeat(300)).length, 200);
  assert.equal(cleanMime('Image/JPEG'), 'image/jpeg');
  for (const bad of ['', 'text', 'a/b c', '../x/y', null, 'x'.repeat(200) + '/y']) assert.equal(cleanMime(bad), 'application/octet-stream', String(bad));
});

test('senderLabel and the folder name of a send', () => {
  assert.equal(senderLabel("Rahim's  Photos!"), 'Rahim s Photos');
  assert.equal(senderLabel('   '), 'Sender');
  assert.equal(senderLabel('...--x'), 'x');
  assert.equal(senderLabel('রহিম উদ্দিন'), 'রহিম উদ্দিন', 'any script is kept');
  assert.equal(senderLabel('n'.repeat(80)).length, 30);
  const noon = Date.UTC(2026, 11, 21, 9, 30) / 1000; // 09:30 UTC = 15:30 in Dhaka
  assert.equal(stamp(noon, 'Asia/Dhaka'), '2026-12-21_1530');
  assert.equal(stamp(noon, 'UTC'), '2026-12-21_0930');
  assert.equal(stamp(noon, 'Not/AZone'), '2026-12-21_0930', 'a bad zone falls back to UTC');
  assert.equal(stamp(noon, undefined), '2026-12-21_0930');
  assert.equal(sendFolderName('Rahim', noon, 'Asia/Dhaka'), 'Rahim_2026-12-21_1530');
  assert.equal(sendFolderName('Rahim', noon, 'Asia/Dhaka', 3), 'Rahim_2026-12-21_1530_3');
});

test('what is kept about the device and the connection is short and only the known fields', () => {
  const d = cleanDevice({ pl: 'Win32', sw: 1920, sh: 1080, ln: ['en-US', 'bn', 5, 'x'.repeat(40)], tz: 'Asia/Dhaka', cn: '4g', secret: 'drop me', ua: 'forged' });
  assert.deepEqual(Object.keys(d).sort(), ['cn', 'ln', 'pl', 'sh', 'sw', 'tz']);
  assert.equal(d.ln, 'en-US,bn,xxxxxxxxxxxxxxxx');
  assert.equal(cleanDevice({ sw: -1, sh: 1e9 }).sw, 0);
  assert.deepEqual(cleanDevice(null), { pl: '', sw: 0, sh: 0, ln: '', tz: '', cn: '' });
  assert.deepEqual(cleanGeo({ country: 'bd', region: 'Rangpur', city: 'Saidpur', asOrganization: 'Net', timezone: 'Asia/Dhaka', latitude: '25.7', postalCode: '5310' }), { c: 'BD', r: 'Rangpur', y: 'Saidpur', o: 'Net', z: 'Asia/Dhaka' });
  assert.deepEqual(cleanGeo(undefined), { c: '', r: '', y: '', o: '', z: '' });
});

test('fileProblem and tally: the limits a send is held to', () => {
  const limits = { fileSize: 1000, files: 2, total: 1500 };
  assert.equal(fileProblem(500, { files: 0, bytes: 0 }, limits), null);
  assert.equal(fileProblem(0, { files: 0, bytes: 0 }, limits), 'bad_size');
  assert.equal(fileProblem(1.5, { files: 0, bytes: 0 }, limits), 'bad_size');
  assert.equal(fileProblem(1001, { files: 0, bytes: 0 }, limits), 'too_large');
  assert.equal(fileProblem(10, { files: 2, bytes: 20 }, limits), 'too_many_files');
  assert.equal(fileProblem(900, { files: 1, bytes: 800 }, limits), 'too_big_total');
  assert.equal(fileProblem(1e12, { files: 0, bytes: 0 }, { fileSize: 0, files: 5, total: 1e13 }), null, 'file size 0 means no cap');
  assert.deepEqual(tally({ f: { a: { s: 10, st: 1 }, b: { s: 5, st: 3 }, c: { s: 7, st: 0 }, d: null } }), { files: 2, bytes: 17 });
  assert.deepEqual(tally(null), { files: 0, bytes: 0 });
});
