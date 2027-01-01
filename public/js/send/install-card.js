/*
 * Purpose: installing SendTurzo as an app: whether to offer it, the button in the sender's header, the banner on the success page,
 *   and the written steps for browsers that offer no install prompt of their own.
 * Added: v1.3.4 (v1.4.0: the button shows wherever the app is not installed yet; before, it needed the browser's prompt event, which
 *   often came before the page listened for it. Its own drawings: an arrow into a tray, and a computer with a phone.)
 * Notes: js/core/install-boot.js keeps that event. "Installed" means: running inside the app, or the browser reported the install
 *   (`appinstalled`, kept in prefs), or getInstalledRelatedApps() names this site. A new prompt event means it is not installed any
 *   more, and wins. The banner promises only what the installed app does: its own window, straight to the last link used.
 *   `installGuide` is pure (install.test.mjs).
 */
import { el, openSheet } from '../core/ui.js';
import { prefs } from '../core/store.js';

export const isInstalled = (win = window) => Boolean(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone);

/** Which written steps fit this browser (a key under send.app.steps). */
export function installGuide(ua = '', touchPoints = 0) {
  if (/FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|; wv\)/i.test(ua)) return 'inapp';
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios';
  const android = /Android/i.test(ua);
  if (/Firefox\//.test(ua)) return android ? 'firefoxAndroid' : 'firefox';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (android) return 'android';
  if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return 'safariMac';
  return 'desktop';
}

function openHelp(t, guide) {
  const steps = el('ol', { class: 'snd-steps' }, t(`send.app.steps.${guide}`).split('\n').map((line) => el('li', { text: line })));
  openSheet({ title: t('send.app.title'), body: el('div', { class: 'snd-steps-body' }, steps, el('p', { class: 'ui-hint', text: t('send.app.already') })), closeLabel: t('common.close'), anchor: true });
}

/**
 * @param {{t: Function, onChange: () => void, win?: Window}} options
 * @returns {{visible: () => boolean, run: () => Promise<void>}}
 */
export function createInstall({ t, onChange, win = window }) {
  let related = false;
  win.navigator.getInstalledRelatedApps?.().then(
    (apps) => {
      if (!apps.length) return;
      related = true;
      onChange();
    },
    () => {},
  );
  win.addEventListener('st-installable', () => {
    prefs.remove('installed');
    related = false;
    onChange();
  });
  win.addEventListener('appinstalled', () => {
    prefs.set('installed', true);
    win.__stInstall = null;
    onChange();
  });
  const visible = () => !isInstalled(win) && (Boolean(win.__stInstall) || (!related && !prefs.get('installed')));
  async function run() {
    const event = win.__stInstall;
    const help = () => openHelp(t, installGuide(win.navigator.userAgent, win.navigator.maxTouchPoints));
    if (!event) return help();
    win.__stInstall = null; // one event can be used once
    try {
      await event.prompt();
    } catch {
      help();
    }
    return onChange();
  }
  return { visible, run };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A small drawing built from a list of shapes (no markup strings: the policy and the gate forbid them). */
function drawing(className, viewBox, shapes) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [key, value] of Object.entries({ class: className, viewBox, focusable: 'false', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

/** An arrow that drops into a tray; the tray gives a little. */
const dropIcon = () => drawing('snd-install-icon', '0 0 24 24', [
  ['path', { class: 'snd-get-arrow', d: 'M12 3.5v10M7.5 9.5l4.5 4.5 4.5-4.5' }],
  ['path', { class: 'snd-get-tray', d: 'M4.5 16.5V18a2.5 2.5 0 0 0 2.5 2.5h10a2.5 2.5 0 0 0 2.5-2.5v-1.5' }],
]);

/** A computer and a phone; the app's tile arrives on one, then on the other. */
const devicesArt = () => drawing('snd-art', '0 0 64 48', [
  ['rect', { class: 'snd-art-screen', x: '3', y: '5', width: '44', height: '30', rx: '4' }],
  ['path', { class: 'snd-art-line', d: 'M1 40.5h40' }],
  ['rect', { class: 'snd-art-tile is-first', x: '17', y: '12', width: '16', height: '16', rx: '5' }],
  ['path', { class: 'snd-art-mark is-first', d: 'M22 23l6-6M23.5 17H28v4.5' }],
  ['rect', { class: 'snd-art-screen is-phone', x: '41', y: '16', width: '20', height: '30', rx: '5' }],
  ['rect', { class: 'snd-art-tile is-second', x: '46', y: '26', width: '10', height: '10', rx: '3' }],
  ['path', { class: 'snd-art-line', d: 'M49 20.5h4' }],
]);

/** The install button of the header. */
export const installButton = (t, onInstall) => el('button', { class: 'snd-install', type: 'button', 'aria-label': t('send.installLong'), title: t('send.installLong'), on: { click: onInstall } }, dropIcon(), el('span', { text: t('send.install') }));

/** @returns {HTMLElement|null} the one-row banner of the success page; null once the app is installed */
export function installCard(t, install) {
  if (!install.visible()) return null;
  return el(
    'section',
    { class: 'snd-getapp', 'aria-label': t('send.app.title') },
    devicesArt(),
    el('div', { class: 'snd-getapp-text' }, el('strong', { text: t('send.app.title') }), el('p', { text: t('send.app.line') })),
    el('button', { class: 'snd-getapp-go', type: 'button', 'aria-label': t('send.installLong'), on: { click: () => install.run() } }, t('send.app.go')),
  );
}
