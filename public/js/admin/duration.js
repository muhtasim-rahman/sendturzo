/*
 * Purpose: how long a link stays open: four quick choices (1 hour, 1, 7 and 30 days), an own amount in minutes, hours or days, or an end
 *   date from a calendar; the maths behind them, and the control. Used by the link form and by the reopen and extend sheets.
 * Added: v1.2.1 (fewer choices and the calendar in v1.3.1)
 * Notes: all times are seconds, the unit the Worker takes (`ttl`, `extend`). The Worker refuses less than 5 minutes and more than 365
 *   days; the same limits are checked here first so the person sees a plain message. `customToSeconds`, `secondsUntil` and `describe`
 *   are pure and tested (tests/duration.test.mjs); `mountDuration` reports a valid number of seconds, or null while the own amount is not
 *   usable. A chosen date becomes seconds counted from `base()`: now, or for an extension the link's present end.
 */
import { el } from '../core/ui.js';
import { formatMoment, formatSpan } from '../core/format.js';
import { dateField } from './datepicker.js';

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
 *   is the starting number of seconds (null: nothing chosen yet). Returns `{element, get, set}`.
 */
export function mountDuration(ctx, { value, onChange, label, idPrefix, base = () => Math.floor(Date.now() / 1000) }) {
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
  const calendar = dateField({
    label: t('admin.duration.pickDate'),
    failed: t('admin.duration.pickFailed'),
    min: () => base() + MIN_SECONDS + 60,
    max: () => base() + MAX_SECONDS,
    onPick: (epoch) => {
      mode = 'date';
      until = epoch;
      amount.value = '';
      seconds = secondsUntil(epoch, base()).seconds ?? null;
      report();
    },
  });

  function paint() {
    for (const [key, chip] of chips) chip.setAttribute('aria-pressed', String(mode === 'preset' && seconds === key));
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
    note.textContent = text;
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
    chips.set(preset.seconds, el('button', { class: 'adm-chip', type: 'button', 'aria-pressed': 'false', text: preset.label, on: { click: () => { mode = 'preset'; seconds = preset.seconds; amount.value = ''; calendar.close(); report(); } } }));
  }
  amount.addEventListener('input', () => {
    mode = 'own';
    fromOwn();
  });

  const element = el('div', { class: 'adm-duration', role: 'group', 'aria-label': label }, el('div', { class: 'adm-chips adm-tiles' }, [...chips.values()]), el('div', { class: 'adm-duration-custom' }, amount, el('div', { class: 'adm-units' }, units)), calendar.element, note);
  paint();
  return {
    element,
    get: () => seconds,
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
