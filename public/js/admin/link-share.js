/*
 * Purpose: sharing one link from the panel: copy, a QR card in six looks (preview and download), or a ready message for WhatsApp,
 *   Messenger, Telegram, Gmail or the device's own share menu, with a preview that can be edited before it goes.
 * Added: v1.2.0 (universal share and the QR looks in v1.3.4; before, one plain QR code and a copy button)
 * Notes: the passcode is hidden until asked for and is put into a message or a card only when its switch is turned on. Nothing is sent by
 *   SendTurzo itself: each button opens the other app with the text filled in. Messenger takes no text from a web page, so the message is
 *   copied first; on a computer its site is opened to paste it into.
 */
import { el, fill, openSheet, toast, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { ApiError } from '../core/api.js';
import { formatMoment } from '../core/format.js';
import { shortPath } from '../core/route.js';
import { copyButton, copyText, tick } from './copy.js';
import { prefs } from '../core/store.js';
import { toggle } from './form-parts.js';
import { DEFAULT_OPTIONS, DEFAULT_THEME, THEMES, drawCard, themeOf } from './qr-card.js';

export { copyText };

/** @param {{code: string}} link */
export const shareUrl = (link) => `${location.origin}${shortPath(link.code)}`;

const TARGETS = [
  { id: 'copy', icon: 'copy' },
  { id: 'qr', icon: 'qrcode' },
  { id: 'whatsapp', icon: 'whatsapp' },
  { id: 'messenger', icon: 'messenger' },
  { id: 'telegram', icon: 'telegram' },
  { id: 'gmail', icon: 'envelope' },
  { id: 'more', icon: 'share-nodes', needs: () => typeof navigator.share === 'function' },
];

/** The address each app opens with the message filled in. `text` has the link in it. */
export function shareTarget(id, { url, text, subject, phone }) {
  const enc = encodeURIComponent;
  if (id === 'whatsapp') return `https://wa.me/?text=${enc(text)}`;
  if (id === 'telegram') return `https://t.me/share/url?url=${enc(url)}&text=${enc(text.split('\n').filter((line) => line.trim() !== url).join('\n'))}`;
  if (id === 'gmail') return phone ? `mailto:?subject=${enc(subject)}&body=${enc(text)}` : `https://mail.google.com/mail/?view=cm&fs=1&su=${enc(subject)}&body=${enc(text)}`;
  if (id === 'messenger') return phone ? `fb-messenger://share?link=${enc(url)}` : 'https://www.messenger.com/';
  return url;
}

const onPhone = () => window.matchMedia('(pointer: coarse)').matches;
const open = (address) => {
  if (address.startsWith('http')) window.open(address, '_blank', 'noopener,noreferrer');
  else location.href = address;
};

/**
 * @param {object} ctx
 * @param {{code: string, label?: string, expires: number, passcode?: boolean, passcodeViewable?: boolean}} link
 * @param {{readPasscode?: () => Promise<{passcode: string|null}>}} [options]
 */
export function openShare(ctx, link, { readPasscode } = {}) {
  const { t } = ctx;
  const url = shareUrl(link);
  const locked = Boolean(link.passcode && link.passcodeViewable !== false && readPasscode);
  const state = { target: 'copy', theme: DEFAULT_THEME, options: { ...DEFAULT_OPTIONS }, withPass: false, withEnd: false, subject: t('admin.links.sh.subject') };
  let secret = null;

  async function passcode() {
    if (secret !== null || !readPasscode) return secret;
    try {
      secret = (await readPasscode()).passcode;
      if (secret === null) toast(t('admin.links.passcodeOld'), { ms: 5000 });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast(t('hub.errors.generic'), { ms: 4000 });
    }
    return secret;
  }

  /* ---------- the address and the passcode ---------- */
  const rows = [el('div', { class: 'adm-share-address' }, el('span', { class: 'adm-share-url', text: url.replace(/^https?:\/\//, '') }), copyButton(ctx, url, { label: t('admin.links.sh.copyLink') }))];
  if (link.passcode) {
    const value = el('code', { class: 'adm-passnow-value', text: '••••••••' });
    const eye = el('button', { class: 'ui-iconbtn', type: 'button', 'aria-pressed': 'false', 'aria-label': t('admin.links.passcodeShow'), on: { click: async () => {
      const show = eye.getAttribute('aria-pressed') !== 'true';
      if (show && (await passcode()) === null) return;
      value.textContent = show ? secret : '••••••••';
      eye.setAttribute('aria-pressed', String(show));
      eye.setAttribute('aria-label', t(show ? 'admin.links.passcodeHide' : 'admin.links.passcodeShow'));
      fill(eye, icon(show ? 'eye-slash' : 'eye', { size: 16 }));
    } } }, icon('eye', { size: 16 }));
    rows.push(locked ? el('div', { class: 'adm-passnow' }, el('span', { class: 'adm-passnow-text' }, el('span', { class: 'ui-label', text: t('admin.links.sh.passcode') }), value), eye, copyButton(ctx, passcode, { label: t('admin.links.passcodeCopy') })) : el('p', { class: 'ui-hint', text: t('admin.links.passcodeOld') }));
  }

  /* ---------- the message ---------- */
  const message = () =>
    [t('admin.links.sh.msg'), url, state.withPass && secret ? t('admin.links.sh.msgPass', { code: secret }) : '', state.withEnd ? t('admin.links.sh.msgEnd', { when: formatMoment(link.expires) }) : ''].filter(Boolean).join('\n');
  const passSwitch = (id, on, change) => {
    if (!locked) return null;
    const row = toggle(id, t('admin.links.sh.withPass'), '', on, async (checked) => {
      if (checked && (await passcode()) === null) row.querySelector('input').checked = false;
      else change(checked);
    });
    return row;
  };

  function messagePanel(id) {
    const text = el('textarea', { class: 'ui-input adm-plain adm-msg', rows: '5', 'aria-label': t('admin.links.sh.preview') });
    text.value = message();
    const redo = (key) => (checked) => {
      state[key] = checked;
      text.value = message();
    };
    const subject = id === 'gmail' ? el('input', { class: 'ui-input adm-plain', type: 'text', value: state.subject, 'aria-label': t('admin.links.sh.subjectLabel'), on: { input: (e) => { state.subject = e.target.value; } } }) : null;
    const go = async () => {
      const value = text.value;
      if (id === 'copy') {
        if (await copyText(value)) {
          announce(t('common.copied'));
          tick(main);
        } else toast(t('admin.links.copyFailed'), { ms: 4000 });
        return;
      }
      if (id === 'more') return void navigator.share({ title: link.label || 'SendTurzo', text: value }).catch(() => {});
      if (id === 'messenger' && (await copyText(value))) toast(t('admin.links.sh.copiedPaste'), { ms: 4000 });
      open(shareTarget(id, { url, text: value, subject: state.subject, phone: onPhone() }));
    };
    const main = el('button', { class: 'ui-btn ui-btn-primary adm-share-go', type: 'button', on: { click: go } }, icon(TARGETS.find((x) => x.id === id).icon, { size: 16 }), t(`admin.links.sh.go.${id}`));
    return el(
      'div',
      { class: 'adm-share-panel' },
      subject,
      text,
      passSwitch('sh-pass', state.withPass, redo('withPass')),
      toggle('sh-end', t('admin.links.sh.withEnd'), '', state.withEnd, redo('withEnd')),
      id === 'messenger' ? el('p', { class: 'ui-hint', text: t(onPhone() ? 'admin.links.sh.messengerPhone' : 'admin.links.sh.messengerDesk') }) : null,
      main,
    );
  }

  /* ---------- the QR card ---------- */
  function qrPanel() {
    const canvas = el('canvas', { class: 'adm-qrx-canvas', role: 'img', 'aria-label': t('admin.links.qrLabel') });
    // v1.4.1: the words above the code can be changed, and stay changed in this browser.
    let heading = prefs.get('qrHeading');
    if (typeof heading !== 'string') heading = undefined;
    const card = (theme, options) => ({ url, theme, options, heading, title: link.label || '', passcode: secret || '', closes: t('admin.links.sh.msgEnd', { when: formatMoment(link.expires) }) });
    let failed = false;
    let tall = 0;
    const paint = () => {
      try {
        drawCard(canvas, card(state.theme, state.options));
        // v1.4.0: the box around the picture keeps its height; a card that grew or shrank eases into place.
        if (tall && tall !== canvas.height && canvas.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          canvas.animate([{ opacity: 0.55, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
        }
        tall = canvas.height;
      } catch {
        failed = true;
      }
    };
    const thumbs = THEMES.map((th) => {
      const small = el('canvas', { class: 'adm-qrx-thumb', 'aria-hidden': 'true' });
      try {
        drawCard(small, { url, theme: th.id, options: { address: false } });
      } catch {
        failed = true;
      }
      const button = el('button', { class: 'adm-qrx-theme', type: 'button', 'aria-pressed': String(th.id === state.theme), on: { click: () => {
        state.theme = th.id;
        state.options.logo = null;
        for (const other of thumbs) other.setAttribute('aria-pressed', String(other === button));
        if (heading === undefined) words.value = themeOf(th.id).heading || '';
        logo.querySelector('input').checked = themeOf(th.id).logo;
        paint();
      } } }, small, el('span', { text: th.name }));
      return button;
    });
    const words = el('input', { id: 'qr-heading', class: 'ui-input adm-plain', type: 'text', maxlength: '60', placeholder: t('admin.links.sh.headingNone'), on: { input: (e) => { heading = e.target.value.trim(); prefs.set('qrHeading', heading); paint(); } } });
    words.value = heading ?? themeOf(state.theme).heading ?? '';
    const set = (key) => (checked) => {
      state.options[key] = checked;
      paint();
    };
    const logo = toggle('qr-logo', t('admin.links.sh.logo'), '', state.options.logo ?? themeOf(state.theme).logo, set('logo'));
    // v1.4.0: "Full address" means nothing while no address is shown.
    const domain = toggle('qr-domain', t('admin.links.sh.domain'), '', state.options.domain, set('domain'));
    domain.querySelector('input').disabled = !state.options.address;
    const address = toggle('qr-address', t('admin.links.sh.address'), '', state.options.address, (checked) => {
      domain.querySelector('input').disabled = !checked;
      set('address')(checked);
    });
    const name = () => `sendturzo-${link.code.slice(0, 40)}-${state.theme}.png`;
    const blob = () => new Promise((done) => canvas.toBlob(done, 'image/png'));
    async function download() {
      const file = await blob();
      if (!file) return;
      const href = URL.createObjectURL(file);
      el('a', { href, download: name() }).click();
      setTimeout(() => URL.revokeObjectURL(href), 2000);
    }
    async function shareImage() {
      const file = await blob();
      if (file) navigator.share({ files: [new File([file], name(), { type: 'image/png' })] }).catch(() => {});
    }
    const canShareFile = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] });
    paint();
    if (failed) return el('p', { class: 'adm-muted', text: t('admin.links.qrFailed') });
    return el(
      'div',
      { class: 'adm-share-panel adm-qrx' },
      el(
        'div',
        { class: 'adm-qrx-main' }, // the save button stays beside the picture, in view
        el('div', { class: 'adm-qrx-view' }, canvas),
        el('div', { class: 'adm-share-actions' }, el('button', { class: 'ui-btn ui-btn-primary', type: 'button', on: { click: download } }, icon('download', { size: 16 }), t('admin.links.saveImage')), canShareFile ? el('button', { class: 'ui-btn', type: 'button', on: { click: shareImage } }, icon('share-nodes', { size: 16 }), t('admin.links.sh.image')) : null),
      ),
      el(
        'div',
        { class: 'adm-qrx-side' },
        el('div', { class: 'adm-qrx-themes', role: 'group', 'aria-label': t('admin.links.sh.themes') }, thumbs),
        el(
          'div',
          { class: 'adm-qrx-options' },
          el('label', { class: 'adm-qrx-heading', for: 'qr-heading' }, el('span', { class: 'ui-label', text: t('admin.links.sh.heading') }), words),
          logo,
          address,
          domain,
          link.label ? toggle('qr-title', t('admin.links.sh.name'), '', state.options.title, set('title')) : null,
          passSwitch('qr-pass', state.options.passcode, set('passcode')),
          toggle('qr-end', t('admin.links.sh.withEnd'), '', state.options.end, set('end')),
        ),
      ),
    );
  }

  /* ---------- the sheet ---------- */
  const panel = el('div', {});
  const tabs = TARGETS.filter((target) => !target.needs || target.needs()).map((target) => {
    const button = el('button', { class: 'adm-target', type: 'button', 'aria-pressed': String(target.id === state.target), dataset: { target: target.id }, on: { click: () => {
      state.target = target.id;
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === button));
      paintPanel();
      showPicture();
    } } }, el('span', { class: 'adm-target-icon' }, icon(target.icon, { size: 20 })), el('span', { text: t(`admin.links.sh.to.${target.id}`) }));
    return button;
  });
  const paintPanel = () => fill(panel, state.target === 'qr' ? qrPanel() : messagePanel(state.target));
  // v1.4.1: choosing the QR code brings its picture to the top of the popup.
  const showPicture = () => {
    if (state.target !== 'qr') return;
    requestAnimationFrame(() => panel.querySelector('.adm-qrx-view')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  };
  paintPanel();
  return openSheet({
    title: link.label || t('admin.links.shareTitle'),
    closeLabel: t('common.close'),
    className: 'adm-share-sheet',
    body: el('div', { class: 'adm-share' }, rows, el('div', { class: 'adm-targets', role: 'group', 'aria-label': t('admin.links.share') }, tabs), panel),
  });
}
