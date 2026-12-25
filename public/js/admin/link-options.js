/*
 * Purpose: the folded parts of the link editor: the sender's form, the limits, and the passcode and note.
 * Added: v1.3.0 (limits, note and opening time); rebuilt in v1.3.2 (the opening time moved to the editor's "Time" block)
 * Notes: each part writes into the editor's state object `s` and says in its closed line what is set, so nothing hides by accident. Sizes
 *   are chosen from a short list; counts are digits only. 0 means "the default": no size cap, 100 files, 20 GB in one send, any number of
 *   sends. The Worker checks every value again (links.js) and enforces the limits when a sender starts a send; nothing here is a security
 *   check.
 */
import { el, fill } from '../core/ui.js';
import { formatBytes } from '../core/format.js';
import { field, fold, textInput, toggle } from './form-parts.js';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
export const FILE_SIZES = [0, 50 * MB, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB];
export const TOTAL_SIZES = [0, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB, 20 * GB, 50 * GB];
/** Digits only, at most `max`; anything else gives 0. */
export const countOf = (value, max) => Math.min(max, Math.max(0, Number.parseInt(String(value).replace(/\D/g, ''), 10) || 0));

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

export function senderPart(ctx, s) {
  const { t } = ctx;
  const lockRow = el('div', {});
  let part = null;
  const changed = () => {
    lockRow.hidden = !(s.prefillName || s.prefillMessage);
    part?.paint();
  };
  const set = (key) => (value) => {
    s[key] = value;
    changed();
  };
  fill(lockRow, toggle('lf-lock', t('admin.links.lock'), '', s.lock, set('lock')));
  const summary = () => [s.requireName ? t('admin.links.sum.name') : '', s.requireMessage ? t('admin.links.sum.message') : '', s.prefillName || s.prefillMessage ? t('admin.links.sum.prefilled') : ''].filter(Boolean).join(', ');
  part = fold(
    t('admin.links.groupSender'),
    'user',
    { summary, empty: t('admin.links.sum.optional'), open: Boolean(summary()) },
    toggle('lf-rn', t('admin.links.requireName'), '', s.requireName, set('requireName')),
    toggle('lf-rm', t('admin.links.requireMessage'), '', s.requireMessage, set('requireMessage')),
    el('div', { class: 'adm-two' }, field('lf-pn', t('admin.links.prefillName'), textInput('lf-pn', s.prefillName, set('prefillName'), { maxlength: '60' })), field('lf-pm', t('admin.links.prefillMessage'), textInput('lf-pm', s.prefillMessage, set('prefillMessage'), { maxlength: '200' }))),
    lockRow,
  );
  changed();
  return part.element;
}

export function limitsPart(ctx, s) {
  const { t } = ctx;
  let part = null;
  const set = (key) => (value) => {
    s[key] = value;
    part.paint();
  };
  const summary = () =>
    [
      s.limitFileSize ? t('admin.links.sum.each', { size: formatBytes(s.limitFileSize) }) : '',
      s.limitFiles ? t('admin.links.sum.files', { n: s.limitFiles }) : '',
      s.limitTotal ? t('admin.links.sum.total', { size: formatBytes(s.limitTotal) }) : '',
      s.maxSends ? t('admin.links.sum.sends', { n: s.maxSends }) : '',
      s.maxPerDevice ? t('admin.links.sum.device', { n: s.maxPerDevice }) : '',
    ]
      .filter(Boolean)
      .join(', ');
  part = fold(
    t('admin.links.groupLimits'),
    'sliders',
    { summary, empty: t('admin.links.sum.none'), open: Boolean(summary()) },
    el(
      'div',
      { class: 'adm-two' },
      field('lf-lim-size', t('admin.links.limitFile'), sizeSelect('lf-lim-size', FILE_SIZES, s.limitFileSize, t('admin.links.limitNone'), set('limitFileSize'))),
      field('lf-lim-files', t('admin.links.limitFiles'), countInput('lf-lim-files', s.limitFiles, 1000, '100', set('limitFiles'))),
      field('lf-lim-total', t('admin.links.limitTotal'), sizeSelect('lf-lim-total', TOTAL_SIZES, s.limitTotal, t('admin.links.limitTotalDefault'), set('limitTotal'))),
      el('div', {}),
      field('lf-lim-sends', t('admin.links.limitSends'), countInput('lf-lim-sends', s.maxSends, 10000, t('admin.links.limitSendsNone'), set('maxSends'))),
      field('lf-lim-device', t('admin.links.limitDevice'), countInput('lf-lim-device', s.maxPerDevice, 10000, t('admin.links.limitSendsNone'), set('maxPerDevice'))),
    ),
    el('p', { class: 'ui-hint', text: t('admin.links.limitsHint') }),
  );
  return part.element;
}

export function secretPart(ctx, s, { hasPasscode }) {
  const { t } = ctx;
  let part = null;
  const passBox = el('div', { class: 'adm-pass' });
  function paintPass() {
    const nodes = [toggle('lf-pw-on', t('admin.links.passcode'), t('admin.links.passcodeHint'), s.passcodeOn, (v) => {
      s.passcodeOn = v;
      s.passcode = '';
      paintPass();
      part?.paint();
    })];
    if (s.passcodeOn) {
      nodes.push(textInput('lf-pw', s.passcode, (v) => { s.passcode = v; }, { autocapitalize: 'off', spellcheck: 'false', maxlength: '32', 'aria-label': t('admin.links.passcode'), placeholder: hasPasscode ? t('admin.links.passcodeKeep') : t('admin.links.passcodeNew') }));
    }
    fill(passBox, nodes);
  }
  const note = el('textarea', { id: 'lf-note', class: 'ui-input adm-plain adm-textarea', rows: '2', maxlength: '300', placeholder: t('admin.links.notePlaceholder') });
  note.value = s.note;
  note.addEventListener('input', () => {
    s.note = note.value;
    part.paint();
  });
  const summary = () => [s.passcodeOn ? t('admin.links.sum.passcode') : '', s.note.trim() ? t('admin.links.sum.note') : ''].filter(Boolean).join(', ');
  paintPass();
  part = fold(t('admin.links.groupSecret'), 'key', { summary, empty: t('admin.links.sum.none'), open: Boolean(summary()) }, passBox, field('lf-note', t('admin.links.note'), note, t('admin.links.noteHint')), toggle('lf-note-close', t('admin.links.noteClose'), t('admin.links.noteCloseHint'), s.noteClose, (v) => { s.noteClose = v; }));
  return part.element;
}
