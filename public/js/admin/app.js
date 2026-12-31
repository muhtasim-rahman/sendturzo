/*
 * Purpose: the admin panel shell shown after the PIN: header (brand, theme, lock), the three views (Links, Drive, Account) with their
 *   navigation (a bar at the bottom on a phone, a column at the side on a wide screen), the app-like back navigation, and the idle
 *   clock that locks the panel after 10 minutes without activity.
 * Added: v1.1.0 (the navigation and the Links and Drive views added in v1.2.0; back navigation and the new layout in v1.2.1; the Drive
 *   result is read before the back navigation starts, and `st-active` counts as activity, in v1.3.0; Analytics and `peek` in v1.3.2;
 *   an address for every page in v1.3.3)
 * Notes: imported only after a successful PIN (hub.js) and dropped on every lock. Locking removes all admin content from the
 *   page and the session token from memory and sessionStorage. The session is kept alive with a ping at most once a minute
 *   while the person is active; before any call the token is refreshed if the last ping is old. A 401 from the Worker means
 *   the session ended: the panel locks and the PIN is asked again. The Drive consent returns to /admin#drive=ok|denied|fail: the result
 *   is shown once and the address is cleaned. Back navigation (core/nav.js): Links is home; Drive and Account are one step above it (back
 *   returns to Links); screens and popups sit above that. Back on Links shows a hint and a second press leaves; unsaved work asks first.
 *   Sends and the inbox come in v1.3 and later.
 */
import { add, el, clear, announce, confirmSheet, toast } from '../core/ui.js';
import { nav } from '../core/nav.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { session as store } from '../core/store.js';
import { ApiError, refreshSession } from '../core/api.js';
import { idleState, needsRefreshBeforeCall, shouldPing } from '../core/idle.js';
import { mountLinks } from './links.js';
import { mountDrive } from './drive.js';
import { mountAccount } from './account.js';
import { mountStats } from './stats.js';
import { adminPath, parseAdminPath } from './routes.js';

// `st-active` is sent by code that works inside a frame the page cannot hear (the Google Picker): browsing there is activity too.
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll', 'st-active'];
const VIEWS = [
  { name: 'links', icon: 'link', mount: mountLinks },
  { name: 'drive', icon: 'cloud', mount: mountDrive },
  { name: 'stats', icon: 'chart-column', mount: mountStats },
  { name: 'account', icon: 'user', mount: mountAccount },
];

/** The result Google's consent screen left in the address (`#drive=ok`), read once and removed. */
function takeDriveResult() {
  const value = new URLSearchParams(location.hash.slice(1)).get('drive');
  if (value === null) return null;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  return ['ok', 'denied', 'fail'].includes(value) ? value : null;
}

/**
 * @param {object} ctx shell context
 * @param {{session: {token: string, exp: number}, first: boolean, me: {n: string, l: string}|null, onLock: (reason: string) => void, onSignOut: (token: string) => void}} options
 * @returns {{unmount: () => void}}
 */
