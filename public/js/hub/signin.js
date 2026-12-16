/*
 * Purpose: the sign-in screen of the hub: Google button, optional invite code, clear error messages. Hands the Google
 *   credential and the door ticket to the Worker and reports the sign-in proof back to hub.js.
 * Added: v1.1.0
 * Notes: nothing here reveals why a sign-in was refused (the Worker answers `denied` for every reason). The invite field is
 *   hidden until asked for, because the code must be entered before the Google step. The screen draws no admin data.
 */
import { el, clear, skeleton, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { brandMark } from '../core/brand.js';
import { ApiError, login } from '../core/api.js';
import { clock } from '../core/idle.js';
import { renderGoogleButton } from './gis.js';

/** Message key and params for an ApiError from sign-in or PIN steps. */
export function messageFor(error) {
  if (!(error instanceof ApiError)) return { key: 'hub.errors.generic' };
  if (error.code === 'denied') return { key: 'hub.errors.denied' };
  if (error.code === 'rate_limited' || error.code === 'locked') return { key: 'hub.errors.rateLimited', params: { time: clock(error.retryAfter) } };
  if (error.code === 'network') return { key: 'hub.errors.network' };
  return { key: 'hub.errors.generic' };
}

/**
 * @param {object} ctx shell context
 * @param {{door: {ticket: string, nonce: string, clientId: string}, notice?: string, onSignedIn: (proof: {pre: string, exp: number}) => void}} options
 * @returns {() => void} cleanup
 */
export function renderSignin(ctx, { door, notice, onSignedIn }) {
  const { t, root } = ctx;
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const host = el('div', { class: 'adm-gsi' }, skeleton(1));
  const inviteInput = el('input', { id: 'invite', class: 'ui-input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '24', inputmode: 'text' });
  const inviteBox = el('div', { class: 'ui-field', hidden: true }, el('label', { for: 'invite', class: 'ui-label', text: t('hub.signin.inviteLabel') }), inviteInput, el('p', { class: 'ui-hint', text: t('hub.signin.inviteHint') }));
  const inviteToggle = el('button', { class: 'ui-linkbtn', type: 'button', 'aria-expanded': 'false', on: { click: () => {
    inviteBox.hidden = !inviteBox.hidden;
    inviteToggle.setAttribute('aria-expanded', String(!inviteBox.hidden));
    if (!inviteBox.hidden) inviteInput.focus();
  } } }, t('hub.signin.invite'));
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
    try {
      const res = await login(door.ticket, credential, inviteInput.value.trim() || undefined);
      if (!gone) onSignedIn({ pre: res.pre, exp: res.exp });
    } catch (error) {
      const msg = messageFor(error);
      say(t(msg.key, msg.params), true);
    } finally {
      busy = false;
    }
  }

  async function drawButton() {
    clear(host);
    host.append(skeleton(1));
    try {
      await renderGoogleButton(host, { clientId: door.clientId, nonce: door.nonce, onCredential, dark: document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches), lang: ctx.lang });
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
      el('div', { class: 'adm-top' }, ctx.langToggle(), ctx.themeToggle()),
      el(
        'section',
        { class: 'adm-card', 'aria-labelledby': 'signin-title' },
        el('div', { class: 'adm-brand' }, brandMark(56)),
        el('h1', { id: 'signin-title', class: 'adm-title', text: t('hub.signin.title') }),
        el('p', { class: 'adm-text', text: t('hub.signin.text') }),
        notice ? el('p', { class: 'adm-notice', role: 'status', text: notice }) : null,
        host,
        inviteToggle,
        inviteBox,
        status,
      ),
    ),
  );
  drawButton();
  return () => {
    gone = true;
  };
}
