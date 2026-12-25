/*
 * Purpose: dropping files anywhere on the sender's page: a framed veil while they are held over it, then they are added.
 * Added: v1.3.2 (this was part of pages/send.js; the veil has a new look)
 * Notes: only drags that carry files count, and only while the page can take files (`accepting()`). Folders are opened by collect.js.
 */
import { el } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { collectDropped } from './collect.js';

export function dropVeil({ t, accepting, onFiles, win = window }) {
  const title = el('strong', {});
  const text = el('span', {});
  const element = el('div', { class: 'snd-veil', hidden: true, 'aria-hidden': 'true' }, el('div', { class: 'snd-veil-box' }, el('span', { class: 'snd-veil-icon' }, icon('upload', { size: 30 })), title, text));
  let depth = 0;
  const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes('Files');
  win.addEventListener('dragenter', (event) => {
    if (!hasFiles(event) || !accepting()) return;
    depth++;
    element.hidden = false;
  });
  win.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) element.hidden = true;
  });
  win.addEventListener('dragover', (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  win.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    element.hidden = true;
    collectDropped(event.dataTransfer).then(onFiles); // called straight from the event: folder entries are only readable now
  });
  return {
    element,
    paint() {
      title.textContent = t('send.drop.title');
      text.textContent = t('send.drop.text');
    },
  };
}
