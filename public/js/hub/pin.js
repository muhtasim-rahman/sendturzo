/*
 * Purpose: the PIN screen: six dots, an on-screen keypad and hardware-keyboard input, auto-submit on the sixth digit, a clear
 *   wrong-PIN message, and a counting lockout.
 * Added: v1.1.0 (the "remember this device" box added in v1.2.0)
 * Notes: the box is shown only on a browser that has no remembered device yet; it is on by default and is sent with the PIN
 *   (the Worker hands back the device token in the same answer). The screen never sees the PIN's hash and never stores the digits; they live in the reducer state until the attempt is
 *   sent and are cleared straight after. Paste works (a PIN manager may paste it). The Worker decides everything: this file
 *   only shows `wrong_pin` (with tries left), `locked` (with a countdown) and `unauthorized` (go back to Google sign-in).
 *   Haptics are optional and short. Motion respects prefers-reduced-motion in CSS.
 */
import { el, clear, announce, confirmSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { ApiError } from '../core/api.js';
import { clock } from '../core/idle.js';
import { PIN_LENGTH, emptyPin, isComplete, pinReduce } from './pin-state.js';
import { messageFor } from './errors.js';

const buzz = (pattern) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Haptics are optional.
  }
};

/**
 * @param {object} ctx shell context
 * @param {{email?: string, notice?: string, canRemember?: boolean, submit: (code: string, remember: boolean) => Promise<object>, onUnlocked: (result: object) => void, onExpired: (denied: boolean) => void, onOther: () => void}} options
 * @returns {() => void} cleanup
 */
