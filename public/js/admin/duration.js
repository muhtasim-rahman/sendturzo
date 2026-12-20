/*
 * Purpose: how long a link stays open: the choices (30 minutes, 1, 3, 6 and 12 hours, 1, 3, 7, 15 and 30 days, or a custom amount),
 *   the maths behind them, and the small control that shows them. Used by the link form and by the reopen and extend sheets.
 * Added: v1.2.1
 * Notes: all times are seconds, the unit the Worker takes (`ttl`, `extend`). The Worker refuses less than 5 minutes and more than 365
 *   days; the same limits are checked here first so the person sees a plain message. `customToSeconds` and `describe` are pure and
 *   tested (tests/duration.test.mjs); `mountDuration` draws chips and an amount with a unit, and reports a valid number of seconds or
 *   null while the custom amount is not usable.
 */
import { el } from '../core/ui.js';
import { formatSpan } from '../core/format.js';

export const MIN_SECONDS = 300;
export const MAX_SECONDS = 365 * 86400;
const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

/** The chips, in order: label shown, seconds. */
export const PRESETS = [
  { label: '30 min', seconds: 30 * MIN },
  { label: '1 hour', seconds: HOUR },
  { label: '3 hours', seconds: 3 * HOUR },
  { label: '6 hours', seconds: 6 * HOUR },
  { label: '12 hours', seconds: 12 * HOUR },
  { label: '1 day', seconds: DAY },
  { label: '3 days', seconds: 3 * DAY },
  { label: '7 days', seconds: 7 * DAY },
  { label: '15 days', seconds: 15 * DAY },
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

/**
 * @param {{t: Function}} ctx
 * @param {{value: number|null, onChange: (seconds: number|null) => void, label: string, idPrefix: string}} options value is the
 *   starting number of seconds (null: nothing chosen yet). Returns `{element, get, set}`.
 */
export function mountDuration(ctx, { value, onChange, label, idPrefix }) {
  const { t } = ctx;
  let seconds = value;
  let custom = value !== null && !presetFor(value);
  const chips = new Map();
  const customChip = el('button', { class: 'adm-chip adm-chip-custom', type: 'button', 'aria-pressed': 'false', text: t('admin.duration.custom') });
  const startCustom = custom ? splitCustom(value) : { amount: '', unit: 'hours' };
  const amount = el('input', { class: 'ui-input adm-duration-amount', id: `${idPrefix}-amount`, type: 'text', inputmode: 'decimal', autocomplete: 'off', value: startCustom.amount, 'aria-label': t('admin.duration.amount'), placeholder: '0' });
  const unit = el('select', { class: 'ui-input adm-duration-unit', id: `${idPrefix}-unit`, 'aria-label': t('admin.duration.unit') }, UNITS.map((u) => el('option', { value: u.key, text: t(`admin.duration.${u.key}`), selected: u.key === startCustom.unit })));
  const note = el('p', { class: 'adm-field-hint', id: `${idPrefix}-note`, role: 'status' });
  const customRow = el('div', { class: 'adm-duration-custom', hidden: !custom }, amount, unit);

  function paint() {
    for (const [key, chip] of chips) chip.setAttribute('aria-pressed', String(!custom && seconds === key));
    customChip.setAttribute('aria-pressed', String(custom));
    customRow.hidden = !custom;
    note.textContent = '';
    if (custom) {
      const result = customToSeconds(amount.value, unit.value);
      if (result.error === 'short') note.textContent = t('admin.duration.tooShort');
      else if (result.error === 'long') note.textContent = t('admin.duration.tooLong');
      else if (result.error === 'number') note.textContent = t('admin.duration.badNumber');
      else if (result.seconds) note.textContent = t('admin.duration.opensFor', { span: describe(result.seconds) });
    } else if (seconds) note.textContent = t('admin.duration.opensFor', { span: describe(seconds) });
  }
  function report() {
    paint();
    onChange(seconds);
  }
  function fromCustom() {
    const result = customToSeconds(amount.value, unit.value);
    seconds = result.seconds ?? null;
    report();
  }

  for (const preset of PRESETS) {
    const chip = el('button', { class: 'adm-chip', type: 'button', 'aria-pressed': 'false', text: preset.label, on: { click: () => { custom = false; seconds = preset.seconds; report(); } } });
    chips.set(preset.seconds, chip);
  }
  customChip.addEventListener('click', () => {
    custom = true;
    fromCustom();
    amount.focus();
  });
  amount.addEventListener('input', fromCustom);
  unit.addEventListener('change', fromCustom);

  const element = el('div', { class: 'adm-duration', role: 'group', 'aria-label': label }, el('div', { class: 'adm-chips' }, [...chips.values(), customChip]), customRow, note);
  paint();
  return {
    element,
    get: () => seconds,
    set(next) {
      seconds = next;
      custom = next !== null && !presetFor(next);
      if (custom) {
        const parts = splitCustom(next);
        amount.value = parts.amount;
        unit.value = parts.unit;
      }
      paint();
    },
  };
}
