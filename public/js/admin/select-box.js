/*
 * Purpose: the panel's own dropdown, used instead of the browser's: a button that shows the choice, and a list that opens beside it on a
 *   wide screen and as a sheet on a phone.
 * Added: v1.3.4
 * Notes: arrow keys move through the list; Escape and a tap outside close it.
 */
import { el, fill, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { closePopover, isWide, popover, popoverAnchor } from './popover.js';

/**
 * @param {{t: Function}} ctx
 * @param {{id: string, label: string, options: Array<{value: any, label: string}>, value: any, onChange: (value: any) => void}} config
 */
export function selectBox({ t }, { id, label, options, value, onChange }) {
  let current = value;
  const text = el('span', { class: 'adm-selectbox-text' });
  const button = el('button', { id, class: 'adm-selectbox', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, text, icon('chevron-down', { size: 13 }));
  const paint = () => {
    text.textContent = options.find((o) => o.value === current)?.label ?? '';
  };

  button.addEventListener('click', () => {
    if (popoverAnchor() === button) return closePopover();
    let open = null;
    const items = options.map((o) =>
      el('button', { class: 'adm-option', type: 'button', role: 'option', 'aria-selected': String(o.value === current), on: { click: () => {
        open.close();
        if (o.value === current) return;
        current = o.value;
        paint();
        onChange(current);
      } } }, el('span', { class: 'adm-option-text' }, el('span', { class: 'adm-option-title', text: o.label })), o.value === current ? icon('check', { size: 14 }) : null));
    const list = el('div', { class: 'adm-options', role: 'listbox', 'aria-label': label }, items);
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const at = items.indexOf(document.activeElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    });
    open = isWide() ? popover(button, el('div', { class: 'adm-pop-list' }, list), { match: true }) : openSheet({ title: label, body: list, closeLabel: t('common.close') });
    items.find((i) => i.getAttribute('aria-selected') === 'true')?.focus({ preventScroll: true });
    return undefined;
  });
  fill(button, text, icon('chevron-down', { size: 13 }));
  paint();
  return button;
}
