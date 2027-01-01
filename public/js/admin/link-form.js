/*
 * Purpose: the create / edit page of one send link. Three open blocks (the link, its time, where files go) and three folded ones (the
 *   sender's form, limits, passcode and note), with Close, Delete and Save in a title bar that stays at the top.
 * Added: v1.2.0 (rebuilt in v1.3.2: compact, no preview, a random address already filled in, the folder list, "opens" with today's time;
 *   the top bar, balanced columns, the hourly limit and the device language in v1.3.3)
 * Notes: the form builds its DOM once and updates it in place (typing never loses focus). `isDirty()` compares the choices with how they
 *   started, so the panel can ask before unsaved work is lost (back button, Cancel, another section, reload). `template` starts a new
 *   link from an existing one (Duplicate): everything but the address and the passcode is copied. "New random address" only fills the
 *   field; nothing changes until Save. Only the fields that changed are sent when editing; the Worker re-checks every one (links.js), so
 *   the checks here are only to save a round trip. An existing passcode is only shown when the admin asks for it (a separate call).
 */
import { el, clear, add, fill, confirmSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError, deleteLink, linkMediaCheck, linkPasscode, saveLink } from '../core/api.js';
import { formatLeft, formatMoment } from '../core/format.js';
import { shortPath, SHORT_MAX } from '../core/route.js';
import { openShare } from './link-share.js';
import { describe, mountDuration } from './duration.js';
import { pickDate } from './datepicker.js';
import { folderField } from './folder-field.js';
import { block, field, segmented, textInput, toggle } from './form-parts.js';
import { limitsPart, secretPart, senderPart } from './link-options.js';

const ERRORS = { folder_gone: 'admin.links.errors.folderGone', bad_media: 'admin.links.errors.badMedia', folder_required: 'admin.links.errors.folderRequired', bad_code: 'admin.links.errors.badCode', reserved_code: 'admin.links.errors.reserved', code_taken: 'admin.links.errors.taken', bad_passcode: 'admin.links.errors.passcode', bad_days: 'admin.duration.tooLong', bad_ttl: 'admin.duration.tooLong', folder_unavailable: 'admin.drive.folderUnavailable', drive_not_ready: 'admin.links.errors.driveNotReady', drive_reconnect: 'admin.drive.reconnectNeeded', drive_unavailable: 'admin.drive.unavailable', too_many_links: 'admin.links.errors.tooMany', picker_not_configured: 'admin.drive.pickerOff', bad_limit: 'admin.links.errors.badLimit', bad_opens: 'admin.links.errors.badOpens' };
const CODE = /^[a-z0-9_-]{1,128}$/;
const DEFAULT_OPEN = 7 * 86400;
// The Worker's own alphabet (links.js): no look-alike characters.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const nowSec = () => Math.floor(Date.now() / 1000);

export function randomCode(length = 10) {
  const limit = 256 - (256 % ALPHABET.length);
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
  }
  return out;
}

/**
 * @param {object} ctx shell context
 * @param {HTMLElement} host emptied and drawn into
 * @param {{callAdmin: Function}} api
 * @param {{link: object|null, template?: object|null, title: string, requestClose: () => void, onDone: (changed: boolean) => void}} options `link` is
 *   the admin view of the link being edited; `template` is a link to copy into a new one; `requestClose` asks the panel to leave this
 *   screen (it asks about unsaved work first); `onDone(true)` is called after a save or delete.
 * @returns {{isDirty: () => boolean, markClean: () => void}}
 */
