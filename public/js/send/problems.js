/*
 * Purpose: files that could not be added, shown as one short line per reason with what to do about it, and the list of names on request.
 * Added: v1.3.1
 * Notes: `groupRefused` is pure (tests/sender.test.mjs). `shortName` keeps the start and the extension of a long name, so a list stays one line each.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';

export function groupRefused(refused) {
  const groups = new Map();
  for (const r of refused) {
    if (!groups.has(r.reason)) groups.set(r.reason, []);
    groups.get(r.reason).push(r.name);
  }
  return [...groups].map(([reason, names]) => ({ reason, names }));
}

export function shortName(name, max = 36) {
  if (name.length <= max) return name;
  const tail = Math.min(14, Math.floor(max / 2));
  return `${name.slice(0, max - tail - 1)}…${name.slice(-tail)}`;
}

/**
 * @param {(key: string, params?: object) => string} t
 * @param {{refused: Array<{name: string, reason: string}>, limits: object, again: boolean, open: Set<string>, onDismiss: (reason: string) => void}} options
 */
export function refusedCards(t, { refused, limits, again, open, onDismiss }) {
  const params = { files: limits.files, total: formatBytes(limits.total), size: formatBytes(limits.fileSize) };
  return groupRefused(refused).map(({ reason, names }) => {
    const later = again && (reason === 'too_many_files' || reason === 'too_big_total');
    const list = el('ul', { class: 'snd-refused-list', hidden: !open.has(reason) }, names.map((n) => el('li', { title: n, text: shortName(n) })));
    const toggle = el('button', { class: 'snd-refused-head', type: 'button', 'aria-expanded': String(open.has(reason)) }, icon('circle-info', { size: 18 }), el('span', { class: 'snd-refused-text' }, el('strong', { text: t(`send.group.${reason}.title`, { count: names.length }) }), el('span', { text: t(`send.group.${reason}.${later ? 'later' : 'help'}`, params) })), el('span', { class: 'snd-refused-more', text: t('send.group.show') }));
    toggle.addEventListener('click', () => {
      const show = list.hidden;
      list.hidden = !show;
      toggle.setAttribute('aria-expanded', String(show));
      if (show) open.add(reason);
      else open.delete(reason);
    });
    const dismiss = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('common.close'), on: { click: () => onDismiss(reason) } }, icon('xmark', { size: 14 }));
    return el('div', { class: 'snd-refused', role: 'alert' }, el('div', { class: 'snd-refused-row' }, toggle, dismiss), list);
  });
}
