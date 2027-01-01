/*
 * Purpose: the "Links" view of the panel: Active and Archived lists of send links with their state and time left, copy and share (QR)
 *   buttons, a menu per link (edit, extend, duplicate, delete), a button for a new link, and the hand-off to the create / edit form.
 * Added: v1.2.0 (Archived, reopen, extend, duplicate and the form as a back-button layer in v1.2.1; pause, resume, archive and restore,
 *   and the whole row as the touch and hover surface, in v1.3.0; the Bin and the quiet refresh in v1.3.2; the Bin as an icon beside the
 *   tabs and an address for each screen in v1.3.3)
 * Notes: a link whose time has ended moves to Archived by itself (the list is checked again every 30 seconds), and the owner can archive a
 *   live link by hand (status `r`). Archived links can be reopened or restored at the same address, extended or duplicated into a new link.
 *   Pause and resume are in the menu (v1.4.0: the row has edit, copy and share); a paused link shows "Paused" to the owner and "closed" to senders. The form is a layer of the panel's back navigation
 *   (core/nav.js): the back button leaves it, and asks first when something is unsaved. A new link needs Drive connected with a main
 *   folder; the Worker enforces it too (`drive_not_ready`). Every call goes through `api.callAdmin`. While the admin is active the list is
 *   read again every 30 seconds (core/live.js) and redrawn only when something changed; that reading does not put off the auto lock.
 */