export function mountApp(ctx, { session, first, me, onLock, onSignOut }) {
  const { t, root } = ctx;
  let token = session.token;
  let lastPing = Date.now();
  let lastActive = Date.now();
  let timer = null;
  let ended = false;
  let current = '';
  let stopView = null;
  let tabLayer = null;
  let turn = 0;
  let initial = null; // v1.3.3: the screen named by the address the panel was opened at

  const touch = () => {
    lastActive = Date.now();
  };

  async function ping() {
    try {
      const fresh = await refreshSession(token);
      token = fresh.session;
      lastPing = Date.now();
      store.set('ses', { token, exp: fresh.exp });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) lock('expired');
      else throw error;
    }
  }

  /** Run an admin call with a fresh token. A 401 locks the panel. */
  async function callAdmin(fn) {
    touch();
    if (needsRefreshBeforeCall(lastPing, Date.now())) await ping();
    if (ended) throw new ApiError(401, 'unauthorized');
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) lock('expired');
      throw error;
    }
  }

  /** v1.3.2: a background read: it neither counts as activity nor keeps the session alive, so the auto lock is not put off. */
  async function peek(fn) {
    if (ended) throw new ApiError(401, 'unauthorized');
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) lock('expired');
      throw error;
    }
  }

  function lock(reason) {
    if (ended) return;
    stop();
    clear(root);
    onLock(reason);
  }

  function tick() {
    const now = Date.now();
    if (idleState(lastActive, now).idle) return lock('idle');
    if (shouldPing(lastPing, lastActive, now)) ping().catch(() => {});
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') tick();
  };

  function stop() {
    ended = true;
    clearInterval(timer);
    stopView?.();
    stopView = null;
    nav.destroy();
    for (const name of ACTIVITY) document.removeEventListener(name, touch, true);
    document.removeEventListener('visibilitychange', onVisible);
  }

  const heading = el('h1', { class: 'adm-h1' });
  let content = el('div', { class: 'adm-view' });
  const navButtons = new Map();

  const api = {
    callAdmin,
    peek,
    first,
    me,
    lock,
    signOut: () => {
      stop();
      clear(root);
      onSignOut(token);
    },
    go,
    takeInitial: () => {
      const value = initial;
      initial = null;
      return value;
    },
    setTitle: (text) => {
      heading.textContent = text;
    },
  };

  /** Show a section without touching the history. */
  function show(name) {
    const view = VIEWS.find((v) => v.name === name) || VIEWS[0];
    stopView?.();
    current = view.name;
    for (const [key, button] of navButtons) {
      if (key === current) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    heading.textContent = t(`admin.nav.${view.name}`);
    // v1.3.4: every section draws into its own box. A page that finishes loading after the person has moved on now draws into a box
    // that is no longer on screen, instead of over the page they are looking at.
    const host = el('div', { class: 'adm-view adm-enter' });
    content.replaceWith(host);
    content = host;
    const scoped = { ...api, setTitle: (text) => host.isConnected && api.setTitle(text) };
    stopView = view.mount(ctx, host, scoped) || null;
    window.scrollTo(0, 0);
  }

  /** Change section. Links is home; any other section is one step above it so the back button returns to Links. */
  async function go(name) {
    const view = VIEWS.find((v) => v.name === name) || VIEWS[0];
    if (view.name === current && !nav.depth()) return;
    // Screens and popups opened in the section we are leaving close first (and ask about unsaved work).
    const mine = ++turn;
    if (!(await nav.dismissFrom(tabLayer ? tabLayer.depth + 1 : 2))) return;
    if (ended || mine !== turn) return; // a later tap on another section wins
    show(view.name);
    if (view.name === 'links') {
      const layer = tabLayer;
      tabLayer = null;
      if (layer) nav.dismiss(layer, { force: true });
    } else if (!tabLayer) {
      tabLayer = nav.push({ kind: 'tab', url: adminPath(view.name), onPop: () => { tabLayer = null; if (current !== 'links') show('links'); } });
    } else {
      nav.setUrl(tabLayer, adminPath(view.name));
    }
  }

  const sections = el(
    'nav',
    { class: 'adm-nav', 'aria-label': t('admin.nav.label') },
    VIEWS.map((view) => {
      const button = el('button', { class: 'adm-nav-item', type: 'button', on: { click: () => go(view.name) } }, el('span', { class: 'adm-nav-icon' }, icon(view.icon, { size: 20 })), el('span', { class: 'adm-nav-label', text: t(`admin.nav.${view.name}`) }));
      navButtons.set(view.name, button);
      return button;
    }),
  );

  clear(root);
  add(
    root,
    el(
      'div',
      { class: 'adm-app' },
      el(
        'header',
        { class: 'adm-header' },
        el('div', { class: 'adm-header-brand' }, brandMark(30), el('span', { class: 'adm-header-name', text: 'SendTurzo' })),
        el('div', { class: 'adm-header-actions' }, ctx.themeToggle(), el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.lock'), on: { click: () => lock('manual') } }, icon('lock'))),
      ),
      sections,
      el('main', { class: 'adm-main', id: 'admin-main' }, heading, content),
    ),
  );

  // v1.3.0: read (and remove) the Drive result BEFORE the back navigation starts. It used to run after, and its replaceState(null) wiped the
  // state of the home history entry, so after connecting Drive the first back press was not recognised by nav.js.
  const drive = takeDriveResult();
  const start = parseAdminPath(location.pathname); // read before the history starts over at the home address
  initial = start.screen ? start : null;
  nav.init({
    homeUrl: adminPath('links'),
    onExitHint: () => toast(t('admin.nav.exitHint'), { ms: 2400 }),
    // v1.4.0: a popup may bring its own words (the invite popup does).
    confirmLeave: (ask) => confirmSheet({ title: t('admin.leave.title'), text: t('admin.leave.text'), confirmLabel: t('admin.leave.discard'), cancelLabel: t('admin.leave.keep'), closeLabel: t('common.close'), danger: true, ...(ask && typeof ask === 'object' ? ask : {}) }),
  });
  go(drive ? 'drive' : first ? 'account' : start.view);
  if (drive) toast(t(`admin.drive.result.${drive}`), { ms: 5000 });
  if (first) announce(t('admin.first'));

  for (const name of ACTIVITY) document.addEventListener(name, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisible);
  timer = setInterval(tick, 5000);

  return {
    unmount() {
      stop();
      clear(root);
    },
  };
}
