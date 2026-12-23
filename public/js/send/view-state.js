/*
 * Purpose: the small screens of the sender's page that are not about files: a link that cannot be used (invalid, expired, paused, stopped, full,
 *   not open yet) and the passcode question.
 * Added: v1.3.0 (these were part of send-ready.js before)
 * Notes: the words never say more than the link's public state allows: an archived link looks "stopped", an unknown or removed code looks
 *   "invalid". Dates are written in the page language with Latin digits (open decision O-03). Shared by the real page and the admin's live preview.
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';

const STATE_ICONS = { invalid: 'link-slash', expired: 'clock', paused: 'pause', stopped: 'stop', full: 'user-group', scheduled: 'calendar-days' };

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
      el('span', { class: 'snd-state-icon' }, icon(STATE_ICONS[name], { size: 28 })),
      el('h1', { class: 'snd-title', text: t(`send.states.${name}.title`) }),
      el('p', { class: 'snd-text', text: t(`send.states.${name}.text`, { date: view.opensAt ? whenText(view.opensAt, lang) : '' }) }),
    ),
  );
}

/**
 * The passcode question. `onSubmit(passcode)` resolves with nothing when it worked, or rejects with an Error whose message is a send.errors key.
 */
export function renderPasscode(host, t, { onSubmit }) {
  clear(host);
  const input = el('input', { id: 'snd-pass', class: 'ui-input snd-input', type: 'password', autocomplete: 'off', maxlength: '32', 'aria-describedby': 'snd-pass-hint' });
  const problem = el('p', { class: 'snd-problem', role: 'alert', hidden: true });
  const button = el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button' }, icon('lock-open', { size: 16 }), t('send.passcodeOpen'));
  async function submit() {
    if (!input.value.trim()) return input.focus();
    button.disabled = true;
    problem.hidden = true;
    try {
      await onSubmit(input.value);
    } catch (error) {
      problem.textContent = t(`send.errors.${error.message}`) || t('send.errors.server');
      problem.hidden = false;
      button.disabled = false;
      input.select();
    }
  }
  button.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submit();
  });
  host.append(
    el(
      'section',
      { class: 'snd-app snd-end snd-pass', 'aria-labelledby': 'snd-title' },
      el('span', { class: 'snd-pass-icon' }, icon('key', { size: 34 })),
      el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.passcodeTitle') }),
      el('p', { class: 'snd-text', text: t('send.passcodeText') }),
      el('div', { class: 'ui-field snd-field' }, el('label', { class: 'ui-label', for: 'snd-pass', text: t('send.passcode') }), input, el('p', { id: 'snd-pass-hint', class: 'ui-hint', text: t('send.passcodeHint') })),
      problem,
      el('div', { class: 'snd-dock' }, button),
    ),
  );
  input.focus();
}
