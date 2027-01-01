/*
 * Purpose: the admin page (/admin/): decides which screen to show and moves between them: not found (no door ticket, no
 *   proof), Google sign-in, PIN, and the admin panel. Holds the sign-in proof in sessionStorage via store.js.
 * Added: v1.1.0 as /hub/ (remembered devices added in v1.2.0; the one /admin/ page and the deterrent switch in v1.2.1)
 * Notes: v1.2.0: a browser that holds a remembered-device token needs neither the secret path nor Google to come back: this
 *   page asks the Worker to resume it and goes straight to the PIN. The token is saved
 *   after a PIN when the "remember this device" box is on, and forgotten by "Use another account" and "Sign out of all devices".
 *   Without a valid door ticket, sign-in proof, device token or session, v1.3.3 sends the browser to /send/admin, the same page any
 *   missing link shows, so /admin and everything under it shows nothing about an admin area to a stranger. The admin panel is English only (no language button). The admin code (admin/app.js) is imported only after the PIN succeeds
 *   and is dropped again on every lock. Locking keeps the 12-hour Google proof, so only the PIN is asked again.
 */
import { add, el, clear, closeOverlays, versionTag } from '../core/ui.js';
import { brandMark } from '../core/brand.js';
import { session as store } from '../core/store.js';
import { pin as pinApi, refreshSession, revokeSessions } from '../core/api.js';
import { renderSignin } from './signin.js';
import { renderPin } from './pin.js';
import { dropDevice, getDevice, saveDevice } from './device-store.js';
import { resumeDevice } from './resume.js';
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

  /** v1.3.3: a stranger sees exactly what any link that does not exist shows: the sender's page saying so. */
  function showNotFound(retry = false) {
    if (!retry) return location.replace('/send/admin'); // `admin` is a reserved word, so no link can ever have this address
    show(() => {
      clear(root);
      root.classList.add('ui-entry');
      add(
        root,
        brandMark(72),
        el('h1', { class: 'ui-entry-name', text: 'SendTurzo' }),
        el('p', { class: 'ui-entry-line', text: t('notFound.line') }),
        el('a', { class: 'ui-entry-link', href: '/', text: t('notFound.home') }),
        el('button', { class: 'ui-linkbtn', type: 'button', on: { click: () => location.reload() } }, t('notFound.retry')),
        versionTag(),
      );
    });
  }

  function forget() {
    store.remove(PRE);
    store.remove(SES);
  }

  /** v1.3.4: a first PIN that did not follow within 10 minutes: the sign-up is dropped and starts again from the invite link. */
  function showTimedOut() {
    forget();
    store.remove(DOOR);
    show(() => {
      clear(root);
      root.classList.add('ui-entry');
      add(root, brandMark(72), el('h1', { class: 'ui-entry-name', text: 'SendTurzo' }), el('p', { class: 'ui-entry-line', role: 'status', text: t('hub.pin.signupExpired') }), el('a', { class: 'ui-entry-link', href: '/', text: t('notFound.home') }));
    });
  }
  const signupMode = (entry) => {
    const mode = entry ? readClaims(entry.token).m : '';
    return Boolean(mode) && mode !== 'admin';
  };
  /** The entry markup stays centred until the next screen is ready to take its place (v1.3.4: it no longer jumps to the corner). */
  const leaveEntry = () => root.classList.remove('ui-entry');

  function showSignin(notice, invite = '') {
    const door = store.get(DOOR);
    if (!alive(door)) return showNotFound();
    show(() => {
      leaveEntry();
      return renderSignin(ctx, { door, notice, invite, onSignedIn: ({ pre, exp }) => {
        store.set(PRE, { token: pre, exp });
        showPin();
      } });
    });
  }

  async function showPin(notice) {
    let pre = store.get(PRE);
    if (pre && !alive(pre) && signupMode(pre)) return showTimedOut();
    if (!alive(pre) && getDevice() && (await resumeDevice()) === 'ok') pre = store.get(PRE); // the 12-hour Google proof ran out: a remembered device renews it
    if (!alive(pre)) return showSignin(notice);
    const claims = readClaims(pre.token);
    const signup = signupMode(pre);
    show(() => (leaveEntry(), renderPin(ctx, {
      deadline: signup ? pre.exp : 0,
      onTimeout: showTimedOut,
      email: claims.em || '',
      notice,
      canRemember: !getDevice(),
      submit: (code, remember) => pinApi(pre.token, code, { remember }),
      onUnlocked: (result) => {
        // After a first claim or an invite the Worker hands over a normal 12-hour proof; keep it for the next unlock.
        if (typeof result.pre === 'string') store.set(PRE, { token: result.pre, exp: result.preExp });
        if (typeof result.device === 'string' && Number.isInteger(result.deviceExp)) saveDevice(result.device, result.deviceExp);
        enterApp({ token: result.session, exp: result.exp }, { first: result.first === true, me: result.me });
      },
      onExpired: (denied) => {
        if (signup && !denied) return showTimedOut();
        forget();
        dropDevice(); // a refused proof usually means the admin or the device is gone on the server
        showSignin(denied ? t('hub.errors.denied') : t('hub.pin.expired'));
      },
      onOther: () => {
        forget();
        dropDevice(); // another account takes over this browser: its own device token will replace this one
        showSignin();
      },
    })));
  }

  async function enterApp(proof, extra = {}) {
    store.set(SES, proof);
    const { mountApp } = await import('../admin/app.js');
    stop();
    stop = () => {};
    leaveEntry();
    ctx.deterrent?.refresh(true); // a signed-in admin may use right-click and the inspector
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
    ctx.deterrent?.refresh(false);
    closeOverlays();
    store.remove(SES);
    showPin(reason === 'expired' ? t('hub.pin.sessionEnded') : undefined); // v1.4.1: no notice after an idle lock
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
    dropDevice();
    ctx.deterrent?.refresh(false);
    showSignin(t('admin.signedOut'));
  }

  // Start: a live session (page reload), else a Google proof (locked), else a door ticket, else nothing.
  // v1.3.4: opened through a direct invite link: the sign-up comes first, whatever this browser already holds.
  const invite = store.get('invite');
  if (invite) {
    store.remove('invite');
    if (alive(store.get(DOOR))) return showSignin(undefined, String(invite));
  }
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
  if (getDevice()) {
    const outcome = await resumeDevice();
    if (outcome === 'ok') return showPin();
    if (outcome === 'retry') return showNotFound(true);
  }
  return showNotFound();
}
