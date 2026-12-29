/*
 * Purpose: the sign-in screen of the hub: Google button, a link to the invite sheet, clear error messages. Hands the Google
 *   credential and the door ticket to the Worker and reports the sign-in proof back to hub.js.
 * Added: v1.1.0 (the invite code moved into its own sheet, hub/invite-sheet.js, in v1.2.0; the hint for new people in v1.3.3)
 * Notes: nothing here reveals why a sign-in was refused (the Worker answers `denied` for every reason). The invite code is
 *   entered and checked in the sheet BEFORE its own Google step; this card's button is for people who are already admins (or the
 *   very first one). The screen draws no admin data.
 */
import { el, clear, skeleton, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { login } from '../core/api.js';
import { renderGoogleButton, isDarkTheme, useCredentialHandler } from './gis.js';
import { openInviteSheet } from './invite-sheet.js';
import { messageFor } from './errors.js';

export { messageFor };

/**
 * @param {object} ctx shell context
 * @param {{door: {ticket: string, nonce: string, clientId: string}, notice?: string, onSignedIn: (proof: {pre: string, exp: number}) => void}} options
 * @returns {() => void} cleanup
 */
export function renderSignin(ctx, { door, notice, invite = '', onSignedIn }) {
  const { t, root } = ctx;
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const host = el('div', { class: 'adm-gsi' }, skeleton(1));
  // the sheet borrows Google's callback and gives it back when it closes
  const openInvite = (code = '') => openInviteSheet(ctx, { door, onSignedIn, code, onClose: () => useCredentialHandler(onCredential) });
  const inviteButton = el('button', { class: 'ui-linkbtn', type: 'button', on: { click: () => openInvite() } }, t('hub.signin.invite'));
  const hint = el('p', { class: 'ui-hint adm-signin-hint', hidden: true, text: t('hub.signin.deniedHint') });
  let busy = false;
  let gone = false;

  const say = (text, bad = false) => {
    status.textContent = text;
    status.classList.toggle('adm-status-bad', bad);
    if (text) announce(text);
  };

  async function onCredential(credential) {
    if (busy || gone) return;
    busy = true;
    say(t('hub.signin.checking'));
    hint.hidden = true;
    try {
      const res = await login(door.ticket, credential);
      if (!gone) onSignedIn({ pre: res.pre, exp: res.exp });
    } catch (error) {
      const msg = messageFor(error);
      say(t(msg.key, msg.params), true);
      hint.hidden = !(error?.code === 'denied'); // the same words for every refusal: it says nothing about why
    } finally {
      busy = false;
    }
  }

  async function drawButton() {
    clear(host);
    host.append(skeleton(1));
    try {
      await renderGoogleButton(host, { clientId: door.clientId, nonce: door.nonce, onCredential, dark: isDarkTheme(), lang: ctx.lang });
    } catch {
      clear(host);
      host.append(el('p', { class: 'adm-status adm-status-bad', text: t('hub.signin.buttonFailed') }), el('button', { class: 'ui-btn', type: 'button', on: { click: drawButton } }, icon('rotate', { size: 16 }), t('hub.signin.retry')));
    }
  }

  clear(root);
  root.append(
    el(
      'div',
      { class: 'adm-screen' },
      el('div', { class: 'adm-top' }, ctx.themeToggle()),
      el(
        'section',
        { class: 'adm-card', 'aria-labelledby': 'signin-title' },
        el('div', { class: 'adm-brand' }, brandMark(56)),
        el('h1', { id: 'signin-title', class: 'adm-title', text: t('hub.signin.title') }),
        el('p', { class: 'adm-text', text: t('hub.signin.text') }),
        notice ? el('p', { class: 'adm-notice', role: 'status', text: notice }) : null,
        host,
        inviteButton,
        status,
        hint,
      ),
    ),
  );
  // v1.3.4: the sheet opens by itself for a direct invite link, after the page's own Google button is in place.
  drawButton().then(() => {
    if (invite && !gone) openInvite(invite);
  });
  return () => {
    gone = true;
  };
}
