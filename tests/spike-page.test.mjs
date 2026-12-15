/*
 * Purpose: static cross-checks between public/spike/index.html and public/spike/spike.js: every element id the script reads
 *   exists, every data-action has a handler, every handler has a button, and the page loads only its own scripts.
 * Added: v1.0.0
 * Notes: no browser is available in CI, so this catches the typo class of bug (missing id, orphan action) without one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/spike/index.html', import.meta.url), 'utf8');
const script = fs.readFileSync(new URL('../public/spike/spike.js', import.meta.url), 'utf8');

test('every id used by spike.js exists in index.html', () => {
  const used = new Set([...script.matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]));
  const present = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
  assert.ok(used.size >= 10);
  for (const id of used) assert.ok(present.has(id), `missing element #${id}`);
});

test('inspect() ids passed as strings exist too', () => {
  const present = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));
  for (const m of script.matchAll(/inspect\('([\w-]+)'/g)) assert.ok(present.has(m[1]), `missing element #${m[1]}`);
});

test('data-action buttons and ACTIONS handlers match one to one', () => {
  const buttons = new Set([...html.matchAll(/data-action="([\w-]+)"/g)].map((m) => m[1]));
  const block = script.slice(script.indexOf('const ACTIONS = {'), script.indexOf('/* ---------- start'));
  const handlers = new Set([...block.matchAll(/^  (?:'([\w-]+)'|([a-z]+)):?/gm)].map((m) => m[1] || m[2]));
  for (const action of buttons) assert.ok(handlers.has(action), `button "${action}" has no handler`);
  for (const action of handlers) assert.ok(buttons.has(action), `handler "${action}" has no button`);
});

test('page loads only its own module script and local styles', () => {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ['/spike/spike.js']);
  for (const m of html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/g)) assert.ok(m[1].startsWith('/'), `external link ${m[1]}`);
});

test('imported modules exist', () => {
  for (const m of script.matchAll(/from '\.\/([\w-]+\.js)'/g)) assert.ok(fs.existsSync(new URL(`../public/spike/${m[1]}`, import.meta.url)), m[1]);
});
