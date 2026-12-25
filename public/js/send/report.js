/*
 * Purpose: the short error summary a sender can copy or mail to the owner: what was tried, what failed and on what kind of device.
 * Added: v1.3.2
 * Notes: written in English whatever the page language, because it is for the owner. It holds no token, no Drive address and no passcode:
 *   only the link's address, times, file names, sizes and short error codes. `buildReport` is pure (sender.test.mjs). The mail address comes
 *   from the Worker (CONTACT_EMAIL); without it the second button opens the contact page.
 */
import { el, announce } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { CONTACT_URL } from './creator.js';

const MAX_LINES = 40;
const MAILTO_MAX = 1600;

export function buildReport({ code, version = '', time = '', device = '', result = '', reason = '', sent = 0, total = 0, failed = [] }) {
  const lines = ['SendTurzo error report', `Version: ${version || '?'}`, `Link: ${code}`, `Time: ${time}`, `Device: ${device}`];
  if (total) lines.push(`Sent: ${sent} of ${total} files`);
  if (result) lines.push(`Result: ${result}`);
  if (reason) lines.push(`Reason: ${reason}`);
  if (failed.length) {
    lines.push(`Not sent (${failed.length}):`);
    failed.slice(0, MAX_LINES).forEach((f, i) => lines.push(`${i + 1}. ${f.name} | ${formatBytes(f.size)} | ${f.error || 'not started'}${f.sent ? ` | ${formatBytes(f.sent)} went` : ''}`));
    if (failed.length > MAX_LINES) lines.push(`and ${failed.length - MAX_LINES} more`);
  }
  return lines.join('\n');
}

/** A short, human line for the device: browser, system, screen and connection. */
export function deviceLine(nav = navigator, scr = screen) {
  const ua = nav.userAgent || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  const version = /(?:Edg|SamsungBrowser|Firefox|Chrome|CriOS|Version)\/(\d+)/.exec(ua)?.[1] || '';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'device';
  return [`${browser} ${version}`.trim(), system, `${scr.width}x${scr.height}`, nav.connection?.effectiveType || '', nav.onLine === false ? 'offline' : ''].filter(Boolean).join(', ');
}

export const mailtoFor = (address, text) => `mailto:${address}?subject=${encodeURIComponent('SendTurzo error report')}&body=${encodeURIComponent(text.length > MAILTO_MAX ? `${text.slice(0, MAILTO_MAX)}\n...` : text)}`;

/** The code block with its two buttons. */
export function reportBlock(t, text, { contact = '' } = {}) {
  const code = el('pre', { class: 'snd-report-code', tabindex: '0' }, el('code', { text }));
  const copy = el('button', { class: 'ui-btn ui-btn-compact', type: 'button' }, icon('copy', { size: 14 }), t('send.report.copy'));
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.replaceChildren(icon('check', { size: 14 }), t('common.copied'));
      announce(t('common.copied'));
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    }
  });
  const mail = contact
    ? el('a', { class: 'ui-btn ui-btn-compact', href: mailtoFor(contact, text) }, icon('envelope', { size: 14 }), t('send.report.email'))
    : el('a', { class: 'ui-btn ui-btn-compact', href: CONTACT_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('envelope', { size: 14 }), t('send.report.page'));
  return el('section', { class: 'snd-report' }, el('div', { class: 'snd-report-head' }, el('strong', { text: t('send.report.title') }), el('span', { class: 'snd-muted', text: t('send.report.hint') })), code, el('div', { class: 'ui-actions' }, copy, mail));
}
