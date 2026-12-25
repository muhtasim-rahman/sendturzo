/*
 * Purpose: what the admin can do with one link from the list: the "more" menu, adding time (extend, or reopen for a link that ended)
 *   and delete with a confirmation.
 * Added: v1.2.1 (pause, resume, archive and restore in the menu in v1.3.0; the same button closes its menu in v1.3.2)
 * Notes: adding time sends `extend` (seconds) to the Worker, which adds it to the end of a link that is still open and counts from now
 *   for one that already ended, so "Reopen" and "Extend" are the same call with different words. Every call goes through
 *   `api.callAdmin`. The sheets are layers of the panel's back navigation (core/ui.js openSheet).
 */
import { el, openSheet, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, deleteLink, saveLink } from '../core/api.js';
import { formatLeft, formatMoment } from '../core/format.js';
import { mountDuration } from './duration.js';

const ERRORS = { bad_ttl: 'admin.duration.tooLong', not_found: 'admin.links.errors.gone' };
const nowSec = () => Math.floor(Date.now() / 1000);

/** When the link would end if `seconds` were added now (the same rule the Worker uses). */
export const endAfterExtend = (link, seconds, now = nowSec()) => Math.max(link.expires, now) + seconds;

/**
 * Add time to a link. `archived` only changes the words (Reopen instead of Extend).
 * @param {object} ctx @param {{callAdmin: Function}} api @param {object} link admin view of the link
 * @param {{archived: boolean, onDone: () => void}} options
 */
export function openTimeSheet(ctx, api, link, { archived, onDone }) {
  const { t } = ctx;
  let seconds = null;
  let busy = false;
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const result = el('p', { class: 'adm-endnow' });
  const confirm = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', disabled: true, on: { click: () => submit() } }, icon(archived ? 'rotate' : 'clock', { size: 16 }), t(archived ? 'admin.links.reopen' : 'admin.links.extend'));

  const picker = mountDuration(ctx, {
    value: null,
    base: () => Math.max(link.expires, nowSec()),
    label: t('admin.links.addTime'),
    idPrefix: 'ts',
    onChange: (value) => {
      seconds = value;
      confirm.disabled = !value;
      paintResult();
    },
  });
  function paintResult() {
    result.replaceChildren();
    if (!seconds) return;
    result.append(icon('calendar-days', { size: 16 }), el('span', { text: t('admin.links.newEnd', { when: formatMoment(endAfterExtend(link, seconds)) }) }));
  }

  async function submit() {
    if (busy || !seconds) return;
    busy = true;
    confirm.disabled = true;
    status.classList.remove('adm-status-bad');
    status.textContent = t('admin.links.saving');
    try {
      const res = await api.callAdmin((token) => saveLink(token, { orig: link.code, extend: seconds }));
      sheet.close();
      toast(t(archived ? 'admin.links.reopened' : 'admin.links.extended'), { ms: 3500 });
      announce(t(archived ? 'admin.links.reopened' : 'admin.links.extended'));
      onDone(res.link);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      const key = error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'hub.errors.generic';
      status.classList.add('adm-status-bad');
      status.textContent = t(key);
      announce(t(key));
      confirm.disabled = !seconds;
    } finally {
      busy = false;
    }
  }

  const left = formatLeft(link.expires, nowSec());
  const body = el(
    'div',
    { class: 'adm-timesheet' },
    el('p', { class: 'adm-endnow' }, icon('clock', { size: 16 }), el('span', { text: left ? t('admin.links.endsAt', { when: formatMoment(link.expires) }) : t('admin.links.endedAt', { when: formatMoment(link.expires) }) }), left ? el('span', { class: 'adm-muted', text: ` (${left})` }) : null),
    el('p', { class: 'ui-hint', text: t(archived ? 'admin.links.reopenHint' : 'admin.links.extendHint') }),
    picker.element,
    result,
    status,
    el('div', { class: 'ui-actions adm-sheet-actions' }, confirm),
  );
  const sheet = openSheet({ title: t(archived ? 'admin.links.reopenTitle' : 'admin.links.extendTitle'), body, closeLabel: t('common.close') });
  return sheet;
}

