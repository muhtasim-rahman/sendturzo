/*
 * Purpose: the create / edit screen of one send link: name, address, how long it is open, folder, options, the sender's form, passcode,
 *   language and (when editing) status and delete, with a live preview of what the sender will see.
 * Added: v1.2.0 (open time as chips and a custom amount, unsaved-work check, duplicate and new-folder in v1.2.1; limits, note, opens-at and the
 *   archived status in v1.3.0, with the folder chooser that has a way out when the Picker fails)
 * Notes: the form builds its DOM once and updates it in place (typing never loses focus). `isDirty()` compares the choices with how they
 *   started, so the panel can ask before unsaved work is lost (back button, Cancel, another section, reload). `template` starts a new
 *   link from an existing one (Duplicate): everything but the code and the passcode is copied. Only the fields that changed are sent when
 *   editing; the Worker re-checks every one of them (links.js), so the checks here are only to save a round trip. The preview is the same
 *   drawing the sender gets (pages/send-ready.js), shown in the link's own language when it has one, and is inert (not clickable).
 *   The passcode is never shown back: an existing one is only replaced or removed.
 */
import { el, clear, add, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, deleteLink, saveLink } from '../core/api.js';
import { loadStrings, translate } from '../core/lang.js';
import { formatLeft, formatMoment } from '../core/format.js';
import { renderLinkState } from '../pages/send-ready.js';
import { chooseFolder } from './folder-chooser.js';
import { buildLinkOptions } from './link-options.js';
import { openShare } from './link-share.js';
import { mountDuration } from './duration.js';
import { openFolderSheet } from './folder-sheet.js';

