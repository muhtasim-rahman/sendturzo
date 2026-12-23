/*
 * Purpose: the panel's date and time chooser: an inline calendar from flatpickr, loaded from /vendor only when it is first opened.
 * Added: v1.3.1 (the owner asked for a library: the browser's own picker is poor on a computer)
 * Notes: flatpickr 4.6.13 is self-hosted (public/vendor, pinned by hash), so the site's rules need no other host. Colours follow the
 *   site's tokens (admin.css), so dark mode works.
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';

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
 * A button that opens a calendar under itself.
 * @param {{label: string, failed: string, value?: number, min?: () => number, max?: () => number, onPick: (epoch: number) => void}} options
 *   times are epoch seconds
 * @returns {{element: HTMLElement, close: () => void}}
 */
export function dateField({ label, failed, value = 0, min, max, onPick }) {
  let picker = null;
  const host = el('div', { class: 'adm-cal', hidden: true });
  const button = el('button', { class: 'ui-btn adm-inline', type: 'button', 'aria-expanded': 'false' }, icon('calendar-days', { size: 16 }), label);
  function close() {
    picker?.destroy();
    picker = null;
    host.hidden = true;
    host.replaceChildren();
    button.setAttribute('aria-expanded', 'false');
  }
  button.addEventListener('click', async () => {
    if (!host.hidden) return close();
    host.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    let flatpickr;
    try {
      flatpickr = await loadPicker();
    } catch {
      return fill(host, el('p', { class: 'adm-status adm-status-bad', text: failed }));
    }
    if (host.hidden) return;
    const input = el('input', { type: 'text', class: 'ui-sr', tabindex: '-1', 'aria-hidden': 'true' });
    fill(host, input);
    picker = flatpickr(input, {
      inline: true,
      enableTime: true,
      disableMobile: true,
      minuteIncrement: 5,
      defaultDate: value ? new Date(value * 1000) : null,
      minDate: min ? new Date(min() * 1000) : null,
      maxDate: max ? new Date(max() * 1000) : null,
      onChange: (dates) => {
        if (!dates[0]) return;
        value = Math.floor(dates[0].getTime() / 1000);
        onPick(value);
      },
    });
  });
  return { element: el('div', { class: 'adm-datefield' }, button, host), close };
}
