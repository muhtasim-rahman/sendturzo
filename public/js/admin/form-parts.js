/*
 * Purpose: the small building blocks of the link editor: a titled block, a block that folds with a one-line summary, a text field, a switch
 *   and a segmented choice.
 * Added: v1.3.2 (the editor was rebuilt; these were inside link-form.js and link-options.js)
 * Notes: drawing only. Every control reports through its callback; nothing here holds state of its own.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';

export const block = (title, iconName, ...body) => el('section', { class: 'adm-block' }, el('h3', { class: 'adm-block-title' }, icon(iconName, { size: 15 }), title), ...body);

/** @returns {{element: HTMLElement, paint: () => void}} `summary()` says in a few words what is set inside ('' = nothing). */
export function fold(title, iconName, { summary, empty, open = false }, ...body) {
  const note = el('span', { class: 'adm-fold-sum' });
  const element = el('details', { class: 'adm-block adm-fold', open: open ? true : null }, el('summary', {}, icon(iconName, { size: 15 }), el('span', { class: 'adm-fold-title', text: title }), note, icon('chevron-right', { size: 13 })), el('div', { class: 'adm-fold-body' }, ...body));
  const paint = () => {
    const text = summary();
    note.textContent = text || empty;
    note.classList.toggle('is-set', Boolean(text));
  };
  paint();
  return { element, paint };
}

export const field = (id, label, control, hint = null) => el('div', { class: 'ui-field' }, el('label', { class: 'ui-label', for: id, text: label }), control, hint ? el('p', { class: 'ui-hint', text: hint }) : null);

export function textInput(id, value, onInput, extra = {}) {
  const input = el('input', { id, class: 'ui-input adm-plain', type: 'text', autocomplete: 'off', value, ...extra });
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

export function toggle(id, label, hint, value, onChange) {
  const input = el('input', { id, class: 'adm-switch', type: 'checkbox', role: 'switch', checked: value ? true : null });
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'adm-switch-row', for: id }, el('span', { class: 'adm-switch-text' }, el('span', { class: 'adm-switch-label', text: label }), hint ? el('span', { class: 'ui-hint', text: hint }) : null), input);
}

export function segmented(name, label, options, value, onChange) {
  const items = options.map((o) => {
    const input = el('input', { type: 'radio', name, value: o.value, checked: o.value === value ? true : null });
    input.addEventListener('change', () => onChange(o.value));
    return el('label', { class: 'adm-seg-item' }, input, el('span', { text: o.label }));
  });
  return el('div', { class: 'adm-seg', role: 'radiogroup', 'aria-label': label }, items);
}
