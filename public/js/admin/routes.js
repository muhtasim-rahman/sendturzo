/*
 * Purpose: the address of every page of the admin panel, both ways: /admin (links), /admin/new, /admin/edit/<code>, /admin/bin,
 *   /admin/drive, /admin/analytics and /admin/account.
 * Added: v1.3.3
 * Notes: pure functions (tests/routes.test.mjs). Firebase sends every /admin/... address to the one admin page (firebase.json), and the
 *   page reads its own address after the PIN. Anything unknown is the links page.
 */
import { CODE_PATTERN } from '../core/route.js';

const SEGMENTS = { sends: 'sends', drive: 'drive', stats: 'analytics', account: 'account' };

export function adminPath(view, screen = '', code = '') {
  if (screen === 'new' || screen === 'bin') return `/admin/${screen}`;
  if (screen === 'edit') return `/admin/edit/${encodeURIComponent(code)}`;
  return SEGMENTS[view] ? `/admin/${SEGMENTS[view]}` : '/admin';
}

/** @returns {{view: 'links'|'sends'|'drive'|'stats'|'account', screen: ''|'new'|'edit'|'bin', code: string}} */
export function parseAdminPath(pathname) {
  const [root, first = '', second = ''] = String(pathname).split('/').filter(Boolean);
  const links = { view: 'links', screen: '', code: '' };
  if (root !== 'admin') return links;
  if (first === 'new' || first === 'bin') return { ...links, screen: first };
  if (first === 'edit') return CODE_PATTERN.test(second) ? { ...links, screen: 'edit', code: second } : links;
  const view = Object.keys(SEGMENTS).find((name) => SEGMENTS[name] === first);
  return view ? { ...links, view } : links;
}