const ERRORS = { bad_code: 'admin.links.errors.badCode', reserved_code: 'admin.links.errors.reserved', code_taken: 'admin.links.errors.taken', bad_passcode: 'admin.links.errors.passcode', bad_days: 'admin.duration.tooLong', bad_ttl: 'admin.duration.tooLong', folder_unavailable: 'admin.drive.folderUnavailable', drive_not_ready: 'admin.links.errors.driveNotReady', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', too_many_links: 'admin.links.errors.tooMany', picker_not_configured: 'admin.drive.pickerOff', bad_limit: 'admin.links.errors.badLimit', bad_opens: 'admin.links.errors.badOpens' };
const CODE = /^[a-z0-9_-]{6,24}$/;
const DEFAULT_OPEN = 7 * 86400;
const strings = {};

/**
 * @param {object} ctx shell context
 * @param {HTMLElement} host emptied and drawn into
 * @param {{callAdmin: Function}} api
 * @param {{link: object|null, template?: object|null, requestClose: () => void, onDone: (changed: boolean) => void}} options `link` is
 *   the admin view of the link being edited; `template` is a link to copy into a new one; `requestClose` asks the panel to leave this
 *   screen (it asks about unsaved work first); `onDone(true)` is called after a save or delete.
 * @returns {{isDirty: () => boolean, markClean: () => void}}
 */
export function mountLinkForm(ctx, host, api, { link, template = null, requestClose, onDone }) {
  const { t } = ctx;
  const edit = Boolean(link);
  const from = link || template;
  const s = {
    label: link ? link.label : template ? `${template.label || template.code}`.slice(0, 33) + ' copy' : '',
    code: '',
    ttl: edit ? null : DEFAULT_OPEN,
    ttlTouched: false,
    folder: from ? from.folder : null,
    folderTouched: Boolean(template && template.folder),
    subfolder: from ? from.subfolder : true,
    sendAgain: from ? from.sendAgain : true,
    prefillName: from ? from.prefillName : '',
    prefillMessage: from ? from.prefillMessage : '',
    lock: from ? from.lock : false,
    requireName: from ? from.requireName : false,
    requireMessage: from ? from.requireMessage : false,
    passcodeOn: link ? link.passcode : false,
    passcode: '',
    language: from ? from.language : '',
    status: link ? link.status : 'a',
    limitFileSize: from ? from.limits.fileSize : 0,
    limitFiles: from ? from.limits.files : 0,
    limitTotal: from ? from.limits.total : 0,
    maxSends: from ? from.maxSends : 0,
    note: from ? from.note : '',
    noteClose: from ? from.noteClose !== false : true,
    opensAt: link ? link.opensAt : 0,
    opensTouched: false,
  };
  const startState = JSON.stringify(s);
  let saved = false;
  let busy = false;
  const previewHost = el('div', { class: 'adm-preview-frame', inert: '' });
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
    const open = s.ttl ?? Math.max(3600, (link ? link.expires : 0) - Math.floor(Date.now() / 1000));
    renderLinkState(previewHost, tt, { ok: true, state: 'ready', expires: Math.floor(Date.now() / 1000) + open, passcode: s.passcodeOn, prefillName: s.prefillName, prefillMessage: s.prefillMessage, lock: s.lock, requireName: s.requireName, requireMessage: s.requireMessage, sendAgain: s.sendAgain, note: s.note, limits: { fileSize: s.limitFileSize, files: s.limitFiles || 100, total: s.limitTotal || 20 * 1024 ** 3 } }, { lang: s.language || ctx.lang, preview: true });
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

  const duration = mountDuration(ctx, {
    value: s.ttl,
    label: t('admin.links.open'),
    idPrefix: 'lf-open',
    onChange: (seconds) => {
      s.ttl = seconds;
      s.ttlTouched = true;
      paintPreview();
    },
  });
  function paintDays() {
    if (daysBox.childElementCount) return; // built once: typing in the custom amount must keep its focus
    if (edit) {
      const now = Math.floor(Date.now() / 1000);
      const left = formatLeft(link.expires, now);
      daysBox.append(el('p', { class: 'adm-endnow' }, icon('clock', { size: 16 }), el('span', { text: t('admin.links.endsAt', { when: formatMoment(link.expires) }) }), left ? el('span', { class: 'adm-muted', text: ` (${left})` }) : el('span', { class: 'adm-muted', text: ` (${t('admin.links.state.expired')})` })), el('p', { class: 'ui-hint', text: t('admin.links.restartHint') }));
    }
    daysBox.append(duration.element);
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
    const buttons = [el('button', { class: 'ui-btn', type: 'button', on: { click: pickOther } }, icon('folder-open', { size: 16 }), t('admin.links.folderPick')), el('button', { class: 'ui-btn', type: 'button', on: { click: newFolder } }, icon('plus', { size: 16 }), t('admin.drive.newFolder'))];
    if (s.folder) buttons.push(el('button', { class: 'ui-btn ui-btn-quiet', type: 'button', on: { click: () => { s.folder = null; s.folderTouched = true; refresh(); } } }, t('admin.links.folderBack')));
    folderBox.append(el('div', { class: 'ui-actions' }, buttons));
  }

  async function pickOther() {
    try {
      const picked = await chooseFolder(ctx, api);
      if (!picked) return;
      s.folder = picked;
      s.folderTouched = true;
      refresh();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'admin.drive.pickerFailed');
    }
  }

  function newFolder() {
    openFolderSheet(ctx, api, {
      makeMain: false,
      onCreated: (folder) => {
        s.folder = { id: folder.id, name: folder.name };
        s.folderTouched = true;
        refresh();
      },
    });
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
    const body = { label: s.label, subfolder: s.subfolder, sendAgain: s.sendAgain, prefillName: s.prefillName, prefillMessage: s.prefillMessage, lock: s.lock && Boolean(s.prefillName || s.prefillMessage), requireName: s.requireName, requireMessage: s.requireMessage, language: s.language, maxFileSize: s.limitFileSize, maxFiles: s.limitFiles, maxTotal: s.limitTotal, maxSends: s.maxSends, note: s.note, noteClose: s.noteClose, ...extra };
    if (s.opensTouched) body.opensAt = s.opensAt;
    if (!edit) body.ttl = s.ttl;
    else if (s.ttlTouched && s.ttl !== null) body.ttl = s.ttl;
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
    if ((!edit || s.ttlTouched) && s.ttl === null) return 'admin.duration.badNumber';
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
      saved = true;
      // A regenerated address changes the code, so the whole list is read again then.
      const one = edit && res.link.code !== link.code ? null : res.link;
      if (res.created) {
        onDone(true, one);
        openShare(ctx, res.link);
      } else {
        toast(t('admin.links.saved'), { ms: 3000 });
        onDone(true, one);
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
      saved = true;
      toast(t('admin.links.deleted'), { ms: 3000 });
      onDone(true, { code: link.code, deleted: true });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) say('hub.errors.generic');
    }
  }

  /* ---------- the page ---------- */
  lockRow.append(toggle('lf-lock', t('admin.links.lock'), t('admin.links.lockHint'), s.lock, (v) => { s.lock = v; paintPreview(); }));
  const options = buildLinkOptions(ctx, s, { changed });
  const form = el(
    'div',
    { class: 'adm-form' },
    group(t('admin.links.groupBasics'), text('lf-label', t('admin.links.label'), s.label, (v) => { s.label = v; }, { maxlength: '40', placeholder: t('admin.links.labelPlaceholder') }), text('lf-code', t('admin.links.address'), s.code, (v) => { s.code = v.trim().toLowerCase(); }, { maxlength: '24', autocapitalize: 'off', spellcheck: 'false', placeholder: edit ? link.code : t('admin.links.addressPlaceholder'), hint: t(edit ? 'admin.links.addressEditHint' : 'admin.links.addressHint') }), edit ? el('button', { class: 'ui-btn ui-btn-quiet adm-inline', type: 'button', on: { click: regenerate } }, icon('rotate', { size: 16 }), t('admin.links.regen')) : null),
    group(t('admin.links.groupOpen'), daysBox),
    options.opens,
    group(t('admin.links.groupFolder'), folderBox, toggle('lf-sub', t('admin.links.subfolder'), t('admin.links.subfolderHint'), s.subfolder, (v) => { s.subfolder = v; }), toggle('lf-again', t('admin.links.sendAgain'), t('admin.links.sendAgainHint'), s.sendAgain, changed((v) => { s.sendAgain = v; }))),
    group(
      t('admin.links.groupSender'),
      text('lf-pn', t('admin.links.prefillName'), s.prefillName, changed((v) => { s.prefillName = v; }), { maxlength: '60' }),
      text('lf-pm', t('admin.links.prefillMessage'), s.prefillMessage, changed((v) => { s.prefillMessage = v; }), { maxlength: '200' }),
      lockRow,
      toggle('lf-rn', t('admin.links.requireName'), '', s.requireName, changed((v) => { s.requireName = v; })),
      toggle('lf-rm', t('admin.links.requireMessage'), '', s.requireMessage, changed((v) => { s.requireMessage = v; })),
    ),
    options.limits,
    options.note,
    group(t('admin.links.groupAccess'), passBox, segmented('lf-lang', t('admin.links.language'), [{ value: '', label: t('admin.links.langAuto') }, { value: 'en', label: 'English' }, { value: 'bn', label: 'বাংলা' }], s.language, changed((v) => { s.language = v; })), el('p', { class: 'ui-hint', text: t('admin.links.languageHint') })),
    edit ? group(t('admin.links.groupStatus'), segmented('lf-status', t('admin.links.groupStatus'), [{ value: 'a', label: t('admin.links.status.a') }, { value: 'p', label: t('admin.links.status.p') }, { value: 'x', label: t('admin.links.status.x') }, { value: 'r', label: t('admin.links.status.r') }], s.status, (v) => { s.status = v; })) : null,
    edit ? el('button', { class: 'ui-btn ui-btn-danger adm-inline', type: 'button', on: { click: remove } }, icon('trash-can', { size: 16 }), t('admin.links.delete')) : null,
  );

  clear(host);
  add(
    host,
    el(
      'div',
      { class: 'adm-formpage' },
      // The page title above already names the screen: only the way back is here.
      el('div', { class: 'adm-formhead' }, el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button', on: { click: () => requestClose() } }, icon('chevron-left', { size: 16 }), t('admin.links.back'))),
      template ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.links.duplicateNote', { name: template.label || template.code }) }) : null,
      el('div', { class: 'adm-formgrid' }, form, el('aside', { class: 'adm-preview', 'aria-label': t('admin.links.preview') }, el('h3', { class: 'adm-group-title', text: t('admin.links.preview') }), previewHost)),
      el('div', { class: 'adm-savebar' }, status, el('div', { class: 'ui-actions' }, el('button', { class: 'ui-btn', type: 'button', on: { click: () => requestClose() } }, t('common.cancel')), el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: () => submit() } }, icon('check', { size: 16 }), t('admin.links.save')))),
    ),
  );
  refresh();
  return {
    isDirty: () => !saved && JSON.stringify(s) !== startState,
    markClean: () => {
      saved = true;
    },
  };
}
