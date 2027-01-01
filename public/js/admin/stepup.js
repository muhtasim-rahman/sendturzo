/*
 * Purpose: the PIN popup shown before a sensitive action. It looks like the PIN screen; one right PIN covers the next minute.
 * Added: v1.4.1
 * Notes: the Worker decides what is sensitive (`pin_required`); app.js then opens this and repeats the call. The same wrong-try
 *   counting and lock as at sign-in apply. Only one is open at a time.
 */
import { el, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, stepUp } from '../core/api.js';
import { clock } from '../core/idle.js';
import { PIN_LENGTH, emptyPin, isComplete, pinReduce } from '../hub/pin-state.js';

/** @returns {Promise<{session: string, exp: number}|null>} the fresh session, or null when closed. */
export function askPin(ctx, token) {
  const { t } = ctx;
  return new Promise((resolve) => {
    let state = emptyPin();
    let busy = false;
    let lockedUntil = 0;
    let timer = null;
    let result = null;
    const dots = Array.from({ length: PIN_LENGTH }, () => el('span', { class: 'adm-dot' }));
    const dotsBox = el('div', { class: 'adm-dots', 'aria-hidden': 'true' }, dots);
    const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
    const keys = [];
    const key = (label, on, extra = {}) => {
      const button = el('button', { class: 'adm-key', type: 'button', on: { click: on }, ...extra }, label);
      keys.push(button);
      return button;
    };
    const pad = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(String(n), () => dispatch({ type: 'digit', value: String(n) })));
    pad.push(el('span', { class: 'adm-key-gap', 'aria-hidden': 'true' }), key('0', () => dispatch({ type: 'digit', value: '0' })));
    pad.push(key(icon('delete-left', { size: 20 }), () => dispatch({ type: 'back' }), { class: 'adm-key adm-key-quiet', 'aria-label': t('hub.pin.delete') }));

    const paint = () => {
      dots.forEach((dot, i) => dot.classList.toggle('is-filled', i < state.digits.length));
      keys.forEach((button) => {
        button.disabled = busy || lockedUntil > Date.now();
      });
    };
    const say = (text, bad = false) => {
      status.textContent = text;
      status.classList.toggle('adm-status-bad', bad);
    };
    function lock(seconds) {
      lockedUntil = Date.now() + seconds * 1000;
      const tick = () => {
        const left = Math.ceil((lockedUntil - Date.now()) / 1000);
        if (left > 0) return say(t('hub.pin.locked', { time: clock(left) }), true);
        clearInterval(timer);
        say('');
        return paint();
      };
      tick();
      timer = setInterval(tick, 1000);
    }
    async function send() {
      busy = true;
      paint();
      say(t('hub.pin.checking'));
      try {
        result = await stepUp(token(), state.digits);
        sheet.close();
        return;
      } catch (error) {
        state = emptyPin();
        busy = false;
        if (error instanceof ApiError && error.code === 'locked') lock(error.retryAfter || 60);
        else if (error instanceof ApiError && error.code === 'wrong_pin') say(error.left !== null ? t('hub.pin.wrong', { left: error.left }) : t('hub.pin.wrongPlain'), true);
        else say(t('hub.errors.generic'), true);
      }
      paint();
    }
    function dispatch(action) {
      if (busy || lockedUntil > Date.now()) return;
      state = pinReduce(state, action);
      paint();
      if (isComplete(state)) send();
    }
    const onKey = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^\d$/.test(event.key)) dispatch({ type: 'digit', value: event.key });
      else if (event.key === 'Backspace') dispatch({ type: 'back' });
    };
    document.addEventListener('keydown', onKey);
    const body = el('div', { class: 'adm-stepbody' }, el('p', { class: 'adm-muted', text: t('admin.step.text') }), dotsBox, status, el('div', { class: 'adm-keypad' }, pad));
    const sheet = openSheet({
      title: t('admin.step.title'),
      body,
      closeLabel: t('common.close'),
      className: 'adm-pinpop',
      onClose: () => {
        document.removeEventListener('keydown', onKey);
        clearInterval(timer);
        resolve(result);
      },
    });
  });
}
