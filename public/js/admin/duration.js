/*
 * Purpose: how long a link stays open: four quick choices (1 hour, 1, 7 and 30 days), an own amount in minutes, hours or days, or an end
 *   date from a calendar; the maths behind them, and the control. Used by the link form and by the reopen and extend sheets.
 * Added: v1.2.1 (fewer choices and the calendar in v1.3.1; the calendar as a popup and `rebase` in v1.3.2)
 * Notes: all times are seconds, the unit the Worker takes (`ttl`, `extend`). The Worker refuses less than 5 minutes and more than 365
 *   days; the same limits are checked here first so the person sees a plain message. `customToSeconds`, `secondsUntil` and `describe`
 *   are pure and tested (duration.test.mjs); `mountDuration` reports a valid number of seconds, or null while the own amount is not
 *   usable. A chosen date becomes seconds counted from `base()`: now, or for an extension the link's present end.
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatMoment, formatSpan } from '../core/format.js';
import { pickDate } from './datepicker.js';
import { attachStepper } from '../core/stepper.js';

export const MIN_SECONDS = 300;
export const MAX_SECONDS = 365 * 86400;
const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

/** The quick choices, in order: label shown, seconds. */
export const PRESETS = [
  { label: '1 hour', seconds: HOUR },
  { label: '1 day', seconds: DAY },
  { label: '7 days', seconds: 7 * DAY },
  { label: '30 days', seconds: 30 * DAY },
];
export const UNITS = [
  { key: 'minutes', label: 'Minutes', seconds: MIN },
  { key: 'hours', label: 'Hours', seconds: HOUR },
  { key: 'days', label: 'Days', seconds: DAY },
];

/**
 * A custom amount and unit as seconds. Returns `{seconds}` or `{error: 'empty'|'number'|'short'|'long'}`.
 * @param {string|number} amount what the person typed
 * @param {'minutes'|'hours'|'days'} unit
 */
export function customToSeconds(amount, unit) {
  const raw = String(amount ?? '').trim();
  if (raw === '') return { error: 'empty' };
  if (!/^\d+(\.\d+)?$/.test(raw)) return { error: 'number' };
  const unitSeconds = UNITS.find((u) => u.key === unit)?.seconds;
  if (!unitSeconds) return { error: 'number' };
  const seconds = Math.round(Number(raw) * unitSeconds);
  if (seconds < MIN_SECONDS) return { error: 'short' };
  if (seconds > MAX_SECONDS) return { error: 'long' };
  return { seconds };
}

/** The preset that has exactly this many seconds, or null (so a stored 90 minutes opens as a custom value). */
export const presetFor = (seconds) => PRESETS.find((p) => p.seconds === seconds) || null;

/** The amount and unit that show `seconds` as a custom value, in the biggest unit that divides it evenly. */
export function splitCustom(seconds) {
  for (const unit of [...UNITS].reverse()) {
    if (seconds % unit.seconds === 0) return { amount: String(seconds / unit.seconds), unit: unit.key };
  }
  return { amount: String(Math.round(seconds / MIN)), unit: 'minutes' };
}

export const describe = (seconds) => formatSpan(seconds);

/** Seconds from `base` to `epoch`, with the same limits as an own amount. */
export function secondsUntil(epoch, base) {
  const seconds = Math.round(epoch - base);
  if (seconds < MIN_SECONDS) return { error: 'short' };
  if (seconds > MAX_SECONDS) return { error: 'long' };
  return { seconds };
}

/**
 * @param {{t: Function}} ctx
 * @param {{value: number|null, onChange: (seconds: number|null) => void, label: string, idPrefix: string, base?: () => number}} options value
 *   is the starting number of seconds (null: nothing chosen yet); `quiet` writes the line under it only for a problem. Returns `{element, get, set, rebase}`.
 */
