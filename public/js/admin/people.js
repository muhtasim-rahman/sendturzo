/*
 * Purpose: the "Admins" section of the admin panel: the list (name, masked email, last active), removing an admin, and
 *   creating a single-use invite code shown once in a sheet with a copy button.
 * Added: v1.1.0 (the secret admin address in the invite sheet in v1.3.2; profile photos in v1.3.3)
 * Notes: every call goes through `callAdmin` from app.js, so an ended session locks the panel. The page only ever sees masked
 *   emails and opaque admin handles. Removing someone asks for confirmation; you cannot remove yourself or the last admin
 *   (the Worker refuses it too). The secret address is shown with its middle hidden; the copy button gives all of it.
 */
import { el, skeleton, errorView, openSheet, confirmSheet, announce, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, createInvite, listAdmins, removeAdmin } from '../core/api.js';
import { formatRelative } from '../core/format.js';
import { avatar } from './avatar.js';

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function, onMe: (me: object) => void}} options */
export function mountPeople(ctx, host, { callAdmin, onMe }) {
  const { t } = ctx;
  const title = () => el('h2', { id: 'people-title', class: 'adm-h2', text: t('admin.admins.title') });
  let admins = [];

  async function load() {
    host.replaceChildren(title(), skeleton(3));
    try {
      const res = await callAdmin((token) => listAdmins(token));
      admins = res.admins;
      const mine = admins.find((a) => a.me);
      if (mine) onMe(mine);
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      host.replaceChildren(title(), errorView({ title: t('error.title'), text: t('admin.admins.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  function row(admin) {
    const when = admin.t ? t('admin.admins.lastActive', { when: formatRelative(admin.t, Math.floor(Date.now() / 1000), ctx.lang) }) : t('admin.admins.neverActive');
    return el(
      'li',
      { class: 'adm-row' },
      avatar({ name: admin.n, email: admin.l, photo: admin.p }, 36),
      el(
        'div',
        { class: 'adm-row-main adm-grow' },
        el('p', { class: 'adm-person-name' }, admin.n || t('admin.account.signedIn'), admin.me ? el('span', { class: 'adm-you', text: ` (${t('admin.admins.you')})` }) : null),
        el('p', { class: 'adm-muted', text: [admin.l, when].filter(Boolean).join('  ·  ') }),
      ),
      !admin.me && admins.length > 1 ? el('button', { class: 'ui-iconbtn ui-iconbtn-danger', type: 'button', 'aria-label': t('admin.admins.removeLabel', { name: admin.n || admin.l }), on: { click: () => remove(admin) } }, icon('trash-can')) : null,
    );
  }

  function paint() {
    host.replaceChildren(
      title(),
      el('ul', { class: 'adm-list' }, admins.map(row)),
      el('button', { class: 'ui-btn ui-btn-primary adm-wide', type: 'button', on: { click: invite } }, icon('user-plus', { size: 16 }), t('admin.invite.button')),
    );
  }

  async function remove(admin) {
    const yes = await confirmSheet({ title: t('admin.admins.removeTitle'), text: t('admin.admins.removeText', { name: admin.n || admin.l }), confirmLabel: t('admin.admins.remove'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    try {
      await callAdmin((token) => removeAdmin(token, admin.hid));
      announce(t('admin.admins.removed'));
      await load();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) announce(t('hub.errors.generic'));
    }
  }

  async function invite() {
    try {
      const res = await callAdmin((token) => createInvite(token));
      showInvite(res);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      announce(error instanceof ApiError && error.code === 'too_many_invites' ? t('admin.invite.tooMany') : t('hub.errors.generic'));
    }
  }

  /** The secret address: the start and the end are enough to recognise it on screen; copying gives the whole of it. */
  function addressRow(res) {
    if (res.addressState !== 'ok') return el('p', { class: 'ui-hint', text: t(res.addressState === 'mismatch' ? 'admin.invite.addressMismatch' : 'admin.invite.addressOff') });
    const at = res.address.lastIndexOf('/') + 1;
    const path = res.address.slice(at);
    const masked = `${res.address.slice(0, at).replace(/^https?:\/\//, '')}${path.slice(0, 4)}••••••••${path.slice(-4)}`;
    const copy = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.invite.copyAddress') }, icon('copy'));
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(res.address);
        copy.replaceChildren(icon('check'));
        announce(t('common.copied'));
      } catch {
        toast(t('admin.links.copyFailed'), { ms: 4000 });
      }
    });
    return el('div', { class: 'adm-invite' }, el('p', { class: 'ui-label', text: t('admin.invite.address') }), el('div', { class: 'adm-share-address' }, el('span', { class: 'adm-secret', text: masked }), copy), el('p', { class: 'ui-hint', text: t('admin.invite.addressHint') }));
  }

  function showInvite(res) {
    const codeNode = el('p', { class: 'adm-code', text: res.code });
    const copy = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: async () => {
      try {
        await navigator.clipboard.writeText(res.code);
        copy.replaceChildren(icon('check', { size: 16 }), t('common.copied'));
        announce(t('common.copied'));
      } catch {
        const range = document.createRange();
        range.selectNodeContents(codeNode);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } } }, icon('copy', { size: 16 }), t('common.copy'));
    const body = el('div', { class: 'adm-invite' }, el('p', { class: 'adm-text', text: t('admin.invite.text') }), codeNode, el('p', { class: 'adm-muted', text: t('admin.invite.expires') }), el('div', { class: 'ui-actions' }, copy), addressRow(res));
    openSheet({ title: t('admin.invite.title'), body, closeLabel: t('common.close') });
  }

  load();
}
