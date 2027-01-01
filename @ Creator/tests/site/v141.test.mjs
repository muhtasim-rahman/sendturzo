/*
 * Purpose: tests of the site's pure parts added or changed in v1.4.1.
 * Added: v1.4.1
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readInput } from '../../../public/js/pages/home-code.js';
import { adminPath, parseAdminPath } from '../../../public/js/admin/routes.js';
import { VERSION } from '../../../public/js/core/version.js';

const read = (path) => readFileSync(new URL(`../../../public/${path}`, import.meta.url), 'utf8');
const HERE = 'sendturzo.web.app';

test('home page: an ID or any link of this site opens; another site never does', () => {
  for (const typed of ['abc-123', '  ABC-123 ', 'https://sendturzo.web.app/send/abc-123', 'sendturzo.web.app/abc-123', 'https://sendturzo.web.app/s/abc-123?x=1', 'Send me files: https://sendturzo.web.app/abc-123.', 'https://sendturzo.firebaseapp.com/send/abc-123']) {
    assert.deepEqual(readInput(typed, HERE), { code: 'abc-123' }, typed);
  }
  assert.deepEqual(readInput('', HERE), { error: 'empty' });
  for (const typed of ['https://evil.example/send/abc', 'https://sendturzo.web.app.evil.example/abc', 'https://sendturzo.web.app@evil.example/abc', 'evil.example/abc']) assert.deepEqual(readInput(typed, HERE), { error: 'foreign' }, typed);
  for (const typed of ['two words', 'https://sendturzo.web.app/', 'https://sendturzo.web.app/send/', 'https://sendturzo.web.app/a/b/c', 'a<script>', 'javascript:alert(1)']) assert.deepEqual(readInput(typed, HERE), { error: 'bad' }, typed);
});

test('the install button\'s animation has its own class names, not the drop area\'s', () => {
  const card = read('js/send/install-card.js');
  assert.ok(card.includes('snd-get-arrow') && !/class: 'snd-drop'/.test(card));
  assert.ok(!/\.snd-drop \{ animation:/.test(read('css/send.css')));
});

test('the panel has an address for Sends, and the version shown is the app\'s', () => {
  assert.equal(adminPath('sends'), '/admin/sends');
  assert.equal(parseAdminPath('/admin/sends').view, 'sends');
  assert.equal(parseAdminPath('/admin/bin').screen, 'bin');
  assert.equal(VERSION, JSON.parse(read('app.json')).version);
});

test('notifications only ever open a page of the panel', () => {
  const source = read('sw.js');
  const adminPage = new Function(`${/const adminPage = [^\n]+/.exec(source)[0]}; return adminPage;`)();
  assert.equal(adminPage('/admin/sends'), '/admin/sends');
  for (const url of ['https://evil.example', '//evil.example', '/admin/../x', '/send/abc', undefined]) assert.equal(adminPage(url), '/admin');
});

test('class names of the v1.4.1 styles are not already used by another stylesheet', () => {
  // the install button and the drop area once shared a name; this keeps the new file to itself
  const names = (css) => new Set([...css.matchAll(/^\.(adm-[a-z0-9-]+)/gm)].map((m) => m[1]));
  const mine = names(read('css/admin-control.css'));
  for (const other of ['admin.css', 'admin-share.css', 'admin-drive.css', 'admin-editor.css', 'admin-picker.css', 'admin-stats.css', 'hub.css']) {
    const theirs = names(read(`css/${other}`));
    for (const name of mine) assert.ok(!theirs.has(name) || ['adm-share-sheet', 'adm-tab', 'adm-nav-icon', 'adm-h2'].includes(name), `${name} is also in ${other}`);
  }
});
