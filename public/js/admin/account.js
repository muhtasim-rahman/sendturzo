/*
 * Purpose: the "Account" view of the panel: who is signed in (with lock and sign-out-everywhere), the admin list with invites, and the
 *   remembered devices.
 * Added: v1.2.0 (null-safe children in v1.2.1; allowed emails in v1.3.2; profile photo in v1.3.3)
 * Notes: this is what the whole panel was in v1.1; it moved here when the panel got its navigation. Every call goes through
 *   `api.callAdmin` (admin/app.js), so an ended session locks the panel. Nothing here is shown to anyone who has not passed the PIN.
 */
import { add, el, fill, confirmSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { mountPeople } from './people.js';
import { mountDevices } from './devices.js';
import { mountAllow } from './allow.js';
import { avatar } from './avatar.js';

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function, me: object|null, first: boolean, lock: Function, signOut: Function}} api */
export function mountAccount(ctx, host, api) {
  const { t } = ctx;
  const account = el('section', { class: 'adm-section', 'aria-labelledby': 'acct-title' });
  const devicesHost = el('section', { class: 'adm-section', 'aria-labelledby': 'devices-title' });
  const peopleHost = el('section', { class: 'adm-section', 'aria-labelledby': 'people-title' });
  const allowHost = el('section', { class: 'adm-section', 'aria-labelledby': 'allow-title' });

  function paintAccount(mine) {
    const name = (mine && mine.n) || (api.me && api.me.n) || '';
    const email = (mine && mine.l) || (api.me && api.me.l) || '';
    const photo = (mine && mine.p) || (api.me && api.me.p) || '';
    fill(
      account,
      el('h2', { id: 'acct-title', class: 'adm-h2', text: t('admin.account.title') }),
      el(
        'div',
        { class: 'adm-card-flat' },
        el('div', { class: 'adm-person-row' }, avatar({ name, email, photo }, 46), el('div', { class: 'adm-person' }, el('p', { class: 'adm-person-name', text: name || t('admin.account.signedIn') }), email ? el('p', { class: 'adm-muted', text: email }) : null)),
        el(
          'div',
          { class: 'ui-actions' },
          el('button', { class: 'ui-btn', type: 'button', on: { click: () => api.lock('manual') } }, icon('lock', { size: 16 }), t('admin.lock')),
          el('button', { class: 'ui-btn', type: 'button', on: { click: signOut } }, icon('right-from-bracket', { size: 16 }), t('admin.signOutAll')),
        ),
      ),
    );
  }

  async function signOut() {
    const yes = await confirmSheet({ title: t('admin.signOutAll'), text: t('admin.signOutText'), confirmLabel: t('admin.signOutConfirm'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (yes) api.signOut();
  }

  add(host, api.first ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.first') }) : null, account, devicesHost, peopleHost, allowHost);
  paintAccount(null);
  mountDevices(ctx, devicesHost, api);
  mountPeople(ctx, peopleHost, { callAdmin: api.callAdmin, onMe: paintAccount });
  mountAllow(ctx, allowHost, { callAdmin: api.callAdmin });
}