export function mountDuration(ctx, { value, onChange, label, idPrefix, base = () => Math.floor(Date.now() / 1000), quiet = false }) {
  const { t } = ctx;
  let seconds = value;
  let mode = value !== null && !presetFor(value) ? 'own' : 'preset';
  let until = 0;
  const chips = new Map();
  const start = mode === 'own' ? splitCustom(value) : { amount: '', unit: 'hours' };
  let unit = start.unit;
  const amount = el('input', { class: 'ui-input adm-duration-amount', id: `${idPrefix}-amount`, type: 'text', inputmode: 'decimal', autocomplete: 'off', value: start.amount, placeholder: t('admin.duration.custom'), 'aria-label': t('admin.duration.amount') });
  const units = UNITS.map((u) => el('button', { type: 'button', 'aria-pressed': 'false', text: t(`admin.duration.${u.key}`), on: { click: () => { unit = u.key; fromOwn(); } } }));
  const note = el('p', { class: 'adm-field-hint', id: `${idPrefix}-note`, role: 'status' });
  const dateButton = el('button', { class: 'adm-chip adm-chip-date', type: 'button', 'aria-pressed': 'false' });
  dateButton.addEventListener('click', async () => {
    const epoch = await pickDate(ctx, { value: mode === 'date' ? until : 0, min: () => base() + MIN_SECONDS + 60, max: () => base() + MAX_SECONDS });
    if (!epoch) return;
    mode = 'date';
    until = epoch;
    amount.value = '';
    seconds = secondsUntil(epoch, base()).seconds ?? null;
    report();
  });

  function paint() {
    for (const [key, chip] of chips) chip.setAttribute('aria-pressed', String(mode === 'preset' && seconds === key));
    dateButton.setAttribute('aria-pressed', String(mode === 'date'));
    fill(dateButton, icon('calendar-days', { size: 14 }), mode === 'date' ? formatMoment(until) : t('admin.duration.pickDate'));
    units.forEach((button, i) => button.setAttribute('aria-pressed', String(UNITS[i].key === unit)));
    let text = seconds ? t('admin.duration.opensFor', { span: describe(seconds) }) : '';
    if (mode === 'own') {
      const result = customToSeconds(amount.value, unit);
      if (result.error === 'short') text = t('admin.duration.tooShort');
      else if (result.error === 'long') text = t('admin.duration.tooLong');
      else if (result.error === 'number') text = t('admin.duration.badNumber');
    } else if (mode === 'date') {
      text = seconds ? t('admin.duration.until', { when: formatMoment(until) }) : t('admin.duration.tooShort');
    }
    // `quiet`: the screen around already shows the chosen time, so only a problem is written here.
    const problem = (mode === 'own' && Boolean(customToSeconds(amount.value, unit).error)) || (mode === 'date' && !seconds);
    note.textContent = quiet && !problem ? '' : text;
    note.hidden = !note.textContent;
  }
  function report() {
    paint();
    onChange(seconds);
  }
  function fromOwn() {
    if (!amount.value.trim() && mode !== 'own') return paint();
    mode = 'own';
    seconds = customToSeconds(amount.value, unit).seconds ?? null;
    report();
  }

  for (const preset of PRESETS) {
    chips.set(preset.seconds, el('button', { class: 'adm-chip', type: 'button', 'aria-pressed': 'false', text: preset.label, on: { click: () => { mode = 'preset'; seconds = preset.seconds; amount.value = ''; report(); } } }));
  }
  amount.addEventListener('input', () => {
    mode = 'own';
    fromOwn();
  });
  attachStepper(amount, { min: 1, max: 525600 }); // v1.4.0

  const element = el('div', { class: 'adm-duration', role: 'group', 'aria-label': label }, el('div', { class: 'adm-chips adm-tiles' }, [...chips.values()], dateButton), el('div', { class: 'adm-duration-custom' }, amount, el('div', { class: 'adm-units' }, units)), note);
  paint();
  return {
    element,
    get: () => seconds,
    /** The start moved (the opening time): a chosen end date means a different number of seconds now. */
    rebase() {
      if (mode !== 'date') return;
      seconds = secondsUntil(until, base()).seconds ?? null;
      report();
    },
    set(next) {
      seconds = next;
      mode = next !== null && !presetFor(next) ? 'own' : 'preset';
      if (mode === 'own') {
        const parts = splitCustom(next);
        amount.value = parts.amount;
        unit = parts.unit;
      }
      paint();
    },
  };
}
