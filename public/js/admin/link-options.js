/*
 * Purpose: the folded parts of the link editor: the sender's form, the limits, and the passcode and note.
 * Added: v1.3.0 (limits, note and opening time); rebuilt in v1.3.2 (the opening time moved to the editor's "Time" block; own sizes, the
 *   hourly limit and showing a passcode in v1.3.3)
 * Notes: each part writes into the editor's state object `s` and says in its closed line what is set, so nothing hides by accident. Sizes
 *   are chosen from a short list or typed as an own number in MB or GB (-1 in the state = an own size not filled in yet); counts are
 *   digits only. 0 means "the default": no size cap, 100 files, 20 GB in one send, any number of sends, no hourly limit. The Worker checks every value again (links.js) and enforces the limits when a sender starts a send; nothing here is a security
 *   check.
 */
import { el, fill, toast } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError } from '../core/api.js';
import { formatBytes } from '../core/format.js';
import { field, fold, segmented, textInput, toggle } from './form-parts.js';
import { copyText } from './copy.js';
import { selectBox } from './select-box.js';
import { mediaField } from './media-field.js';
import { attachStepper } from '../core/stepper.js';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const LARGEST = 5 * 1024 ** 4; // Drive's own limit for one file (the Worker checks it too)
export const FILE_SIZES = [0, 50 * MB, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB];
export const TOTAL_SIZES = [0, 100 * MB, 500 * MB, GB, 2 * GB, 5 * GB, 10 * GB, 20 * GB, 50 * GB];
/** Digits only, at most `max`; anything else gives 0. */
export const countOf = (value, max) => Math.min(max, Math.max(0, Number.parseInt(String(value).replace(/\D/g, ''), 10) || 0));

/** `12.5` with a unit as bytes; -1 when it is not a usable size. */
export function ownSize(text, unit) {
  const raw = String(text).trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(raw)) return -1;
  const bytes = Math.round(Number(raw) * (unit === 'GB' ? GB : MB));
  return bytes >= 1 && bytes <= LARGEST ? bytes : -1;
}

/** A list of usual sizes plus "Custom", which opens a number box with MB / GB. */
function sizeField(ctx, id, label, list, value, zeroLabel, startUnit, onChange) {
  const { t } = ctx;
  const own = value !== 0 && !list.includes(value);
  let unit = value > 0 ? (value < GB ? 'MB' : 'GB') : startUnit;
  const number = el('input', { id: `${id}-own`, class: 'ui-input adm-plain', type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '8', 'aria-label': t('admin.links.limitCustomLabel', { name: label }), placeholder: t('admin.links.limitCustomPlaceholder'), value: own && value > 0 ? String(Math.round((value / (unit === 'GB' ? GB : MB)) * 100) / 100) : '' });
  const read = () => onChange(ownSize(number.value, unit));
  number.addEventListener('input', read);
  attachStepper(number, { min: 1 }); // v1.4.0
  const units = segmented(`${id}-unit`, t('admin.links.limitUnit'), [{ value: 'MB', label: 'MB' }, { value: 'GB', label: 'GB' }], unit, (v) => {
    unit = v;
    read();
  });
  const box = el('div', { class: 'adm-own', hidden: own ? null : true }, number, units);
  const options = [...list.map((n) => ({ value: n, label: n === 0 ? zeroLabel : formatBytes(n) })), { value: 'own', label: t('admin.links.limitCustom') }];
  const select = selectBox(ctx, { id, label, options, value: own ? 'own' : value, onChange: (picked) => {
    box.hidden = picked !== 'own';
    if (picked !== 'own') return onChange(picked);
    read();
    return number.focus();
  } });
  return el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: id, text: label }), select, box);
}

function countInput(id, value, max, placeholder, onChange) {
  const input = el('input', { id, class: 'ui-input adm-plain', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '5', placeholder, value: value ? String(value) : '' });
  input.addEventListener('input', () => onChange(countOf(input.value, max)));
  attachStepper(input, { min: 1, max, emptyBelow: true }); // v1.4.0: a step under 1 means "no limit" again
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
      s.limitFileSize > 0 ? t('admin.links.sum.each', { size: formatBytes(s.limitFileSize) }) : '',
      s.limitFiles ? t('admin.links.sum.files', { n: s.limitFiles }) : '',
      s.limitTotal > 0 ? t('admin.links.sum.total', { size: formatBytes(s.limitTotal) }) : '',
      s.maxSends ? t('admin.links.sum.sends', { n: s.maxSends }) : '',
      s.maxPerDevice ? t('admin.links.sum.device', { n: s.maxPerDevice }) : '',
      s.maxPerHour ? t('admin.links.sum.hour', { n: s.maxPerHour }) : '',
    ]
      .filter(Boolean)
      .join(', ');
  part = fold(
    t('admin.links.groupLimits'),
    'sliders',
    { summary, empty: t('admin.links.sum.none'), open: Boolean(s.limitFileSize || s.limitFiles || s.limitTotal || s.maxSends || s.maxPerDevice) },
    el(
      'div',
      { class: 'adm-two' },
      sizeField(ctx, 'lf-lim-size', t('admin.links.limitFile'), FILE_SIZES, s.limitFileSize, t('admin.links.limitNone'), 'MB', set('limitFileSize')),
      field('lf-lim-files', t('admin.links.limitFiles'), countInput('lf-lim-files', s.limitFiles, 1000, '100', set('limitFiles'))),
      sizeField(ctx, 'lf-lim-total', t('admin.links.limitTotal'), TOTAL_SIZES, s.limitTotal, t('admin.links.limitTotalDefault'), 'GB', set('limitTotal')),
      field('lf-lim-sends', t('admin.links.limitSends'), countInput('lf-lim-sends', s.maxSends, 10000, t('admin.links.limitSendsNone'), set('maxSends'))),
      field('lf-lim-device', t('admin.links.limitDevice'), countInput('lf-lim-device', s.maxPerDevice, 10000, t('admin.links.limitSendsNone'), set('maxPerDevice'))),
      field('lf-lim-hour', t('admin.links.limitHour'), countInput('lf-lim-hour', s.maxPerHour, 10000, t('admin.links.limitSendsNone'), set('maxPerHour'))),
    ),
    el('p', { class: 'ui-hint', text: t('admin.links.limitsHint') }),
  );
  return part.element;
}

