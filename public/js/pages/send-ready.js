/*
 * Purpose: draw what a sender sees for a link: the "ready" screen, or the plain message for an invalid, expired, paused or stopped link.
 * Added: v1.2.0
 * Notes: shared by the real page (pages/send.js) and by the live preview in the admin link form, so the preview is the same drawing, not
 *   a copy of it. It takes the link's PUBLIC view only (the Worker never sends more) and a translate function, so the preview can be shown
 *   in the link's own language. Uploading itself arrives in v1.3: until then the file button is present but switched off and says so.
 */
import { el, clear } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { formatDay } from '../core/format.js';

const STATE_ICONS = { invalid: 'link-slash', expired: 'clock', paused: 'pause', stopped: 'stop' };

function field({ id, label, required, control, hint }) {
  return el('div', { class: 'ui-field snd-field' }, el('label', { class: 'ui-label', for: id }, label, required ? el('span', { class: 'snd-req', 'aria-hidden': 'true', text: ' *' }) : null), control, hint ? el('p', { class: 'ui-hint', text: hint }) : null);
}

/**
 * @param {HTMLElement} host where to draw (emptied first)
 * @param {(key: string, params?: object) => string} t translate function of the language to show
 * @param {object} view the public view of a link (`state`, `passcode`, `prefillName`, ...) or `{state: 'invalid'}`
 * @param {{lang: string}} options
 */
export function renderLinkState(host, t, view, { lang }) {
  clear(host);
  if (view.state !== 'ready') {
    const name = STATE_ICONS[view.state] ? view.state : 'invalid';
    host.append(
      el('section', { class: 'snd-card snd-state', 'aria-live': 'polite' }, el('span', { class: 'snd-state-icon' }, icon(STATE_ICONS[name], { size: 28 })), el('h1', { class: 'snd-title', text: t(`send.states.${name}.title`) }), el('p', { class: 'snd-text', text: t(`send.states.${name}.text`) })),
    );
    return;
  }
  const locked = view.lock && (view.prefillName || view.prefillMessage);
  const nameInput = el('input', { id: 'snd-name', class: 'ui-input snd-input', type: 'text', autocomplete: 'name', maxlength: '60', value: view.prefillName || '', readonly: locked && view.prefillName ? true : null });
  const messageInput = el('textarea', { id: 'snd-message', class: 'ui-input snd-input snd-area', rows: '3', maxlength: '200', readonly: locked && view.prefillMessage ? true : null });
  messageInput.value = view.prefillMessage || '';
  const passInput = el('input', { id: 'snd-pass', class: 'ui-input snd-input', type: 'password', autocomplete: 'off', maxlength: '32' });
  const until = formatDay(view.expires, lang);
  host.append(
    el(
      'section',
      { class: 'snd-card', 'aria-labelledby': 'snd-title' },
      el('div', { class: 'snd-brand' }, brandMark(48)),
      el('h1', { id: 'snd-title', class: 'snd-title', text: t('send.ready.title') }),
      el('p', { class: 'snd-text', text: t('send.ready.text') }),
      field({ id: 'snd-name', label: t('send.name'), required: view.requireName, control: nameInput }),
      field({ id: 'snd-message', label: t('send.message'), required: view.requireMessage, control: messageInput }),
      view.passcode ? field({ id: 'snd-pass', label: t('send.passcode'), required: true, control: passInput, hint: t('send.passcodeHint') }) : null,
      el('button', { class: 'ui-btn ui-btn-primary snd-choose', type: 'button', disabled: true }, icon('paper-plane', { size: 16 }), t('send.choose')),
      el('p', { class: 'ui-hint snd-soon', text: t('send.soon') }),
      until ? el('p', { class: 'ui-hint snd-until', text: t('send.until', { date: until }) }) : null,
    ),
  );
}
