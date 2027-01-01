/*
 * Purpose: the "Admins" section of the admin panel: the list (name, masked email, last active), removing an admin, and below it the
 *   invites (invites.js).
 * Added: v1.1.0 (profile photos in v1.3.3; inviting moved to invites.js in v1.3.4)
 * Notes: every call goes through `callAdmin` from app.js, so an ended session locks the panel. The page only ever sees masked
 *   emails and opaque admin handles. Removing someone asks for confirmation; you cannot remove yourself or the last admin
 *   (the Worker refuses it too).
 */
import { el, skeleton, errorView, confirmSheet, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, listAdmins, removeAdmin } from '../core/api.js';
import { mountInvites } from './invites.js';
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
      host.replaceChildren(title(), errorView({ error, title: t('error.title'), text: t('admin.admins.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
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

  const invites = el('div', { class: 'adm-invites' });
  function paint() {
    host.replaceChildren(title(), el('ul', { class: 'adm-list' }, admins.map(row)), invites);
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

  load();
  mountInvites(ctx, invites, { callAdmin });
}
