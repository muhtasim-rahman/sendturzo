/*
 * Purpose: the panel's date and time chooser: a popup with a calendar and a clock (flatpickr, loaded from /vendor only when first used);
 *   nothing is chosen until OK.
 * Added: v1.3.1 (the owner asked for a library: the browser's own picker is poor on a computer); a popup with OK since v1.3.2
 * Notes: flatpickr 4.6.13 is self-hosted (public/vendor, pinned by hash), so the site's rules need no other host. Colours follow the
 *   site's tokens (admin.css), so dark mode works. The popup is sized so it never needs a scroll bar.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatMoment } from '../core/format.js';

const BASE = '/vendor/flatpickr/flatpickr.min';
let loading = null;

export function loadPicker() {
  if (window.flatpickr) return Promise.resolve(window.flatpickr);
  loading ??= new Promise((resolve, reject) => {
    const style = el('link', { rel: 'stylesheet', href: `${BASE}.css` });
    const script = el('script', { src: `${BASE}.js` });
    script.addEventListener('load', () => resolve(window.flatpickr));
    script.addEventListener('error', () => {
      loading = null;
      script.remove();
      reject(new Error('picker'));
    });
    // Before admin.css, so the site's colours win over the library's.
    document.head.prepend(style);
    document.head.append(script);
  });
  return loading;
}

/**
 * @param {{t: Function}} ctx
 * @param {{value?: number, min?: () => number, max?: () => number, title?: string}} options times are epoch seconds
 * @returns {Promise<number|null>} the chosen time, or null when the popup was closed without OK
 */
export function pickDate(ctx, { value = 0, min, max, title } = {}) {
  const { t } = ctx;
  return new Promise((resolve) => {
    const floor = min ? min() * 1000 : 0;
    let chosen = new Date(Math.max(value ? value * 1000 : Date.now(), floor));
    let picker = null;
    let answer = null;
    let sheet = null;
    const host = el('div', { class: 'adm-cal' }, el('p', { class: 'adm-muted', text: '…' }));
    const when = el('p', { class: 'adm-cal-when', role: 'status' });
    const paint = () => {
      when.textContent = formatMoment(Math.floor(chosen.getTime() / 1000));
    };
    const ok = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', disabled: true }, icon('check', { size: 16 }), t('admin.duration.ok'));
    ok.addEventListener('click', () => {
      answer = Math.floor(chosen.getTime() / 1000);
      sheet.close();
    });
    const cancel = el('button', { class: 'ui-btn', type: 'button', on: { click: () => sheet.close() } }, t('common.cancel'));
    sheet = openSheet({
      title: title || t('admin.duration.pickDate'),
      closeLabel: t('common.close'),
      body: el('div', { class: 'adm-datesheet' }, host, when, el('div', { class: 'ui-actions adm-sheet-actions' }, cancel, ok)),
      onClose: () => {
        picker?.destroy();
        picker = null;
        resolve(answer);
      },
    });
    loadPicker().then(
      (flatpickr) => {
        if (!host.isConnected) return;
        const input = el('input', { type: 'text', class: 'ui-sr', tabindex: '-1', 'aria-hidden': 'true' });
        fill(host, input);
        picker = flatpickr(input, {
          inline: true,
          enableTime: true,
          disableMobile: true,
          minuteIncrement: 1,
          defaultDate: chosen,
          minDate: floor ? new Date(floor) : null,
          maxDate: max ? new Date(max() * 1000) : null,
          onChange: (dates) => {
            if (!dates[0]) return;
            chosen = dates[0];
            paint();
          },
        });
        ok.disabled = false;
        paint();
      },
      () => fill(host, el('p', { class: 'adm-status adm-status-bad', role: 'alert', text: t('admin.duration.pickFailed') })),
    );
  });
}