/** Delete one link after asking. Resolves true when it was deleted. */
export async function deleteWithConfirm(ctx, api, link) {
  const { t } = ctx;
  const yes = await confirmSheet({ title: t('admin.links.deleteTitle'), text: t('admin.links.deleteText'), confirmLabel: t('admin.links.delete'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
  if (!yes) return false;
  try {
    await api.callAdmin((token) => deleteLink(token, link.code));
    toast(t('admin.links.deleted'), { ms: 3000 });
    return true;
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
    return false;
  }
}

/** The width from which the list shows more buttons and the menu opens beside its button (the same as admin.css). */
const WIDE = '(min-width: 640px)';

/** The list that is open now, if any, and the button it belongs to. */
let shown = null;
export const closeLinkMenu = () => shown?.close();

/** A small list beside `anchor`; a press anywhere else, the button again, Escape, scrolling or resizing closes it. */
function popover(anchor, rows) {
  const box = el('ul', { class: 'adm-menu adm-pop' }, rows);
  const off = () => {
    if (shown?.anchor === anchor) shown = null;
    box.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('scroll', off, true);
    window.removeEventListener('resize', off);
    window.removeEventListener('popstate', off);
  };
  const outside = (event) => {
    if (!box.contains(event.target) && !anchor.contains(event.target)) off();
  };
  const key = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    off();
    anchor.focus();
  };
  document.body.append(box);
  const at = anchor.getBoundingClientRect();
  const height = box.offsetHeight;
  box.style.right = `${Math.max(8, document.documentElement.clientWidth - at.right)}px`;
  box.style.top = `${at.bottom + height + 8 > window.innerHeight ? Math.max(8, at.top - height - 4) : at.bottom + 4}px`;
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('scroll', off, true);
  window.addEventListener('resize', off);
  window.addEventListener('popstate', off);
  box.querySelector('button')?.focus({ preventScroll: true });
  shown = { close: off, anchor };
  return shown;
}

/**
 * The "more" menu of a link: only what has no button of its own in the row. A sheet on a phone, a small list beside the button when the
 * screen is wide.
 * @param {object} ctx
 * @param {object} link
 * @param {{archived: boolean, anchor?: HTMLElement, edit: Function, extend: Function, duplicate: Function, remove: Function, pause: Function, resume: Function, archive: Function}} actions
 */
export function openLinkMenu(ctx, link, { archived, anchor, edit, extend, duplicate, remove, pause, resume, archive }) {
  const { t } = ctx;
  // v1.3.2: the three dots pressed again close their own menu (before, a second one opened on top of it).
  if (anchor && shown?.anchor === anchor) return shown.close();
  const wide = Boolean(anchor) && window.matchMedia(WIDE).matches;
  let open = null;
  const item = (iconName, label, hint, run, danger = false) =>
    el('li', {}, el('button', { class: `adm-menu-item${danger ? ' is-danger' : ''}`, type: 'button', on: { click: () => { open.close(); run(); } } }, el('span', { class: 'adm-menu-icon' }, icon(iconName, { size: 18 })), el('span', { class: 'adm-menu-text' }, el('span', { class: 'adm-menu-label', text: label }), hint && !wide ? el('span', { class: 'adm-muted', text: hint }) : null)));
  const paused = link.status === 'p' || link.status === 'x';
  const common = [item('copy', t('admin.links.duplicate'), t('admin.links.duplicateHint'), duplicate)];
  const rows = archived
    ? [item('pen', t('admin.links.editTitle'), '', edit), ...common, item('trash-can', t('admin.links.delete'), '', remove, true)]
    : [
        item('pen', t('admin.links.editTitle'), '', edit),
        // Pause has its own button on a wide screen.
        window.matchMedia(WIDE).matches ? null : paused ? item('play', t('admin.links.resume'), t('admin.links.resumeHint'), resume) : item('pause', t('admin.links.pause'), t('admin.links.pauseHint'), pause),
        item('clock', t('admin.links.extend'), t('admin.links.extendHint'), extend),
        ...common,
        item('box-archive', t('admin.links.archive'), t('admin.links.archiveHint'), archive),
        item('trash-can', t('admin.links.delete'), '', remove, true),
      ].filter(Boolean);
  open = wide ? popover(anchor, rows) : openSheet({ title: link.label || link.code, body: el('ul', { class: 'adm-menu' }, rows), closeLabel: t('common.close') });
  return open;
}
