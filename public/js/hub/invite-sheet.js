/*
 * Purpose: the "I have an invite code" sheet of the sign-in screen: step 1 is the code (formatted as it is typed, checked with the
 *   Worker as soon as it is complete), step 2 is "Continue with Google", which stays locked until the code has been accepted.
 * Added: v1.2.0 (the hint after a refused Google sign-in in v1.3.3)
 * Notes: Google's button is an iframe, so it cannot be disabled: until the code is accepted a plain grey button of our own stands in
 *   its place, and the real Google button is drawn only after the check says yes. The check (POST /admin/invite/check) needs the
 *   door ticket, consumes nothing, and answers yes or the generic "denied"; the real check and the single use still happen at
 *   Google sign-in and after the PIN. Every result is shown in one status line that screen readers announce. A late answer for a
 *   code that was edited since is thrown away (`ticket` counter).
 */
import { el, clear, openSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, checkInvite, login } from '../core/api.js';
import { clock } from '../core/idle.js';
import { renderGoogleButton, isDarkTheme } from './gis.js';
import { formatTyping, isCompleteInvite } from './invite-format.js';
import { messageFor } from './errors.js';

/**
 * @param {object} ctx shell context
 * @param {{door: {ticket: string, nonce: string, clientId: string}, onSignedIn: (proof: {pre: string, exp: number}) => void, onClose: () => void}} options
 */
export function openInviteSheet(ctx, { door, onSignedIn, onClose, code = '' }) {
  const { t } = ctx;
  let phase = 'typing'; // typing | checking | ok | bad | limited | offline
  let clean = '';
  let ticket = 0;
  let busy = false;
  let gone = false;
  let retryIn = 0;

  const input = el('input', { id: 'invite-code', class: 'ui-input adm-code-input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', inputmode: 'text', placeholder: 'XXXX-XXXX-XXXX', 'aria-describedby': 'invite-state', 'data-autofocus': true });
  const state = el('p', { id: 'invite-state', class: 'adm-code-state', role: 'status', 'aria-live': 'polite' });
  const again = el('button', { class: 'ui-linkbtn', type: 'button', hidden: true, on: { click: () => run() } }, t('hub.invite.again'));
  const lockedButton = el('button', { class: 'ui-btn adm-gate', type: 'button', disabled: true, 'aria-describedby': 'invite-state' }, icon('lock', { size: 16 }), t('hub.invite.google'));
  const host = el('div', { class: 'adm-gsi', hidden: true });
  const hint = el('p', { class: 'ui-hint adm-signin-hint', hidden: true, text: t('hub.invite.deniedHint') });
  const wipe = el('button', { class: 'ui-linkbtn adm-clear', type: 'button', hidden: true, on: { click: () => { input.value = ''; clean = ''; reset(); } } }, t('hub.invite.clear'));
  const step = (n, title, ...body) => el('section', { class: 'adm-step' }, el('h3', { class: 'adm-step-title' }, el('span', { class: 'adm-step-n', 'aria-hidden': 'true', text: String(n) }), title), ...body);

  const say = (text, kind = '') => {
    state.textContent = text;
    state.className = `adm-code-state${kind ? ` is-${kind}` : ''}`;
    if (text && kind) announce(text);
  };

  function paint() {
    const done = phase === 'ok';
    wipe.hidden = !input.value;
    input.readOnly = done || phase === 'checking';
    again.hidden = phase !== 'offline';
    lockedButton.hidden = done;
    host.hidden = !done;
    if (phase === 'typing') say(clean ? t('hub.invite.count', { count: clean.length }) : t('hub.invite.hint'));
    else if (phase === 'checking') say(t('hub.invite.checking'));
    else if (phase === 'ok') say(t('hub.invite.ok'), 'ok');
    else if (phase === 'bad') say(t('hub.invite.bad'), 'bad');
    else if (phase === 'limited') say(t('hub.errors.rateLimited', { time: clock(retryIn) }), 'bad');
    else say(t('hub.errors.network'), 'bad');
    input.classList.toggle('is-ok', done);
    input.classList.toggle('is-bad', phase === 'bad');
  }

  function reset() {
    ticket++;
    hint.hidden = true;
    phase = 'typing';
    clear(host);
    paint();
    input.focus();
  }

  async function onCredential(credential) {
    if (busy || gone) return;
    busy = true;
    say(t('hub.signin.checking'));
    hint.hidden = true;
    try {
      const res = await login(door.ticket, credential, clean);
      if (gone) return;
      onSignedIn({ pre: res.pre, exp: res.exp });
      sheet.close();
    } catch (error) {
      const msg = messageFor(error);
      say(t(msg.key, msg.params), 'bad');
      hint.hidden = !(error?.code === 'denied');
    } finally {
      busy = false;
    }
  }

  async function drawGoogle() {
    clear(host);
    try {
      await renderGoogleButton(host, { clientId: door.clientId, nonce: door.nonce, onCredential, dark: isDarkTheme(), lang: ctx.lang });
    } catch {
      clear(host);
      host.append(el('p', { class: 'adm-status adm-status-bad', text: t('hub.signin.buttonFailed') }), el('button', { class: 'ui-btn', type: 'button', on: { click: drawGoogle } }, icon('rotate', { size: 16 }), t('hub.signin.retry')));
    }
  }

  async function run() {
    const mine = ++ticket;
    const code = clean;
    phase = 'checking';
    paint();
    try {
      await checkInvite(door.ticket, code);
      if (mine !== ticket || gone) return;
      phase = 'ok';
      paint();
      drawGoogle();
    } catch (error) {
      if (mine !== ticket || gone) return;
      if (error instanceof ApiError && (error.code === 'rate_limited' || error.code === 'locked')) {
        phase = 'limited';
        retryIn = error.retryAfter;
      } else if (error instanceof ApiError && error.code === 'network') phase = 'offline';
      else phase = 'bad';
      paint();
    }
  }

  input.addEventListener('input', () => {
    const next = formatTyping(input.value, input.selectionStart);
    input.value = next.value;
    try {
      input.setSelectionRange(next.caret, next.caret);
    } catch {
      // Some input types refuse a selection; the caret then stays where the browser put it.
    }
    ticket++; // any answer still on its way belongs to the old text
    clean = next.clean;
    phase = 'typing';
    if (isCompleteInvite(clean)) run();
    else paint();
  });

  const sheet = openSheet({
    title: t('hub.invite.title'),
    closeLabel: t('common.close'),
    onClose: () => {
      gone = true;
      onClose();
    },
    body: el(
      'div',
      { class: 'adm-steps' },
      step(1, t('hub.invite.step1'), el('div', { class: 'ui-field' }, el('label', { for: 'invite-code', class: 'ui-label ui-sr', text: t('hub.invite.step1') }), input), state, el('div', { class: 'adm-step-links' }, wipe, again)),
      step(2, t('hub.invite.step2'), lockedButton, host, hint),
    ),
  });
  paint();
  if (code) {
    input.value = code;
    input.dispatchEvent(new Event('input')); // formats it and checks it, exactly as if it had been typed
  }
  return sheet;
}
