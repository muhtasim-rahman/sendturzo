/*
 * Purpose: the v1.3.0 link options in the create / edit form: limits (largest file, most files, most data, most sends), a note shown on
 *   the sender's page, and a time when the link opens.
 * Added: v1.3.0
 * Notes: kept out of link-form.js so that file stays small. It draws three groups into the form and writes the owner's choices into the
 *   form's own state object `s` (limitFileSize, limitFiles, limitTotal, maxSends, note, opensAt, opensTouched). Sizes are chosen from a short
 *   list (no free typing of bytes); counts are digits only. 0 means "the default": no size cap, 100 files, 20 GB in one send, any number of
 *   sends. The Worker checks every value again (links.js) and enforces the limits when a sender starts a send (sends.js); nothing here
 *   is a security check. The opening time is read in the browser's own time zone.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const FILE_SIZES = [0, 50 * MB, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB];
export const TOTAL_SIZES = [0, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB, 20 * GB, 50 * GB];
const pad = (n) => String(n).padStart(2, '0');

/** Epoch seconds to the value of a `datetime-local` input (local time); 0 gives an empty string. */
export function toLocalInput(epoch) {
  if (!epoch) return '';
  const d = new Date(epoch * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The value of a `datetime-local` input to epoch seconds; an empty or broken value gives 0 (open now). */
export function fromLocalInput(value) {
  if (!value) return 0;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

/** Digits only, at most `max`; anything else gives 0. */
export const countOf = (value, max) => Math.min(max, Math.max(0, Number.parseInt(String(value).replace(/\D/g, ''), 10) || 0));

/**
 * @param {object} ctx shell context
 * @param {object} s the form's state (read and written here)
 * @param {{changed: (fn: (v: any) => void) => (v: any) => void, toggle?: Function}} helpers `changed` wraps a setter so the form refreshes the preview
 * @returns {{limits: HTMLElement, note: HTMLElement, opens: HTMLElement}}
 */
export function buildLinkOptions(ctx, s, { changed }) {
  const { t } = ctx;
  const group = (title, ...body) => el('section', { class: 'adm-group' }, el('h3', { class: 'adm-group-title', text: title }), ...body);
  const field = (id, label, control, hint) => el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: id, text: label }), control, hint ? el('p', { class: 'ui-hint', text: hint }) : null);

  function sizeSelect(id, list, value, zeroLabel, onChange) {
    const sizes = list.includes(value) ? list : [...list, value].sort((a, b) => a - b);
    const select = el('select', { id, class: 'ui-input adm-plain' }, sizes.map((n) => el('option', { value: String(n), text: n === 0 ? zeroLabel : formatBytes(n), selected: n === value ? true : null })));
    select.addEventListener('change', () => onChange(Number(select.value)));
    return select;
  }
  function countInput(id, value, max, placeholder, onChange) {
    const input = el('input', { id, class: 'ui-input adm-plain', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '5', placeholder, value: value ? String(value) : '' });
    input.addEventListener('input', () => onChange(countOf(input.value, max)));
    return input;
  }

  const note = el('textarea', { id: 'lf-note', class: 'ui-input adm-plain snd-area', rows: '3', maxlength: '300', placeholder: t('admin.links.notePlaceholder') });
  note.value = s.note;
  note.addEventListener('input', () => changed((v) => { s.note = v; })(note.value));

  const opens = el('input', { id: 'lf-opens', class: 'ui-input adm-plain', type: 'datetime-local', value: toLocalInput(s.opensAt) });
  const clear = el('button', { class: 'ui-btn ui-btn-quiet adm-inline', type: 'button', on: { click: () => { opens.value = ''; s.opensAt = 0; s.opensTouched = true; changed(() => {})(null); } } }, icon('xmark', { size: 16 }), t('admin.links.opensClear'));
  opens.addEventListener('input', () => {
    s.opensAt = fromLocalInput(opens.value);
    s.opensTouched = true;
    changed(() => {})(null);
  });

  return {
    limits: group(
      t('admin.links.groupLimits'),
      field('lf-lim-size', t('admin.links.limitFile'), sizeSelect('lf-lim-size', FILE_SIZES, s.limitFileSize, t('admin.links.limitNone'), changed((v) => { s.limitFileSize = v; })), null),
      field('lf-lim-files', t('admin.links.limitFiles'), countInput('lf-lim-files', s.limitFiles, 1000, '100', changed((v) => { s.limitFiles = v; })), t('admin.links.limitFilesHint')),
      field('lf-lim-total', t('admin.links.limitTotal'), sizeSelect('lf-lim-total', TOTAL_SIZES, s.limitTotal, t('admin.links.limitTotalDefault'), changed((v) => { s.limitTotal = v; })), null),
      field('lf-lim-sends', t('admin.links.limitSends'), countInput('lf-lim-sends', s.maxSends, 10000, t('admin.links.limitSendsNone'), changed((v) => { s.maxSends = v; })), t('admin.links.limitSendsHint')),
    ),
    note: group(t('admin.links.groupNote'), field('lf-note', t('admin.links.note'), note, t('admin.links.noteHint'))),
    opens: group(t('admin.links.groupOpens'), field('lf-opens', t('admin.links.opensAt'), opens, t('admin.links.opensHint')), clear),
  };
}
