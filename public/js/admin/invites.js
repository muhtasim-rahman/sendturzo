/*
 * Purpose: inviting an admin: how long the code lives, the popup with the code and the two addresses to copy, and the list of codes that
 *   are still waiting, each of which can be revoked.
 * Added: v1.3.4 (the popup was in people.js)
 * Notes: the code and the direct link are shown once, when made: the Worker keeps no readable copy, so the list names a code by its last
 *   four characters. The direct link puts the code after `#`, which browsers never send to a server. v1.4.0: the popup says so as a
 *   warning, asks before closing when nothing was copied, and has two columns on a wide screen.
 */
import { el, fill, openSheet, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, createInvite, listInvites, removeInvite } from '../core/api.js';
import { formatLeft, formatRelative } from '../core/format.js';
import { copyButton } from './copy.js';
import { selectBox } from './select-box.js';

export const LIFETIMES = [300, 600, 900, 1800, 3600, 10800, 21600, 43200, 86400, 172800, 259200, 604800];
export const DEFAULT_LIFETIME = 1800;

/** @returns {[string, number]} the words' key and the number for a lifetime in seconds */
export const lifetimeParts = (seconds) => (seconds < 3600 ? ['minutes', seconds / 60] : seconds < 86400 ? [seconds === 3600 ? 'hour' : 'hours', seconds / 3600] : [seconds === 86400 ? 'day' : 'days', seconds / 86400]);

export const directLink = (address, code) => `${address}#invite=${code.replace(/-/g, '')}`;

export function mountInvites(ctx, host, { callAdmin }) {
  const { t } = ctx;
  let ttl = DEFAULT_LIFETIME;
  let invites = [];
  const list = el('ul', { class: 'adm-list adm-invlist' });
  const failed = (error) => {
    if (!(error instanceof ApiError && error.status === 401)) toast(t(error instanceof ApiError && error.code === 'too_many_invites' ? 'admin.invite.tooMany' : 'hub.errors.generic'), { ms: 4000 });
  };
  const words = (seconds) => {
    const [key, n] = lifetimeParts(seconds);
    return t(`admin.invite.life.${key}`, { n });
  };

  function row(item) {
    const now = Math.floor(Date.now() / 1000);
    const who = item.mine ? t('admin.admins.you') : item.by || t('admin.account.signedIn');
    return el(
      'li',
      { class: 'adm-row' },
      el('span', { class: 'adm-menu-icon' }, icon('ticket', { size: 16 })),
      el('div', { class: 'adm-row-main adm-grow' }, el('p', { class: 'adm-invcode', text: `••••-••••-${item.hint || '••••'}` }), el('p', { class: 'adm-muted', text: `${formatLeft(item.exp, now)}, ${t('admin.invite.by', { name: who, when: item.created ? formatRelative(item.created, now, 'en') : '' })}` })),
      el('button', { class: 'ui-iconbtn ui-iconbtn-danger', type: 'button', 'aria-label': t('admin.invite.revoke'), title: t('admin.invite.revoke'), on: { click: () => revoke(item) } }, icon('trash-can')),
    );
  }

  function paint() {
    const now = Date.now() / 1000;
    const live = invites.filter((i) => i.exp > now);
    fill(list, live.map(row));
    list.hidden = !live.length;
  }

  async function load() {
    try {
      invites = (await callAdmin((token) => listInvites(token))).invites;
      paint();
    } catch (error) {
      failed(error);
    }
  }

  async function revoke(item) {
    const yes = await confirmSheet({ title: t('admin.invite.revokeTitle'), text: t('admin.invite.revokeText'), confirmLabel: t('admin.invite.revoke'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    try {
      await callAdmin((token) => removeInvite(token, item.id));
      announce(t('admin.invite.revoked'));
      await load();
    } catch (error) {
      failed(error);
    }
  }

  const copyRow = (label, shown, value) => el('div', { class: 'ui-field' }, el('p', { class: 'ui-label', text: label }), el('div', { class: 'adm-share-address' }, el('span', { class: 'adm-share-url', text: shown }), copyButton(ctx, value, { label })));

  /** The secret address: the start and the end are enough to recognise it on screen; copying gives the whole of it. */
  function addresses(res) {
    if (res.addressState !== 'ok') return el('p', { class: 'ui-hint', text: t(res.addressState === 'mismatch' ? 'admin.invite.addressMismatch' : 'admin.invite.addressOff') });
    const at = res.address.lastIndexOf('/') + 1;
    const path = res.address.slice(at);
    const masked = `${res.address.slice(0, at).replace(/^https?:\/\//, '')}${path.slice(0, 4)}••••${path.slice(-4)}`;
    return el(
      'div',
      { class: 'adm-invite' },
      copyRow(t('admin.invite.direct'), `${masked}#invite=••••`, directLink(res.address, res.code)),
      el('p', { class: 'ui-hint', text: t('admin.invite.directHint') }),
      copyRow(t('admin.invite.address'), masked, res.address),
      el('p', { class: 'ui-hint', text: t('admin.invite.addressHint') }),
    );
  }

  function show(res) {
    const body = el(
      'div',
      { class: 'adm-invsheet' },
      el('p', { class: 'adm-invwarn', role: 'note' }, icon('triangle-exclamation', { size: 18 }), el('span', {}, el('strong', { text: t('admin.invite.onceTitle') }), ' ', t('admin.invite.onceText'))),
      el(
        'div',
        { class: 'adm-invite' },
        el('p', { class: 'adm-text', text: t('admin.invite.text') }),
        el('p', { class: 'adm-code', text: res.code }),
        el('p', { class: 'adm-muted', text: t('admin.invite.expiresIn', { time: words(ttl) }) }),
        el('div', { class: 'ui-actions' }, copyButton(ctx, res.code, { label: t('admin.invite.copyCode'), text: t('common.copy'), className: 'ui-btn ui-btn-primary' })),
      ),
      el('div', { class: 'adm-invlinks' }, addresses(res)),
    );
    // Any copy button, or copying the text by hand, counts; without that, closing asks first (the code cannot come back).
    let copied = false;
    body.addEventListener('copy', () => { copied = true; });
    body.addEventListener('click', (event) => {
      if (event.target.closest('button')) copied = true;
    });
    const dirty = () => !copied && { title: t('admin.invite.closeTitle'), text: t('admin.invite.closeText'), confirmLabel: t('admin.invite.closeAnyway'), cancelLabel: t('admin.invite.closeStay') };
    openSheet({ title: t('admin.invite.title'), body, closeLabel: t('common.close'), className: 'adm-invite-sheet', dirty });
  }

  const make = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: async () => {
    make.disabled = true;
    try {
      show(await callAdmin((token) => createInvite(token, ttl)));
      await load();
    } catch (error) {
      failed(error);
    } finally {
      make.disabled = false;
    }
  } } }, icon('user-plus', { size: 16 }), t('admin.invite.button'));

  const life = selectBox(ctx, { id: 'invite-life', label: t('admin.invite.validity'), options: LIFETIMES.map((value) => ({ value, label: words(value) })), value: ttl, onChange: (value) => { ttl = value; } });

  fill(host, el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: 'invite-life', text: t('admin.invite.validity') }), el('div', { class: 'adm-invnew' }, life, make)), list);
  list.hidden = true;
  load();
  const tick = setInterval(() => {
    if (!host.isConnected) return clearInterval(tick);
    return paint(); // the time left moves on
  }, 30000);
}