import { el, fill, skeleton, errorView, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { nav } from '../core/nav.js';
import { ApiError, driveStatus, linkPasscode, listLinks, setLinkStatus } from '../core/api.js';
import { chooseAgain } from './folder-again.js';
import { tick as showTick } from './copy.js';
import { formatLeft, formatMoment, formatRelative } from '../core/format.js';
import { mountLinkForm } from './link-form.js';
import { copyText, openShare, shareUrl } from './link-share.js';
import { closeLinkMenu, deleteWithConfirm, openLinkMenu, openTimeSheet } from './link-actions.js';
import { mountBin } from './bin.js';
import { createLive } from '../core/live.js';
import { shortPath } from '../core/route.js';
import { adminPath } from './routes.js';
import { mountLivePanel } from './live-panel.js';
import { isWide } from './popover.js';

const nowSec = () => Math.floor(Date.now() / 1000);
/** Ended by time, or archived by hand (status `r`): the link is in the Archived tab whatever else it was. */
export const isArchived = (link, now = nowSec()) => link.expires <= now || link.status === 'r';

/** @param {object} ctx @param {HTMLElement} host @param {{callAdmin: Function, go: Function, setTitle: Function, takeInitial: Function}} api */
export function mountLinks(ctx, host, api) {
  const { t } = ctx;
  let links = [];
  let driveReady = false;
  let gone = false;
  let tab = 'active';
  let layer = null;
  let scrollBack = 0;
  let loaded = false;
  let binned = 0;
  let known = '';
  let pending = api.takeInitial?.() || null; // a screen named by the address (v1.3.3)

  async function load() {
    if (!loaded) fill(host, skeleton(4)); // a later reload swaps the list without a flash
    try {
      const [list, drive] = await Promise.all([api.callAdmin((token) => listLinks(token)), api.callAdmin((token) => driveStatus(token))]);
      if (gone) return;
      links = list.links;
      binned = list.binned || 0;
      known = JSON.stringify([list.links, list.binned]);
      driveReady = Boolean(drive.connected && !drive.reconnect); // v1.4.0: a default folder is optional; the editor asks for one
      loaded = true;
      paint();
      openPending();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      fill(host, errorView({ error, title: t('error.title'), text: t('admin.links.loadFailed'), actionLabel: t('error.retry'), onAction: load }));
    }
  }

  /** The quiet look every 30 seconds. `api.peek` does not count as activity, so the panel still locks itself. */
  async function look() {
    if (gone || layer || !loaded || document.querySelector('.ui-sheet-backdrop, .adm-pop')) return;
    const list = await api.peek((token) => listLinks(token));
    const next = JSON.stringify([list.links, list.binned]);
    if (gone || layer || next === known) return;
    known = next;
    links = list.links;
    binned = list.binned || 0;
    paint();
  }

  function openPending() {
    const wanted = pending;
    pending = null;
    if (!wanted || layer) return;
    if (wanted.screen === 'bin') showTab('bin');
    else if (wanted.screen === 'new' && driveReady) openForm(null);
    else if (wanted.screen === 'edit') {
      const link = links.find((l) => l.code === wanted.code);
      if (link) openForm(link);
      else toast(t('admin.links.errors.gone'), { ms: 4000 });
    }
  }

  // v1.4.1: the Bin is the third tab of this page. Its list is made once per visit to the tab, so a redraw does not read it again.
  let binBox = null;
  function binPanel() {
    if (!binBox) {
      binBox = el('div', { role: 'tabpanel', 'aria-labelledby': 'lk-tab-bin' });
      mountBin(ctx, binBox, api, { onChange: () => load(), onCount: (n) => { binned = n; document.querySelector('#lk-tab-bin .adm-tab-count')?.replaceChildren(String(n)); } });
    }
    return binBox;
  }
  function showTab(next) {
    if (tab === next && next !== 'bin') return;
    tab = next;
    binBox = null;
    paint();
  }
  const panel = mountLivePanel(ctx, api);

  /* ---------- the form, as a layer of the back navigation ---------- */
  function closeUi() {
    layer = null;
    api.setTitle(t('admin.nav.links'));
    paint();
    window.scrollTo(0, scrollBack);
  }
  const requestClose = () => {
    if (layer) nav.dismiss(layer);
    else closeUi();
  };
  /* ---------- one link changed: only its row is drawn again ---------- */
  function apply(link) {
    if (!link) return load();
    if (link.deleted) binned++;
    const i = links.findIndex((l) => l.code === link.code);
    const before = i >= 0 ? links[i] : null;
    if (link.deleted) links = links.filter((l) => l.code !== link.code);
    else if (before) links[i] = link;
    else links.unshift(link);
    if (layer) return undefined; // the form is on screen: the list is drawn when it closes
    const node = host.querySelector(`[data-code="${link.code}"]`);
    if (node && before && !link.deleted && isArchived(before) === isArchived(link)) node.replaceWith(row(link, isArchived(link), nowSec()));
    else paint();
    return undefined;
  }

  function openForm(link, template = null) {
    scrollBack = window.scrollY;
    api.setTitle(''); // v1.3.3: the form has its own sticky title bar
    const form = mountLinkForm(ctx, host, api, {
      link,
      template,
      title: t(link ? 'admin.links.editTitle' : template ? 'admin.links.duplicateTitle' : 'admin.links.newTitle'),
      requestClose,
      onDone: (changed, saved) => {
        form.markClean();
        // v1.4.0: after creating, editing or duplicating, the admin always lands on the Active tab.
        if (changed && !saved?.deleted) {
          if (tab !== 'active' || !link) scrollBack = 0;
          tab = 'active';
        }
        if (changed && saved) apply(saved);
        if (layer) nav.dismiss(layer, { force: true });
        else closeUi();
        if (changed && !saved) load();
      },
    });
    layer = nav.push({ kind: 'screen', url: link ? adminPath('links', 'edit', link.code) : adminPath('links', 'new'), dirty: form.isDirty, onPop: closeUi });
    window.scrollTo(0, 0);
  }

  /* ---------- small actions ---------- */
  async function copy(link, button = null) {
    const ok = await copyText(shareUrl(link));
    if (ok) announce(t('common.copied'));
    if (ok && button) return showTick(button); // the button itself says so for a moment
    toast(t(ok ? 'common.copied' : 'admin.links.copyFailed'), { ms: 2500 });
  }
  const addTime = (link) => openTimeSheet(ctx, api, link, { archived: isArchived(link), onDone: apply });
  /** Change the status (a open, p paused, r archived) with one call, say so, and show the new list. */
  async function setStatus(link, status, doneKey, target = {}) {
    try {
      const res = await api.callAdmin((token) => setLinkStatus(token, link.code, status, target));
      toast(t(doneKey), { ms: 3000 });
      announce(t(doneKey));
      apply(res.link);
    } catch (error) {
      // v1.3.4: restoring into a folder that no longer exists: choose another one first.
      if (error instanceof ApiError && error.code === 'folder_gone' && !('folder' in target)) {
        const to = await chooseAgain(ctx, api, link.label || link.code).catch(() => null);
        if (to) await setStatus(link, status, doneKey, to);
        return;
      }
      if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
    }
  }
  /** Bring an archived link back: when its time already ended it needs more time first, so the time sheet opens instead. */
  const restore = (link) => (link.expires <= nowSec() ? addTime(link) : setStatus(link, 'a', 'admin.links.restored'));
  async function remove(link) {
    if (await deleteWithConfirm(ctx, api, link)) apply({ code: link.code, deleted: true });
  }
  const readPasscode = (link) => () => api.callAdmin((token) => linkPasscode(token, link.code));
  const share = (link) => openShare(ctx, link, { readPasscode: readPasscode(link) });
  async function copyPasscode(link) {
    try {
      const { passcode } = await readPasscode(link)();
      if (passcode === null) return toast(t('admin.links.passcodeOld'), { ms: 5000 });
      return toast(t((await copyText(passcode)) ? 'common.copied' : 'admin.links.copyFailed'), { ms: 2500 });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
    }
    return undefined;
  }
  const menu = (link, anchor) =>
    openLinkMenu(ctx, link, {
      archived: isArchived(link),
      anchor,
      edit: () => openForm(link),
      extend: () => addTime(link),
      duplicate: () => openForm(null, link),
      remove: () => remove(link),
      copyPasscode: () => copyPasscode(link),
      pause: () => setStatus(link, 'p', 'admin.links.pausedDone'),
      resume: () => setStatus(link, 'a', 'admin.links.resumedDone'),
      archive: () => setStatus(link, 'r', 'admin.links.archivedDone'),
      // v1.4.1
      copyLink: isWide() ? null : () => copy(link),
      reopen: isArchived(link) && !isWide() ? () => (link.status === 'r' ? restore(link) : addTime(link)) : null,
      sends: () => api.openSends({ code: link.code }),
    });

  /* ---------- drawing ---------- */
  function timeText(link, archived, now) {
    if (archived) return link.status === 'r' ? t('admin.links.archivedByYou') : t('admin.links.endedAgo', { when: formatRelative(link.expires, now, 'en') });
    if (link.state === 'scheduled') return t('admin.links.opensOn', { when: formatMoment(link.opensAt) });
    return formatLeft(link.expires, now);
  }

  function row(link, archived, now) {
    const name = link.label || link.code;
    const manual = link.status === 'r';
    const state = archived ? (manual ? 'archived' : 'expired') : link.state;
    const main = el(
      'button',
      { class: 'adm-link-main', type: 'button', 'aria-label': t(archived ? 'admin.links.menuLabel' : 'admin.links.editLabel', { name }), on: { click: () => (archived ? menu(link) : openForm(link)) } },
      el('span', { class: 'adm-link-top' }, el('span', { class: `adm-dot-state adm-dot-state-${state}`, 'aria-hidden': 'true' }), el('span', { class: 'adm-link-name', text: name })),
      el('span', { class: 'adm-link-url', text: `${location.host}${shortPath(link.code)}` }),
      el('span', { class: 'adm-link-meta' }, el('span', { class: `adm-pill adm-pill-${state}`, text: t(`admin.links.state.${state}`) }), el('span', { class: 'adm-muted', title: formatMoment(link.expires), text: timeText(link, archived, now) }), link.passcode ? icon('key', { size: 14, label: t('admin.links.passcode') }) : null),
    );
    // v1.4.1: on a phone, edit, copy and reopen live in the three-dot menu (the class hides these buttons there).
    const actions = archived
      ? [el('button', { class: 'ui-btn adm-small adm-wide-only', type: 'button', on: { click: () => (manual ? restore(link) : addTime(link)) } }, icon('rotate', { size: 14 }), t(manual ? 'admin.links.restore' : 'admin.links.reopen'))]
      : [
          el('button', { class: 'ui-iconbtn adm-wide-only', type: 'button', 'aria-label': t('admin.links.editLabel', { name }), on: { click: () => openForm(link) } }, icon('pen')),
          el('button', { class: 'ui-iconbtn adm-wide-only', type: 'button', 'aria-label': t('admin.links.copyLabel', { name }), on: { click: (e) => copy(link, e.currentTarget) } }, icon('copy')),
          el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.shareLabel', { name }), on: { click: () => share(link) } }, icon('share-nodes')),
        ];
    actions.push(el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.moreLabel', { name }), 'aria-haspopup': 'true', 'aria-expanded': 'false', on: { click: (e) => menu(link, e.currentTarget) } }, icon('ellipsis')));
    return el('li', { class: `adm-link${archived ? ' is-archived' : ''}`, 'data-code': link.code }, main, el('div', { class: 'adm-link-actions' }, actions));
  }

  const TABS = ['active', 'archived', 'bin'];
  function tabs(counts) {
    const item = (key) =>
      el('button', { class: 'adm-tab', type: 'button', role: 'tab', id: `lk-tab-${key}`, 'aria-selected': String(tab === key), tabindex: tab === key ? '0' : '-1', on: { click: () => showTab(key) } }, el('span', { text: t(key === 'bin' ? 'admin.bin.title' : key === 'active' ? 'admin.links.tabActive' : 'admin.links.tabArchived') }), el('span', { class: 'adm-tab-count', text: String(counts[key]) }));
    const list = el('div', { class: 'adm-tabs', role: 'tablist', 'aria-label': t('admin.links.tabsLabel') }, TABS.map(item));
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      showTab(TABS[(TABS.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : 2)) % 3]);
      document.getElementById(`lk-tab-${tab}`)?.focus();
    });
    return list;
  }

  function emptyView() {
    if (tab === 'archived') return el('div', { class: 'adm-empty' }, el('span', { class: 'adm-empty-icon' }, icon('box-archive', { size: 28 })), el('p', { class: 'adm-person-name', text: t('admin.links.archiveEmptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.links.archiveEmptyText') }));
    return el('div', { class: 'adm-empty' }, el('span', { class: 'adm-empty-icon' }, icon('link', { size: 28 })), el('p', { class: 'adm-person-name', text: t('admin.links.emptyTitle') }), el('p', { class: 'adm-muted', text: t('admin.links.emptyText') }));
  }

  function paint() {
    if (layer || !loaded) return;
    closeLinkMenu(); // its button is about to be replaced
    const now = nowSec();
    const active = links.filter((l) => !isArchived(l, now));
    const archived = links.filter((l) => isArchived(l, now)).sort((a, b) => b.expires - a.expires);
    const shown = tab === 'active' ? active : archived;
    fill(
      host,
      panel.element,
      el(
        'div',
        { class: 'adm-toolbar' },
        el(
          'div',
          { class: 'adm-tabrow' },
          tabs({ active: active.length, archived: archived.length, bin: binned }),
        ),
        el('button', { class: 'ui-btn ui-btn-primary adm-new', type: 'button', 'aria-label': t('admin.links.new'), disabled: driveReady ? null : true, on: { click: () => openForm(null) } }, icon('plus', { size: 16 }), el('span', { class: 'adm-new-text', text: t('admin.links.new') })),
      ),
      driveReady ? null : el('div', { class: 'adm-notice' }, el('p', { class: 'adm-notice-text', text: t('admin.links.needDrive') }), el('button', { class: 'ui-btn', type: 'button', on: { click: () => api.go('drive') } }, icon('cloud', { size: 16 }), t('admin.links.openDrive'))),
      tab === 'bin' ? binPanel() : shown.length ? el('ul', { class: 'adm-list adm-links', role: 'tabpanel', 'aria-labelledby': `lk-tab-${tab}` }, shown.map((link) => row(link, tab === 'archived', now))) : emptyView(),
    );
  }

  load();
  panel.refresh(false);
  // v1.4.1: about every 30 seconds while the page is visible (it stops when hidden; `peek` leaves the auto lock alone).
  const live = createLive({ idle: Infinity, run: async () => { if (!layer && !document.querySelector('.ui-sheet-backdrop, .adm-pop')) await panel.refresh(); await look(); } });
  const tick = setInterval(() => {
    if (!layer && loaded && !document.querySelector('.adm-pop')) paint(); // the time left moves on
  }, 30000);
  return () => {
    gone = true;
    live.stop();
    clearInterval(tick);
    closeLinkMenu();
    if (layer) nav.dismiss(layer, { force: true });
  };
}