/** The passcode a saved link has now: hidden until asked for, then shown with a copy button. */
function currentPasscode(t, current) {
  if (!current.viewable) return el('p', { class: 'ui-hint', text: t('admin.links.passcodeOld') });
  let plain = null;
  let shown = false;
  const value = el('code', { class: 'adm-passnow-value', text: '••••••••' });
  const eye = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-pressed': 'false', 'aria-label': t('admin.links.passcodeShow') }, icon('eye', { size: 16 }));
  const copy = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.passcodeCopy') }, icon('copy', { size: 16 }));
  async function fetch() {
    if (plain !== null) return plain;
    try {
      plain = (await current.read()).passcode;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
      return null;
    }
    if (plain === null) toast(t('admin.links.passcodeOld'), { ms: 5000 });
    return plain;
  }
  eye.addEventListener('click', async () => {
    if (!shown && (await fetch()) === null) return;
    shown = !shown;
    value.textContent = shown ? plain : '••••••••';
    eye.setAttribute('aria-pressed', String(shown));
    eye.setAttribute('aria-label', t(shown ? 'admin.links.passcodeHide' : 'admin.links.passcodeShow'));
    fill(eye, icon(shown ? 'eye-slash' : 'eye', { size: 16 }));
  });
  copy.addEventListener('click', async () => {
    const text = await fetch();
    if (text !== null) toast(t((await copyText(text)) ? 'common.copied' : 'admin.links.copyFailed'), { ms: 2500 });
  });
  return el('div', { class: 'adm-passnow' }, el('span', { class: 'adm-passnow-text' }, el('span', { class: 'ui-label', text: t('admin.links.passcodeNow') }), value), eye, copy);
}

export function secretPart(ctx, s, { current, media }) {
  const { t } = ctx;
  let part = null;
  const passBox = el('div', { class: 'adm-pass' });
  const currentBox = current ? currentPasscode(t, current) : null;
  function paintPass() {
    const nodes = [toggle('lf-pw-on', t('admin.links.passcode'), t('admin.links.passcodeHint'), s.passcodeOn, (v) => {
      s.passcodeOn = v;
      s.passcode = '';
      paintPass();
      part?.paint();
    })];
    if (s.passcodeOn) {
      if (current) nodes.push(currentBox);
      nodes.push(textInput('lf-pw', s.passcode, (v) => { s.passcode = v; }, { autocapitalize: 'off', spellcheck: 'false', maxlength: '32', 'aria-label': t('admin.links.passcode'), placeholder: current ? t('admin.links.passcodeKeep') : t('admin.links.passcodeNew') }));
    }
    fill(passBox, nodes);
  }
  const note = el('textarea', { id: 'lf-note', class: 'ui-input adm-plain adm-textarea', rows: '2', maxlength: '300', placeholder: t('admin.links.notePlaceholder') });
  note.value = s.note;
  note.addEventListener('input', () => {
    s.note = note.value;
    part.paint();
  });
  const summary = () => [s.passcodeOn ? t('admin.links.sum.passcode') : '', s.note.trim() ? t('admin.links.sum.note') : '', s.media ? t('admin.links.sum.media') : ''].filter(Boolean).join(', ');
  // v1.4.0: a photo or video for senders, its own field under the note.
  const attach = mediaField(ctx, { value: s.media, known: media.known, check: media.check, onChange: (value) => {
    s.media = value;
    part.paint();
  } });
  paintPass();
  part = fold(t('admin.links.groupSecret'), 'key', { summary, empty: t('admin.links.sum.none'), open: Boolean(summary()) }, passBox, field('lf-note', t('admin.links.note'), note, t('admin.links.noteHint')), toggle('lf-note-close', t('admin.links.noteClose'), t('admin.links.noteCloseHint'), s.noteClose, (v) => { s.noteClose = v; }), attach);
  return part.element;
}
