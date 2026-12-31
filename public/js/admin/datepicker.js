/*
 * Purpose: the panel's date and time chooser: a popup with quick days, a calendar, a clock with quick times, and the chosen moment
 *   written out; nothing is chosen until OK.
 * Added: v1.3.1 (flatpickr); a popup with OK since v1.3.2; Vanilla Calendar Pro since v1.3.3 (the owner's choice)
 * Notes: vanilla-calendar-pro 3.4.3 is self-hosted (public/vendor, pinned by hash) and loaded only when first used. Only its layout
 *   styles are loaded; the colours come from the site's tokens (admin-picker.css), so dark mode needs nothing of its own.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatMoment } from '../core/format.js';
import { attachStepper } from '../core/stepper.js';

const BASE = '/vendor/vanilla-calendar';
let loading = null;

export function loadPicker() {
  if (window.VanillaCalendarPro) return Promise.resolve(window.VanillaCalendarPro);
  loading ??= new Promise((resolve, reject) => {
    const style = el('link', { rel: 'stylesheet', href: `${BASE}/layout.css` });
    const script = el('script', { src: `${BASE}/index.js` });
    script.addEventListener('load', () => resolve(window.VanillaCalendarPro));
    script.addEventListener('error', () => {
      loading = null;
      script.remove();
      style.remove();
      reject(new Error('picker'));
    });
    // Before the panel's styles, so the site's rules win over the library's.
    document.head.prepend(style);
    document.head.append(script);
  });
  return loading;
}

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** `18:05` as the calendar writes it: `06:05 PM`. */
export const clock12 = (h, m) => `${pad(h % 12 || 12)}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
/** `06:05 PM` (or `18:05`) back to hours and minutes, or null. */
export function readClock(text) {
  const found = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(text || '').trim());
  if (!found) return null;
  let h = Number(found[1]);
  const m = Number(found[2]);
  if (found[3]) h = (h % 12) + (found[3].toUpperCase() === 'PM' ? 12 : 0);
  return h > 23 || m > 59 ? null : { h, m };
}

const DAYS = [
  ['admin.duration.today', 0],
  ['admin.duration.tomorrow', 1],
  ['admin.duration.week', 7],
  ['admin.duration.month', 30],
];
const TIMES = [[9, 0], [12, 0], [18, 0], [23, 59]];

/**
 * @param {{t: Function}} ctx
 * @param {{value?: number, min?: () => number, max?: () => number, title?: string}} options times are epoch seconds
 * @returns {Promise<number|null>} the chosen time, or null when the popup was closed without OK
 */
export function pickDate(ctx, { value = 0, min, max, title } = {}) {
  const { t } = ctx;
  return new Promise((resolve) => {
    const floor = min ? new Date(min() * 1000) : null;
    const ceil = max ? new Date(max() * 1000) : null;
    // Start at the given time; else tomorrow at this hour (rounded up to a full minute), which is what most choices are near.
    const start = value ? new Date(value * 1000) : new Date(Math.ceil((Date.now() + 86400000) / 60000) * 60000);
    if (floor && start < floor) start.setTime(floor.getTime() + 60000);
    let chosen = new Date(start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes());
    let calendar = null;
    let answer = null;
    let sheet = null;
    const host = el('div', { class: 'adm-cal' }, el('p', { class: 'adm-muted', text: '…' }));
    const when = el('p', { class: 'adm-cal-when', role: 'status' });
    const inRange = (d) => (!floor || d >= floor) && (!ceil || d <= ceil);
    const ok = el('button', { class: 'ui-btn ui-btn-primary', type: 'button', disabled: true }, icon('check', { size: 16 }), t('admin.duration.ok'));
    const dayChips = el('div', { class: 'adm-quick', role: 'group', 'aria-label': t('admin.duration.quickDays') });
    const timeChips = el('div', { class: 'adm-quick', role: 'group', 'aria-label': t('admin.duration.quickTimes') });
    const dayFrom = (days) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      return d;
    };
    function paint() {
      const fine = inRange(chosen);
      when.textContent = fine ? formatMoment(Math.floor(chosen.getTime() / 1000)) : t(floor && chosen < floor ? 'admin.duration.tooEarly' : 'admin.duration.tooLong');
      when.classList.toggle('adm-status-bad', !fine);
      ok.disabled = !fine || !calendar;
      fill(
        dayChips,
        DAYS.map(([key, days]) => {
          const day = dayFrom(days);
          const usable = (!floor || ymd(day) >= ymd(floor)) && (!ceil || ymd(day) <= ymd(ceil));
          return el('button', { class: 'adm-chip', type: 'button', disabled: usable ? null : true, 'aria-pressed': String(ymd(day) === ymd(chosen)), text: t(key), on: { click: () => move(day, chosen.getHours(), chosen.getMinutes(), true) } });
        }),
      );
      fill(timeChips, TIMES.map(([h, m]) => el('button', { class: 'adm-chip', type: 'button', 'aria-pressed': String(chosen.getHours() === h && chosen.getMinutes() === m), text: clock12(h, m).replace(/^0/, ''), on: { click: () => move(chosen, h, m, true) } })));
    }
    /** Choose a day and a time; `redraw` also moves the calendar there (a chip was used, not the calendar itself). */
    function move(day, h, m, redraw) {
      chosen = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
      if (redraw) calendar?.set({ selectedDates: [ymd(chosen)], selectedMonth: chosen.getMonth(), selectedYear: chosen.getFullYear(), selectedTime: clock12(h, m) }, { dates: true, month: true, year: true, time: true });
      paint();
    }
    ok.addEventListener('click', () => {
      answer = Math.floor(chosen.getTime() / 1000);
      sheet.close();
    });
    const cancel = el('button', { class: 'ui-btn', type: 'button', on: { click: () => sheet.close() } }, t('common.cancel'));
    sheet = openSheet({
      title: title || t('admin.duration.pickDate'),
      closeLabel: t('common.close'),
      body: el('div', { class: 'adm-datesheet' }, dayChips, host, timeChips, when, el('div', { class: 'ui-actions adm-datesheet-actions' }, cancel, ok)),
      onClose: () => {
        calendar?.destroy();
        calendar = null;
        resolve(answer);
      },
    });
    paint();
    loadPicker().then(
      ({ Calendar, time }) => {
        if (!host.isConnected) return;
        const box = el('div', { class: 'adm-vc' });
        // v1.4.0: hour and minute step with the wheel and the arrow keys (delegated: the calendar redraws these fields).
        attachStepper(box, (input) => (input.name === 'hour' ? { min: 1, max: 12, wrap: true, pad: 2 } : { min: 0, max: 59, wrap: true, pad: 2 }), '[data-vc-time-input] input');
        fill(host, box);
        calendar = new Calendar(box, {
          extensions: [time],
          locale: 'en-GB',
          firstWeekday: 6,
          selectedWeekends: [],
          selectedTheme: 'light',
          enableDateToggle: false,
          selectionTimeMode: 12,
          timeStepMinute: 1,
          selectedDates: [ymd(chosen)],
          selectedMonth: chosen.getMonth(),
          selectedYear: chosen.getFullYear(),
          selectedTime: clock12(chosen.getHours(), chosen.getMinutes()),
          ...(floor ? { dateMin: ymd(floor), displayDisabledDates: true } : {}),
          ...(ceil ? { dateMax: ymd(ceil) } : {}),
          onClickDate: (self) => {
            const [y, mo, d] = String(self.context.selectedDates[0] || ymd(chosen)).split('-').map(Number);
            move(new Date(y, mo - 1, d), chosen.getHours(), chosen.getMinutes(), false);
          },
          onChangeTime: (self) => {
            const at = readClock(self.context.selectedTime);
            if (at) move(chosen, at.h, at.m, false);
          },
        });
        calendar.init();
        paint();
      },
      () => fill(host, el('p', { class: 'adm-status adm-status-bad', role: 'alert', text: t('admin.duration.pickFailed') })),
    );
  });
}
