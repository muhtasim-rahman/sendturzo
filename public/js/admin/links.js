/*
 * Purpose: the "Links" view of the panel: the list of send links with their state and expiry, copy and share (QR) buttons, a button for a
 *   new link, and the hand-off to the create / edit form. Tells the admin plainly when Drive must be connected first.
 * Added: v1.2.0
 * Notes: the list and the Drive status are loaded together. Tapping a link opens the edit form; the two icon buttons copy the address and
 *   open the share sheet (QR code). A new link needs Drive connected with a main folder; the Worker enforces it too (`drive_not_ready`).
 *   Every call goes through `api.callAdmin`.
 */
import { el, skeleton, errorView, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, driveStatus, listLinks } from '../core/api.js';
import { formatDay } from '../core/format.js';
import { mountLinkForm } from './link-form.js';
import { copyText, openShare, shareUrl } from './link-share.js';

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function, go: Function, setTitle: Function}} api */
export function mountLinks(ctx, host, api) {
  const { t } = ctx;
  let links = [];
  let driveReady = false;
  let gone = false;

  async function load() {
    host.replaceChildren(skeleton(4));
    try {
      const [list, drive] = await Promise.all([api.callAdmin((token) => listLinks(token)), api.callAdmin((token) => driveStatus(token))]);
      if (gone) return;
      links = list.links;
      driveReady = Boolean(drive.connected && drive.folder && !drive.reconnect);
      paint();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      host.replaceChildren(errorView({ title: t('error.title'), text: t('admin.links.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  function openForm(link) {
    api.setTitle(link ? t('admin.links.editTitle') : t('admin.links.newTitle'));
    mountLinkForm(ctx, host, api, {
      link,
      onDone: (reload) => {
        api.setTitle(t('admin.nav.links'));
        if (reload) load();
        else paint();
      },
    });
  }

  async function copy(link) {
    const ok = await copyText(shareUrl(link));
    toast(t(ok ? 'common.copied' : 'admin.links.copyFailed'), { ms: 2500 });
    if (ok) announce(t('common.copied'));
  }

  function row(link) {
    const open = el('button', { class: 'adm-link-main', type: 'button', 'aria-label': t('admin.links.editLabel', { name: link.label || link.code }), on: { click: () => openForm(link) } },
      el('span', { class: 'adm-link-name', text: link.label || link.code }),
      el('span', { class: 'adm-link-url', text: `${location.host}/${link.code}` }),
      el('span', { class: 'adm-link-meta' }, el('span', { class: `adm-pill adm-pill-${link.state}`, text: t(`admin.links.state.${link.state}`) }), link.state === 'expired' ? null : el('span', { class: 'adm-muted', text: t('admin.links.ends', { date: formatDay(link.expires, ctx.lang) }) }), link.passcode ? icon('key', { size: 14, label: t('admin.links.passcode') }) : null),
    );
    return el('li', { class: 'adm-link' }, open, el('div', { class: 'adm-link-actions' },
      el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.copyLabel', { name: link.label || link.code }), on: { click: () => copy(link) } }, icon('copy')),
      el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.shareLabel', { name: link.label || link.code }), on: { click: () => openShare(ctx, link) } }, icon('qrcode')),
    ));
  }

  function paint() {
    host.replaceChildren(
      driveReady ? null : el('div', { class: 'adm-notice', role: 'status' }, el('p', { class: 'adm-notice-text', text: t('admin.links.needDrive') }), el('button', { class: 'ui-btn', type: 'button', on: { click: () => api.go('drive') } }, icon('cloud', { size: 16 }), t('admin.links.openDrive'))),
      el('button', { class: 'ui-btn ui-btn-primary adm-wide', type: 'button', disabled: driveReady ? null : true, on: { click: () => openForm(null) } }, icon('plus', { size: 16 }), t('admin.links.new')),
      links.length
        ? el('ul', { class: 'adm-list adm-links' }, links.map(row))
        : el('div', { class: 'adm-empty' }, el('span', { class: 'adm-empty-icon' }, icon('link', { size: 28 })), el('p', { class: 'adm-person-name', text: t('admin.links.emptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.links.emptyText') })),
    );
  }

  load();
  return () => {
    gone = true;
  };
}