export function mountLinkForm(ctx, host, api, { link, template = null, title, requestClose, onDone }) {
  const { t } = ctx;
  const edit = Boolean(link);
  const from = link || template;
  const s = {
    label: link ? link.label : template ? `${template.label || template.code}`.slice(0, 33) + ' copy' : '',
    code: link ? link.code : randomCode(),
    ttl: edit ? null : DEFAULT_OPEN,
    ttlTouched: false,
    folder: from && from.folder ? { ...from.folder, account: from.account || '' } : null,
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
    language: from ? (['bn', 'auto'].includes(from.language) ? from.language : 'en') : 'auto', // v1.4.1: a new link starts with Auto
    status: link ? link.status : 'a',
    limitFileSize: from ? from.limits.fileSize : 0,
    limitFiles: from ? from.limits.files : 0,
    limitTotal: from ? from.limits.total : 0,
    maxSends: from ? from.maxSends : 0,
    maxPerDevice: from ? from.maxPerDevice || 0 : 0,
    maxPerHour: from ? from.maxPerHour ?? 10 : 10,
    note: from ? from.note : '',
    noteClose: from ? from.noteClose !== false : true,
    media: from?.media?.url || '',
    opensAt: link ? link.opensAt : 0,
    opensTouched: false,
  };
  const startState = JSON.stringify(s);
  let madeUp = !edit; // the address is one we made up and the owner did not touch
  let saved = false;
  let busy = false;
  const status = el('p', { class: 'adm-status', role: 'status', 'aria-live': 'polite' });
  const say = (key, bad = true) => {
    status.textContent = t(key);
    status.classList.toggle('adm-status-bad', bad);
    announce(t(key));
    if (bad) window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /* ---------- the link ---------- */
  const codeNote = el('p', { class: 'ui-hint', role: 'status' });
  const codeInput = textInput('lf-code', s.code, (v) => {
    s.code = v.trim().toLowerCase();
    madeUp = false;
    paintCode();
  }, { maxlength: '128', autocapitalize: 'off', spellcheck: 'false' });
  function paintCode() {
    const lines = [];
    if (!s.code || !CODE.test(s.code) || /^[-_]|[-_]$/.test(s.code)) lines.push(t('admin.links.errors.badCode'));
    else {
      lines.push(`${location.host}${shortPath(s.code)}`);
      if (s.code.length < 6) lines.push(t('admin.links.codeShort'));
      if (s.code.length > SHORT_MAX) lines.push(t('admin.links.codeLong'));
      if (edit && s.code !== link.code) lines.push(t('admin.links.codeChanged'));
    }
    fill(codeNote, lines.map((line) => el('span', { text: line })));
    codeNote.classList.toggle('adm-warn', s.code.length < 6 || (edit && s.code !== link.code));
  }
  const dice = el('button', { class: 'ui-btn adm-square', type: 'button', 'aria-label': t('admin.links.regen'), title: t('admin.links.regen') }, icon('rotate', { size: 15 }));
  dice.addEventListener('click', () => {
    s.code = randomCode();
    codeInput.value = s.code;
    madeUp = true;
    paintCode();
  });
  const linkBlock = block(
    t('admin.links.groupBasics'),
    'link',
    field('lf-label', t('admin.links.label'), textInput('lf-label', s.label, (v) => { s.label = v; }, { maxlength: '40', placeholder: t('admin.links.labelPlaceholder') })),
    el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: 'lf-code', text: t('admin.links.address') }), el('div', { class: 'adm-address' }, codeInput, dice), codeNote),
    el('div', { class: 'ui-field' }, el('p', { class: 'ui-label', text: t('admin.links.language') }), segmented('lf-lang', t('admin.links.language'), [{ value: 'auto', label: t('admin.links.langAuto') }, { value: 'en', label: 'English' }, { value: 'bn', label: 'বাংলা' }], s.language, (v) => { s.language = v; }), el('p', { class: 'ui-hint', text: t('admin.links.langHint') })),
    edit ? el('div', { class: 'ui-field' }, el('p', { class: 'ui-label', text: t('admin.links.groupStatus') }), segmented('lf-status', t('admin.links.groupStatus'), ['a', 'p', 'x', 'r'].map((v) => ({ value: v, label: t(`admin.links.status.${v}`) })), s.status, (v) => { s.status = v; })) : null,
  );

  /* ---------- time ---------- */
  const start = () => (s.opensAt > nowSec() ? s.opensAt : nowSec());
  const opensValue = el('strong', {});
  const opensReset = el('button', { class: 'ui-btn ui-btn-quiet ui-btn-compact', type: 'button' }, t('admin.links.opensClear'));
  const endsLine = el('div', { class: 'adm-ends', role: 'status' });
  function paintTime() {
    opensValue.textContent = s.opensAt ? formatMoment(s.opensAt) : edit ? t('admin.links.opensAlready') : t('admin.links.opensNowAt', { when: formatMoment(nowSec()) });
    opensReset.hidden = !s.opensAt;
    const restart = !edit || (s.ttlTouched && s.ttl !== null);
    const end = restart ? (s.ttl === null ? 0 : start() + s.ttl) : link.expires;
    const left = edit && !restart ? formatLeft(link.expires, nowSec()) : '';
    fill(
      endsLine,
      el('span', { class: 'adm-ends-label', text: t(restart ? 'admin.links.endsLabel' : 'admin.links.endsNow') }),
      el('strong', { text: end ? formatMoment(end) : '—' }),
      el('span', { class: 'adm-muted', text: restart ? (s.ttl ? t('admin.duration.opensFor', { span: describe(s.ttl) }) : '') : left || t('admin.links.state.expired') }),
    );
  }
  const duration = mountDuration(ctx, {
    value: s.ttl,
    base: start,
    label: t('admin.links.open'),
    idPrefix: 'lf-open',
    quiet: true,
    onChange: (seconds) => {
      s.ttl = seconds;
      s.ttlTouched = true;
      paintTime();
    },
  });
  function setOpens(epoch) {
    s.opensAt = epoch;
    s.opensTouched = true;
    duration.rebase();
    paintTime();
  }
  opensReset.addEventListener('click', () => setOpens(0));
  const opensPick = el('button', { class: 'ui-btn ui-btn-compact', type: 'button' }, icon('calendar-days', { size: 14 }), t('admin.links.change'));
  opensPick.addEventListener('click', async () => {
    const epoch = await pickDate(ctx, { value: s.opensAt, min: () => nowSec(), max: () => nowSec() + 365 * 86400, title: t('admin.links.groupOpens') });
    if (epoch) setOpens(epoch);
  });
  const timeBlock = block(
    t('admin.links.groupOpen'),
    'clock',
    el('div', { class: 'adm-opens' }, el('span', { class: 'adm-opens-text' }, el('span', { class: 'ui-label', text: t('admin.links.groupOpens') }), opensValue), opensReset, opensPick),
    el('p', { class: 'ui-label', text: edit ? t('admin.links.restartLabel') : t('admin.links.open') }),
    duration.element,
    endsLine,
    edit ? el('p', { class: 'ui-hint', text: t('admin.links.restartHint') }) : null,
  );
  // "Now" stays true while the page is open.
  const clock = setInterval(() => {
    if (!endsLine.isConnected) return clearInterval(clock);
    return paintTime();
  }, 30000);

  /* ---------- where files go ---------- */
  let folderMissing = false; // v1.4.0: the choice is not on the folder list (any more)
  const folderPick = folderField(ctx, api, {
    value: s.folder,
    onChange: (folder) => {
      s.folder = folder;
      s.folderTouched = true;
    },
    onState: (state) => {
      folderMissing = state.missing;
    },
  });
  /** Will the saved link be open to senders? An archived or ended one that stays so may keep a missing folder. */
  const willBeActive = () => !edit || (s.status !== 'r' && ((s.ttlTouched && s.ttl !== null) || link.expires > nowSec()));
  const folderBlock = block(
    t('admin.links.groupFolder'),
    'folder',
    folderPick,
    toggle('lf-sub', t('admin.links.subfolder'), t('admin.links.subfolderHint'), s.subfolder, (v) => { s.subfolder = v; }),
    toggle('lf-again', t('admin.links.sendAgain'), t('admin.links.sendAgainHint'), s.sendAgain, (v) => { s.sendAgain = v; }),
  );

  /* ---------- saving ---------- */
  function readBody() {
    const body = { label: s.label, subfolder: s.subfolder, sendAgain: s.sendAgain, prefillName: s.prefillName, prefillMessage: s.prefillMessage, lock: s.lock && Boolean(s.prefillName || s.prefillMessage), requireName: s.requireName, requireMessage: s.requireMessage, language: s.language, maxFileSize: s.limitFileSize, maxFiles: s.limitFiles, maxTotal: s.limitTotal, maxSends: s.maxSends, maxPerDevice: s.maxPerDevice, maxPerHour: s.maxPerHour, note: s.note, noteClose: s.noteClose, media: s.media };
    if (s.opensTouched) body.opensAt = s.opensAt;
    if (!edit) body.ttl = s.ttl;
    else if (s.ttlTouched && s.ttl !== null) body.ttl = s.ttl;
    if (!edit || s.code !== link.code) body.code = s.code;
    if (edit) body.orig = link.code;
    if (s.folderTouched) Object.assign(body, { folder: s.folder ? s.folder.id : '', account: s.folder ? s.folder.account || '' : '' });
    if (!s.passcodeOn) {
      if (link && link.passcode) body.passcode = null;
    } else if (s.passcode) body.passcode = s.passcode;
    if (edit && s.status !== link.status) body.status = s.status;
    return body;
  }

  function problem() {
    if (!CODE.test(s.code) || /^[-_]|[-_]$/.test(s.code)) return 'admin.links.errors.badCode';
    if (s.passcodeOn && s.passcode && (s.passcode.length < 4 || s.passcode.length > 32)) return 'admin.links.errors.passcode';
    if (s.passcodeOn && !s.passcode && !(link && link.passcode)) return 'admin.links.errors.passcodeMissing';
    if ((!edit || s.ttlTouched) && s.ttl === null) return 'admin.duration.badNumber';
    if (s.limitFileSize < 0 || s.limitTotal < 0) return 'admin.links.errors.customSize';
    if (folderMissing && willBeActive()) return 'admin.links.errors.folderRequired';
    return null;
  }

  async function submit(again = true) {
    if (busy) return;
    const bad = problem();
    if (bad) return say(bad);
    busy = true;
    host.classList.add('is-busy');
    say('admin.links.saving', false);
    let retry = false;
    try {
      const res = await api.callAdmin((token) => saveLink(token, readBody()));
      saved = true;
      // A changed address changes the code, so the whole list is read again then.
      const one = edit && res.link.code !== link.code ? null : res.link;
      if (res.created) {
        onDone(true, one);
        openShare(ctx, res.link, { readPasscode: () => api.callAdmin((token) => linkPasscode(token, res.link.code)) });
      } else {
        toast(t('admin.links.saved'), { ms: 3000 });
        onDone(true, one);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
      if (again && madeUp && error instanceof ApiError && error.code === 'code_taken') {
        s.code = randomCode();
        codeInput.value = s.code;
        paintCode();
        retry = true;
      } else if (error instanceof ApiError && error.code === 'folder_gone') {
        folderPick.markGone();
        say(ERRORS.folder_gone);
      } else say(error instanceof ApiError && ERRORS[error.code] ? ERRORS[error.code] : 'hub.errors.generic');
    } finally {
      busy = false;
      host.classList.remove('is-busy');
    }
    if (retry) await submit(false);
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
  paintCode();
  paintTime();
  clear(host);
  const current = link && link.passcode ? { viewable: link.passcodeViewable === true, read: () => api.callAdmin((token) => linkPasscode(token, link.code)) } : null;
  const place = (node, order) => {
    node.classList.add(`adm-o${order}`);
    return node;
  };
  // v1.3.4: Close, Delete and Save stay at the bottom edge, under the thumb.
  const action = (name, label, onClick, className) => el('button', { class: `ui-btn ${className}`, type: 'button', on: { click: onClick } }, icon(name, { size: 15 }), label);
  const bar = el(
    'div',
    { class: 'adm-editbar' },
    status,
    el(
      'div',
      { class: 'adm-editbar-row' },
      action('xmark', t('common.close'), () => requestClose(), 'ui-btn-quiet'),
      edit ? action('trash-can', t('admin.links.delete'), remove, 'ui-btn-quiet adm-editbar-delete') : null,
      action('check', t('admin.links.save'), () => submit(), 'ui-btn-primary adm-editbar-save'),
    ),
  );
  add(
    host,
    el(
      'div',
      { class: 'adm-editor' },
      el('h1', { class: 'adm-editbar-title', text: title }),
      template ? el('p', { class: 'adm-notice', role: 'status', text: t('admin.links.duplicateNote', { name: template.label || template.code }) }) : null,
      // Two columns of similar height on a wide screen; on a phone the columns dissolve and `adm-o*` sets the reading order.
      el(
        'div',
        { class: 'adm-editor-grid' },
        el('div', { class: 'adm-editor-col' }, place(linkBlock, 1), place(timeBlock, 2)),
        el('div', { class: 'adm-editor-col' }, place(folderBlock, 3), place(senderPart(ctx, s), 4), place(limitsPart(ctx, s), 5), place(secretPart(ctx, s, { current, media: { known: from?.media ? { kind: from.media.kind, url: from.media.url } : null, check: (url) => api.callAdmin((token) => linkMediaCheck(token, url)) } }), 6)),
      ),
      bar,
    ),
  );
  return {
    isDirty: () => !saved && JSON.stringify(s) !== startState,
    markClean: () => {
      saved = true;
    },
  };
}