export function renderPin(ctx, { email, notice, canRemember = false, deadline = 0, onTimeout, submit, onUnlocked, onExpired, onOther }) {
  const { t, root } = ctx;
  let state = emptyPin();
  let busy = false;
  let lockedUntil = 0;
  let timer = null;
  let gone = false;

  // v1.3.4: a new admin sees how long is left to enter the PIN.
  const left = el('p', { class: 'ui-hint adm-deadline', hidden: !deadline });
  let deadlineTimer = null;
  const countDown = () => {
    const seconds = Math.ceil((deadline * 1000 - Date.now()) / 1000);
    if (seconds > 0) {
      left.textContent = t('hub.pin.finishIn', { time: clock(seconds) });
      return;
    }
    cleanup();
    onTimeout();
  };

  const dots = Array.from({ length: PIN_LENGTH }, () => el('span', { class: 'adm-dot' }));
  const count = el('span', { class: 'ui-sr', 'aria-live': 'polite' });
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const keys = [];

  const key = (label, on, { aria, wide } = {}) => {
    const button = el('button', { class: wide ? 'adm-key adm-key-quiet' : 'adm-key', type: 'button', 'aria-label': aria, on: { click: on } }, label);
    keys.push(button);
    return button;
  };
  const pad = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(String(n), () => press(String(n))));
  pad.push(el('span', { class: 'adm-key-gap', 'aria-hidden': 'true' }));
  pad.push(key('0', () => press('0')));
  pad.push(key(icon('delete-left', { size: 22 }), () => dispatch({ type: 'back' }), { aria: t('hub.pin.delete'), wide: true }));

  const remember = el('input', { id: 'remember-device', class: 'adm-check', type: 'checkbox', checked: true });
  const dotsBox = el('div', { class: 'adm-dots', role: 'group', 'aria-label': t('hub.pin.title') }, dots);

  function paint() {
    dots.forEach((dot, i) => dot.classList.toggle('is-filled', i < state.digits.length));
    count.textContent = t('hub.pin.digits', { count: state.digits.length });
    const off = busy || lockedUntil > Date.now();
    keys.forEach((button) => {
      button.disabled = off;
    });
  }

  const say = (text, bad = false) => {
    status.textContent = text;
    status.classList.toggle('adm-status-bad', bad);
  };

  function dispatch(action) {
    if (busy || lockedUntil > Date.now()) return;
    state = pinReduce(state, action);
    paint();
    if (action.type === 'digit') buzz(8);
    if (isComplete(state)) send();
  }
  const press = (digit) => dispatch({ type: 'digit', value: digit });

  function startLock(seconds) {
    lockedUntil = Date.now() + seconds * 1000;
    clearInterval(timer);
    const tick = () => {
      const left = Math.ceil((lockedUntil - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(timer);
        say('');
        paint();
        return;
      }
      say(t('hub.pin.locked', { time: clock(left) }), true);
    };
    tick();
    timer = setInterval(tick, 1000);
    paint();
  }

  async function send() {
    const code = state.digits;
    busy = true;
    paint();
    say(t('hub.pin.checking'));
    try {
      const result = await submit(code, canRemember && remember.checked);
      if (gone) return;
      state = emptyPin();
      busy = false;
      cleanup();
      onUnlocked(result);
      return;
    } catch (error) {
      if (gone) return;
      state = emptyPin();
      busy = false;
      buzz([30, 40, 30]);
      dotsBox.classList.remove('is-shake');
      void dotsBox.offsetWidth; // restart the shake animation
      dotsBox.classList.add('is-shake');
      if (error instanceof ApiError && error.code === 'wrong_pin') {
        say(error.left !== null ? t('hub.pin.wrong', { left: error.left }) : t('hub.pin.wrongPlain'), true);
        announce(t('hub.pin.wrongPlain'));
      } else if (error instanceof ApiError && error.code === 'locked') {
        startLock(error.retryAfter || 60);
      } else if (error instanceof ApiError && (error.code === 'unauthorized' || error.code === 'denied')) {
        cleanup();
        onExpired(error.code === 'denied');
        return;
      } else {
        const msg = messageFor(error);
        say(t(msg.key, msg.params), true);
      }
    }
    paint();
  }

  function onKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('.ui-sheet-backdrop')) return;
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === 'Backspace') dispatch({ type: 'back' });
    else if (event.key === 'Escape') dispatch({ type: 'clear' });
  }
  function onPaste(event) {
    if (document.querySelector('.ui-sheet-backdrop')) return;
    const text = event.clipboardData ? event.clipboardData.getData('text') : '';
    if (/\d/.test(text)) {
      event.preventDefault();
      dispatch({ type: 'paste', value: text });
    }
  }
  /** v1.4.0: leaving this account signs the device out, so it is asked first. */
  async function switchAccount() {
    const yes = await confirmSheet({ title: t('hub.pin.otherTitle'), text: t(canRemember ? 'hub.pin.otherText' : 'hub.pin.otherTextRemembered'), confirmLabel: t('hub.pin.otherConfirm'), cancelLabel: t('common.cancel'), closeLabel: t('common.close') });
    if (!yes || gone) return;
    cleanup();
    onOther();
  }
  function cleanup() {
    gone = true;
    clearInterval(timer);
    clearInterval(deadlineTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('paste', onPaste);
  }

  clear(root);
  root.append(
    el(
      'div',
      { class: 'adm-screen' },
      el('div', { class: 'adm-top' }, ctx.themeToggle()),
      el(
        'section',
        { class: 'adm-card adm-card-pin', 'aria-labelledby': 'pin-title' },
        el('div', { class: 'adm-brand' }, brandMark(44)),
        el('h1', { id: 'pin-title', class: 'adm-title', text: t('hub.pin.title') }),
        email ? el('p', { class: 'adm-text', text: t('hub.pin.as', { email }) }) : null,
        notice ? el('p', { class: 'adm-notice', role: 'status', text: notice }) : null,
        dotsBox,
        count,
        status,
        left,
        el('div', { class: 'adm-keypad' }, pad),
        canRemember ? el('label', { class: 'adm-remember', for: 'remember-device' }, remember, el('span', { text: t('hub.pin.remember') })) : null,
        el('button', { class: 'ui-linkbtn', type: 'button', on: { click: () => switchAccount() } }, t('hub.pin.other')),
      ),
    ),
  );
  document.addEventListener('keydown', onKey);
  document.addEventListener('paste', onPaste);
  paint();
  if (deadline) {
    countDown();
    deadlineTimer = setInterval(countDown, 1000);
  }
  return cleanup;
}
