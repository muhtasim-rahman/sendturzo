/*
 * Purpose: the small screens of the sender's page that are not about files: a link that cannot be used (invalid, expired, paused, stopped, full,
 *   not open yet, this device's limit reached) and the passcode question.
 * Added: v1.3.0 (rebuilt in v1.3.2: the passcode question is a real form a password manager can save; the hourly limit in v1.3.3)
 * Notes: the words never say more than the link's public state allows: an archived link looks "stopped", an unknown or removed code looks
 *   "invalid". Dates are written in the page language with Latin digits (open decision O-03). The passcode form carries the link's address as
 *   a hidden user name, so a browser's password manager can keep one passcode per link; where the browser has PasswordCredential it is asked
 *   to save directly after the passcode was accepted.
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';

const STATE_ICONS = { invalid: 'link-slash', expired: 'clock', paused: 'pause', stopped: 'stop', full: 'user-group', scheduled: 'calendar-days', device_full: 'mobile-screen', device_wait: 'clock' };

/** A date and time in the page language, Latin digits, the device's own time zone. */
export function whenText(sec, lang) {
  try {
    return new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD-u-nu-latn' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sec * 1000));
  } catch {
    return '';
  }
}

/** A link that cannot take files: one card with an icon, a title and a sentence. */
export function renderClosed(host, t, view, { lang }) {
  clear(host);
  const name = STATE_ICONS[view.state] ? view.state : 'invalid';
  host.append(
    el(
      'section',
      { class: 'snd-card snd-state', 'aria-live': 'polite' },
      el('span', { class: 'snd-badge' }, icon(STATE_ICONS[name], { size: 26 })),
      el('h1', { class: 'snd-title', text: t(`send.states.${name}.title`) }),
      el('p', { class: 'snd-text', text: t(`send.states.${name}.text`, { date: view.opensAt ? whenText(view.opensAt, lang) : '', time: view.again ? whenText(view.again, lang) : '' }) }),
    ),
  );
}

/** Ask the browser's password manager to keep this passcode under the link's address. Never fails. */
function offerToSave(code, password) {
  try {
    if (window.PasswordCredential && navigator.credentials?.store) navigator.credentials.store(new window.PasswordCredential({ id: code, password, name: `SendTurzo ${code}` })).catch(() => {});
  } catch {
    // the form below still lets the browser offer it by itself
  }
}

/**
 * The passcode question. `onSubmit(passcode)` resolves with nothing when it worked, or rejects with an Error whose message is a send.errors key.
 */
export function renderPasscode(host, t, { code, onSubmit }) {
  clear(host);
  const user = el('input', { class: 'snd-user', type: 'text', name: 'username', autocomplete: 'username', value: code, readonly: true, tabindex: '-1' });
  const input = el('input', { id: 'snd-pass', class: 'ui-input snd-input', type: 'password', name: 'password', autocomplete: 'current-password', maxlength: '32', 'aria-describedby': 'snd-pass-hint' });
  const peek = el('button', { class: 'ui-iconbtn snd-peek', type: 'button', 'aria-pressed': 'false', 'aria-label': t('send.passcodeShow') }, icon('eye', { size: 16 }));
  peek.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    peek.setAttribute('aria-pressed', String(show));
    input.focus();
  });
  const problem = el('p', { class: 'snd-problem', role: 'alert', hidden: true });
  const button = el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'submit' }, icon('lock-open', { size: 16 }), t('send.passcodeOpen'));
  const form = el(
    'form',
    { class: 'snd-pass-form', method: 'post', novalidate: true },
    user,
    el('div', { class: 'ui-field snd-field' }, el('label', { class: 'ui-label', for: 'snd-pass', text: t('send.passcode') }), el('div', { class: 'snd-pass-row' }, input, peek), el('p', { id: 'snd-pass-hint', class: 'ui-hint', text: t('send.passcodeHint') })),
    problem,
    button,
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = input.value;
    if (!value.trim()) return input.focus();
    button.disabled = true;
    problem.hidden = true;
    try {
      await onSubmit(value);
      offerToSave(code, value);
    } catch (error) {
      problem.textContent = t(`send.errors.${error.message}`);
      problem.hidden = false;
      button.disabled = false;
      input.select();
    }
  });
  host.append(
    el(
      'section',
      { class: 'snd-card snd-gate', 'aria-labelledby': 'snd-title' },
      el('span', { class: 'snd-badge' }, icon('key', { size: 24 })),
      el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.passcodeTitle') }),
      el('p', { class: 'snd-text', text: t('send.passcodeText') }),
      form,
    ),
  );
  input.focus();
}
