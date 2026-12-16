/*
 * Purpose: the admin panel shell shown after the PIN: header (brand, language, theme, lock), your account, the admin list, and
 *   the idle clock that locks the panel after 10 minutes without activity.
 * Added: v1.1.0
 * Notes: imported only after a successful PIN (hub.js) and dropped on every lock. Locking removes all admin content from the
 *   page and the session token from memory and sessionStorage. The session is kept alive with a ping at most once a minute
 *   while the person is active; before any call the token is refreshed if the last ping is old. A 401 from the Worker means
 *   the session ended: the panel locks and the PIN is asked again. Links, Drive and sends come in v1.2 and later.
 */
import { el, clear, skeleton, confirmSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { session as store } from '../core/store.js';
import { ApiError, refreshSession } from '../core/api.js';
import { idleState, needsRefreshBeforeCall, shouldPing } from '../core/idle.js';
import { mountPeople } from './people.js';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];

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
    for (const name of ACTIVITY) document.removeEventListener(name, touch, true);
    document.removeEventListener('visibilitychange', onVisible);
  }

  const account = el('section', { class: 'adm-section', 'aria-labelledby': 'acct-title' }, el('h2', { id: 'acct-title', class: 'adm-h2', text: t('admin.account.title') }), skeleton(2));
  const peopleHost = el('section', { class: 'adm-section', 'aria-labelledby': 'people-title' });

  function paintAccount(mine) {
    const name = (mine && mine.n) || (me && me.n) || '';
    const email = (mine && mine.l) || (me && me.l) || '';
    account.replaceChildren(
      el('h2', { id: 'acct-title', class: 'adm-h2', text: t('admin.account.title') }),
      el(
        'div',
        { class: 'adm-card-flat' },
        el('div', { class: 'adm-person' }, el('p', { class: 'adm-person-name', text: name || t('admin.account.signedIn') }), email ? el('p', { class: 'adm-muted', text: email }) : null),
        el(
          'div',
          { class: 'ui-actions' },
          el('button', { class: 'ui-btn', type: 'button', on: { click: () => lock('manual') } }, icon('lock', { size: 16 }), t('admin.lock')),
          el('button', { class: 'ui-btn', type: 'button', on: { click: signOut } }, icon('right-from-bracket', { size: 16 }), t('admin.signOutAll')),
        ),
      ),
    );
  }

  async function signOut() {
    const yes = await confirmSheet({ title: t('admin.signOutAll'), text: t('admin.signOutText'), confirmLabel: t('admin.signOutConfirm'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (yes) {
      stop();
      clear(root);
      onSignOut(token);
    }
  }

  clear(root);
  root.append(
    el(
      'div',
      { class: 'adm-app' },
      el(
        'header',
        { class: 'adm-header' },
        el('div', { class: 'adm-header-brand' }, brandMark(28), el('span', { class: 'adm-header-name', text: 'SendTurzo' })),
        el('div', { class: 'adm-header-actions' }, ctx.langToggle(), ctx.themeToggle(), el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.lock'), on: { click: () => lock('manual') } }, icon('lock'))),
      ),
      el(
        'main',
        { class: 'adm-main', id: 'admin-main' },
        el('h1', { class: 'adm-h1', text: t('admin.title') }),
        first ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.first') }) : null,
        account,
        peopleHost,
        el('p', { class: 'adm-muted adm-next', text: t('admin.next') }),
      ),
    ),
  );
  paintAccount(null);
  mountPeople(ctx, peopleHost, { callAdmin, onMe: paintAccount });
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
