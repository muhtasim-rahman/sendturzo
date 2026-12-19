/*
 * Purpose: the create / edit screen of one send link: name, address, how long it is open, folder, options, the sender's form, passcode,
 *   language and (when editing) status and delete, with a live preview of what the sender will see.
 * Added: v1.2.0
 * Notes: the form builds its DOM once and updates it in place (typing never loses focus). Only the fields that changed are sent when
 *   editing; the Worker re-checks every one of them (links.js), so the checks here are only to save a round trip. The preview is the same
 *   drawing the sender gets (pages/send-ready.js), shown in the link's own language when it has one, and is inert (not clickable).
 *   The passcode is never shown back: an existing one is only replaced or removed.
 */
import { el, clear, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, deleteLink, drivePicker, saveLink } from '../core/api.js';
import { loadStrings, translate } from '../core/lang.js';
import { formatDay } from '../core/format.js';
import { renderLinkState } from '../pages/send-ready.js';
import { chooseFromDrive } from './picker.js';
import { openShare } from './link-share.js';

const ERRORS = { bad_code: 'admin.links.errors.badCode', reserved_code: 'admin.links.errors.reserved', code_taken: 'admin.links.errors.taken', bad_passcode: 'admin.links.errors.passcode', bad_days: 'admin.links.errors.days', folder_unavailable: 'admin.drive.folderUnavailable', drive_not_ready: 'admin.links.errors.driveNotReady', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', too_many_links: 'admin.links.errors.tooMany', picker_not_configured: 'admin.drive.pickerOff' };
const CODE = /^[a-z0-9_-]{6,24}$/;
const PRESETS = [1, 7, 30];
const strings = {};

/**
 * @param {object} ctx shell context
 * @param {HTMLElement} host emptied and drawn into
 * @param {{callAdmin: Function}} api
 * @param {{link: object|null, onDone: (changed: boolean) => void}} options `link` is the admin view of the link being edited
 */
export function mountLinkForm(ctx, host, api, { link, onDone }) {
  const { t } = ctx;
  const edit = Boolean(link);
  const s = {
    label: link ? link.label : '',
    code: '',
    days: 7,
    daysTouched: !edit,
    folder: link ? link.folder : null,
    folderTouched: false,
    subfolder: link ? link.subfolder : true,
    sendAgain: link ? link.sendAgain : true,
    prefillName: link ? link.prefillName : '',
    prefillMessage: link ? link.prefillMessage : '',
    lock: link ? link.lock : false,
    requireName: link ? link.requireName : false,
    requireMessage: link ? link.requireMessage : false,
    passcodeOn: link ? link.passcode : false,
    passcode: '',
    language: link ? link.language : '',
    status: link ? link.status : 'a',
  };
  let busy = false;
  const previewHost = el('div', { class: 'snd-preview', inert: '' });
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });

  /* ---------- small builders ---------- */
  const group = (title, ...body) => el('section', { class: 'adm-group' }, el('h3', { class: 'adm-group-title', text: title }), ...body);
  const text = (id, label, value, onInput, extra = {}) => {
    const input = el('input', { id, class: 'ui-input adm-plain', type: 'text', autocomplete: 'off', value, ...extra });
    input.addEventListener('input', () => onInput(input.value));
    return el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: id, text: label }), input, extra.hint ? el('p', { class: 'ui-hint', text: extra.hint }) : null);
  };
  const toggle = (id, label, hint, value, onChange) => {
    const input = el('input', { id, class: 'adm-switch', type: 'checkbox', role: 'switch', checked: value ? true : null });
    input.addEventListener('change', () => onChange(input.checked));
    return el('label', { class: 'adm-switch-row', for: id }, el('span', { class: 'adm-switch-text' }, el('span', { class: 'adm-switch-label', text: label }), hint ? el('span', { class: 'ui-hint', text: hint }) : null), input);
  };
  const segmented = (name, label, options, value, onChange) => {
    const items = options.map((o) => {
      const input = el('input', { type: 'radio', name, value: o.value, checked: o.value === value ? true : null });
      input.addEventListener('change', () => onChange(o.value));
      return el('label', { class: 'adm-seg-item' }, input, el('span', { text: o.label }));
    });
    return el('div', { class: 'adm-seg', role: 'radiogroup', 'aria-label': label }, items);
  };

  /* ---------- preview ---------- */
  async function previewT() {
    const lang = s.language || ctx.lang;
    if (lang === ctx.lang) return t;
    if (!strings[lang]) {
      try {
        strings[lang] = await loadStrings(lang);
      } catch {
        return t;
      }
    }
    return (key, params) => translate(strings[lang], key, params);
  }
  let paintSeq = 0;
  async function paintPreview() {
    const mine = ++paintSeq;
    const tt = await previewT();
    if (mine !== paintSeq) return;
    const days = s.daysTouched ? s.days : Math.max(1, Math.round(((link ? link.expires : 0) - Date.now() / 1000) / 86400));
    renderLinkState(previewHost, tt, { ok: true, state: 'ready', expires: Math.floor(Date.now() / 1000) + days * 86400, passcode: s.passcodeOn, prefillName: s.prefillName, prefillMessage: s.prefillMessage, lock: s.lock, requireName: s.requireName, requireMessage: s.requireMessage, sendAgain: s.sendAgain }, { lang: s.language || ctx.lang });
  }
  const changed = (fn) => (value) => {
    fn(value);
    refresh();
  };

  /* ---------- sections that depend on other choices ---------- */
  const daysBox = el('div', { class: 'adm-days' });
  const passBox = el('div', { class: 'ui-field' });
  const folderBox = el('div', { class: 'adm-folder' });
  const lockRow = el('div', {});

  function paintDays() {
    clear(daysBox);
    const chips = PRESETS.map((d) => {
      const input = el('input', { type: 'radio', name: 'days', value: String(d), checked: s.daysTouched && s.days === d ? true : null });
      input.addEventListener('change', () => {
        s.days = d;
        s.daysTouched = true;
        refresh();
      });
      return el('label', { class: 'adm-seg-item' }, input, el('span', { text: t(d === 1 ? 'admin.links.day' : 'admin.links.days', { count: d }) }));
    });
    const custom = el('input', { id: 'lf-days', class: 'ui-input adm-days-input', type: 'number', inputmode: 'numeric', min: '1', max: '365', value: s.daysTouched ? String(s.days) : '', placeholder: t('admin.links.daysCustom'), 'aria-label': t('admin.links.daysCustom') });
    custom.addEventListener('input', () => {
      const n = Number.parseInt(custom.value, 10);
      if (Number.isInteger(n)) {
        s.days = Math.max(1, Math.min(365, n));
        s.daysTouched = true;
        paintPreview();
      }
    });
    daysBox.append(el('div', { class: 'adm-seg', role: 'radiogroup', 'aria-label': t('admin.links.open') }, chips), custom);
    if (edit && !s.daysTouched) daysBox.prepend(el('p', { class: 'adm-muted', text: t('admin.links.endsOn', { date: formatDay(link.expires, ctx.lang) }) }));
  }

  function paintPass() {
    clear(passBox);
    passBox.append(toggle('lf-pw-on', t('admin.links.passcode'), t('admin.links.passcodeHint'), s.passcodeOn, changed((v) => { s.passcodeOn = v; s.passcode = ''; })));
    if (s.passcodeOn) {
      const input = el('input', { id: 'lf-pw', class: 'ui-input adm-plain', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '32', placeholder: link && link.passcode ? t('admin.links.passcodeKeep') : t('admin.links.passcodeNew'), 'aria-label': t('admin.links.passcode'), value: s.passcode });
      input.addEventListener('input', () => { s.passcode = input.value; });
      passBox.append(input);
    }
  }

  function paintFolder() {
    clear(folderBox);
    const name = s.folder ? s.folder.name || t('admin.drive.unnamed') : t('admin.links.folderDefault');
    folderBox.append(el('p', { class: 'adm-person-name' }, icon('folder', { size: 16 }), ' ', name), el('p', { class: 'adm-muted', text: s.folder ? t('admin.links.folderOwn') : t('admin.links.folderDefaultNote') }));
    const buttons = [el('button', { class: 'ui-btn', type: 'button', on: { click: pickOther } }, icon('folder-open', { size: 16 }), t('admin.links.folderPick'))];
    if (s.folder) buttons.push(el('button', { class: 'ui-btn ui-btn-quiet', type: 'button', on: { click: () => { s.folder = null; s.folderTouched = true; refresh(); } } }, t('admin.links.folderBack')));
    folderBox.append(el('div', { class: 'ui-actions' }, buttons));
  }

  async function pickOther() {
    try {
      const picked = await chooseFromDrive(ctx, api, drivePicker);
      if (!picked) return;
      s.folder = picked;
      s.folderTouched = true;
      refresh();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'admin.drive.pickerFailed');
    }
  }

  function refresh() {
    lockRow.hidden = !(s.prefillName || s.prefillMessage);
    paintDays();
    paintPass();
    paintFolder();
    paintPreview();
  }

  const say = (key, bad = true) => {
    status.textContent = t(key);
    status.classList.toggle('adm-status-bad', bad);
    announce(t(key));
  };

  /* ---------- saving ---------- */
  function readBody(extra = {}) {
    const body = { label: s.label, subfolder: s.subfolder, sendAgain: s.sendAgain, prefillName: s.prefillName, prefillMessage: s.prefillMessage, lock: s.lock && Boolean(s.prefillName || s.prefillMessage), requireName: s.requireName, requireMessage: s.requireMessage, language: s.language, ...extra };
    if (!edit || s.daysTouched) body.days = s.days;
    if (s.code) body.code = s.code;
    if (edit) body.orig = link.code;
    if (s.folderTouched) body.folder = s.folder ? s.folder.id : '';
    if (!s.passcodeOn) {
      if (link && link.passcode) body.passcode = null;
    } else if (s.passcode) body.passcode = s.passcode;
    if (edit && s.status !== link.status) body.status = s.status;
    return body;
  }

  function problem() {
    if (s.code && !CODE.test(s.code)) return 'admin.links.errors.badCode';
    if (s.passcodeOn && s.passcode && (s.passcode.length < 4 || s.passcode.length > 32)) return 'admin.links.errors.passcode';
    if (s.passcodeOn && !s.passcode && !(link && link.passcode)) return 'admin.links.errors.passcodeMissing';
    if (s.daysTouched && !(Number.isInteger(s.days) && s.days >= 1 && s.days <= 365)) return 'admin.links.errors.days';
    return null;
  }

  async function submit(extra = {}) {
    if (busy) return;
    const bad = problem();
    if (bad) return say(bad);
    busy = true;
    host.classList.add('is-busy');
    say('admin.links.saving', false);
    try {
      const res = await api.callAdmin((token) => saveLink(token, readBody(extra)));
      if (res.created) {
        onDone(true);
        openShare(ctx, res.link);
      } else {
        toast(t('admin.links.saved'), { ms: 3000 });
        onDone(true);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'hub.errors.generic');
    } finally {
      busy = false;
      host.classList.remove('is-busy');
    }
  }

  async function regenerate() {
    const yes = await confirmSheet({ title: t('admin.links.regenTitle'), text: t('admin.links.regenText'), confirmLabel: t('admin.links.regen'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (yes) submit({ regenerate: true });
  }

  async function remove() {
    const yes = await confirmSheet({ title: t('admin.links.deleteTitle'), text: t('admin.links.deleteText'), confirmLabel: t('admin.links.delete'), cancelLabel: t('common.cancel'), closeLabel: t('common.close'), danger: true });
    if (!yes) return;
    try {
      await api.callAdmin((token) => deleteLink(token, link.code));
      toast(t('admin.links.deleted'), { ms: 3000 });
      onDone(true);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say('hub.errors.generic');
    }
  }

  /* ---------- the page ---------- */
  lockRow.append(toggle('lf-lock', t('admin.links.lock'), t('admin.links.lockHint'), s.lock, (v) => { s.lock = v; paintPreview(); }));
  const form = el(
    'div',
    { class: 'adm-form' },
    group(t('admin.links.groupBasics'), text('lf-label', t('admin.links.label'), s.label, (v) => { s.label = v; }, { maxlength: '40', placeholder: t('admin.links.labelPlaceholder') }), text('lf-code', t('admin.links.address'), s.code, (v) => { s.code = v.trim().toLowerCase(); }, { maxlength: '24', autocapitalize: 'off', spellcheck: 'false', placeholder: edit ? link.code : t('admin.links.addressPlaceholder'), hint: t(edit ? 'admin.links.addressEditHint' : 'admin.links.addressHint') }), edit ? el('button', { class: 'ui-btn ui-btn-quiet adm-inline', type: 'button', on: { click: regenerate } }, icon('rotate', { size: 16 }), t('admin.links.regen')) : null),
    group(t('admin.links.groupOpen'), daysBox),
    group(t('admin.links.groupFolder'), folderBox, toggle('lf-sub', t('admin.links.subfolder'), t('admin.links.subfolderHint'), s.subfolder, (v) => { s.subfolder = v; }), toggle('lf-again', t('admin.links.sendAgain'), t('admin.links.sendAgainHint'), s.sendAgain, changed((v) => { s.sendAgain = v; }))),
    group(
      t('admin.links.groupSender'),
      text('lf-pn', t('admin.links.prefillName'), s.prefillName, changed((v) => { s.prefillName = v; }), { maxlength: '60' }),
      text('lf-pm', t('admin.links.prefillMessage'), s.prefillMessage, changed((v) => { s.prefillMessage = v; }), { maxlength: '200' }),
      lockRow,
      toggle('lf-rn', t('admin.links.requireName'), '', s.requireName, changed((v) => { s.requireName = v; })),
      toggle('lf-rm', t('admin.links.requireMessage'), '', s.requireMessage, changed((v) => { s.requireMessage = v; })),
    ),
    group(t('admin.links.groupAccess'), passBox, segmented('lf-lang', t('admin.links.language'), [{ value: '', label: t('admin.links.langAuto') }, { value: 'en', label: 'English' }, { value: 'bn', label: 'বাংলা' }], s.language, changed((v) => { s.language = v; })), el('p', { class: 'ui-hint', text: t('admin.links.languageHint') })),
    edit ? group(t('admin.links.groupStatus'), segmented('lf-status', t('admin.links.groupStatus'), [{ value: 'a', label: t('admin.links.status.a') }, { value: 'p', label: t('admin.links.status.p') }, { value: 'x', label: t('admin.links.status.x') }], s.status, (v) => { s.status = v; })) : null,
    edit ? el('button', { class: 'ui-btn ui-btn-danger adm-inline', type: 'button', on: { click: remove } }, icon('trash-can', { size: 16 }), t('admin.links.delete')) : null,
  );

  clear(host);
  host.append(
    el(
      'div',
      { class: 'adm-formpage' },
      el('div', { class: 'adm-formhead' }, el('button', { class: 'ui-iconbtn', type: 'button', 'aria-label': t('admin.links.back'), on: { click: () => onDone(false) } }, icon('chevron-left')), el('h2', { class: 'adm-formtitle', text: edit ? t('admin.links.editTitle') : t('admin.links.newTitle') })),
      el('div', { class: 'adm-formgrid' }, form, el('aside', { class: 'adm-preview', 'aria-label': t('admin.links.preview') }, el('h3', { class: 'adm-group-title', text: t('admin.links.preview') }), previewHost)),
      el('div', { class: 'adm-savebar' }, status, el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn', type: 'button', on: { click: () => onDone(false) } }, t('common.cancel')), el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => submit() } }, icon('check', { size: 16 }), t('admin.links.save')))),
    ),
  );
  refresh();
}
