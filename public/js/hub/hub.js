/*
 * Purpose: the admin hub page (/hub/): decides which screen to show and moves between them: not found (no door ticket, no
 *   proof), Google sign-in, PIN, and the admin panel. Holds the sign-in proof in sessionStorage via store.js.
 * Added: v1.1.0
 * Notes: without a valid door ticket, sign-in proof or session, this page is indistinguishable from the 404 page, so /hub/
 *   shows nothing about an admin area to a stranger. The admin code (admin/app.js) is imported only after the PIN succeeds
 *   and is dropped again on every lock. Locking keeps the 12-hour Google proof, so only the PIN is asked again.
 */
import { el, clear, closeOverlays } from '../core/ui.js';
import { brandMark } from '../core/brand.js';
import { session as store } from '../core/store.js';
import { pin as pinApi, refreshSession, revokeSessions } from '../core/api.js';
import { renderSignin } from './signin.js';
import { renderPin } from './pin.js';
import { readClaims } from './token-view.js';

const DOOR = 'door';
const PRE = 'pre';
const SES = 'ses';
const alive = (entry) => Boolean(entry && Number.isInteger(entry.exp) && entry.exp * 1000 > Date.now());

export async function mount(ctx) {
  const { t, root } = ctx;
  let stop = () => {};
  let app = null;

  const show = (render) => {
    stop();
    stop = render() || (() => {});
  };

  function showNotFound() {
    show(() => {
      clear(root);
      root.classList.add('ui-entry');
      root.append(
        brandMark(72),
        el('h1', { class: 'ui-entry-name', text: 'SendTurzo' }),
        el('p', { class: 'ui-entry-line', text: t('notFound.line') }),
        el('a', { class: 'ui-entry-link', href: '/', text: t('notFound.home') }),
      );
    });
  }

  function forget() {
    store.remove(PRE);
    store.remove(SES);
  }

  function showSignin(notice) {
    root.classList.remove('ui-entry');
    const door = store.get(DOOR);
    if (!alive(door)) return showNotFound();
    show(() => renderSignin(ctx, { door, notice, onSignedIn: ({ pre, exp }) => {
      store.set(PRE, { token: pre, exp });
      showPin();
    } }));
  }

  function showPin(notice) {
    root.classList.remove('ui-entry');
    const pre = store.get(PRE);
    if (!alive(pre)) return showSignin(notice);
    const claims = readClaims(pre.token);
    show(() => renderPin(ctx, {
      email: claims.em || '',
      notice,
      submit: (code) => pinApi(pre.token, code),
      onUnlocked: (result) => {
        // After a first claim or an invite the Worker hands over a normal 12-hour proof; keep it for the next unlock.
        if (typeof result.pre === 'string') store.set(PRE, { token: result.pre, exp: result.preExp });
        enterApp({ token: result.session, exp: result.exp }, { first: result.first === true, me: result.me });
      },
      onExpired: (denied) => {
        forget();
        showSignin(denied ? t('hub.errors.denied') : t('hub.pin.expired'));
      },
      onOther: () => {
        forget();
        showSignin();
      },
    }));
  }

  async function enterApp(proof, extra = {}) {
    store.set(SES, proof);
    root.classList.remove('ui-entry');
    stop();
    stop = () => {};
    const { mountApp } = await import('../admin/app.js');
    app = mountApp(ctx, {
      session: proof,
      first: extra.first === true,
      me: extra.me || null,
      onLock: (reason) => lock(reason),
      onSignOut: signOutAll,
    });
  }

  function lock(reason) {
    app?.unmount();
    app = null;
    closeOverlays();
    store.remove(SES);
    showPin(reason === 'idle' ? t('hub.pin.idle') : reason === 'expired' ? t('hub.pin.sessionEnded') : undefined);
  }

  async function signOutAll(token) {
    try {
      await revokeSessions(token);
    } catch {
      // Even if the Worker cannot be reached the tokens are dropped here; they still expire by themselves within 10 minutes.
    }
    app?.unmount();
    app = null;
    closeOverlays();
    forget();
    showSignin(t('admin.signedOut'));
  }

  // Start: a live session (page reload), else a Google proof (locked), else a door ticket, else nothing.
  const ses = store.get(SES);
  if (alive(ses)) {
    try {
      const fresh = await refreshSession(ses.token);
      return enterApp({ token: fresh.session, exp: fresh.exp });
    } catch {
      store.remove(SES);
    }
  }
  if (alive(store.get(PRE))) return showPin();
  if (alive(store.get(DOOR))) return showSignin();
  return showNotFound();
}
