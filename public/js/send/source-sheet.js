/*
 * Purpose: on a phone or tablet "Choose files" asks where from: gallery, camera, video, audio or the file manager.
 * Added: v1.3.2 (the owner asked for gallery, camera and files together; a computer goes straight to its file window)
 * Notes: newer phones open only the photo picker or only the file manager from one plain file input, so each choice has its own input with
 *   the `accept` and `capture` that lead there. The press on a tile opens the input directly, which browsers require. Bytes are never
 *   changed; some gallery pickers leave the location out of a photo (PRIVACY-RULES).
 */
import { el, openSheet } from '../core/ui.js';
import { icon } from '../core/icons.js';

/** v1.3.4: `main` ones are large and first; the three recorders sit quieter below them. */
export const SOURCES = [
  { key: 'files', icon: 'folder-open', main: true, attrs: { multiple: true } },
  { key: 'gallery', icon: 'image', main: true, attrs: { accept: 'image/*,video/*', multiple: true } },
  { key: 'camera', icon: 'camera', attrs: { accept: 'image/*', capture: 'environment' } },
  { key: 'video', icon: 'film', attrs: { accept: 'video/*', capture: 'environment' } },
  { key: 'audio', icon: 'music', attrs: { accept: 'audio/*', multiple: true } },
];

export function openSources(t, onFiles) {
  let sheet = null;
  const tiles = SOURCES.map((source) => {
    const input = el('input', { type: 'file', hidden: true, tabindex: '-1', 'aria-hidden': 'true', ...source.attrs });
    input.addEventListener('change', () => {
      const files = [...input.files];
      if (!files.length) return;
      sheet.close();
      onFiles(files);
    });
    const button = el('button', { class: source.main ? 'snd-source is-main' : 'snd-source', type: 'button', on: { click: () => input.click() } }, el('span', { class: 'snd-source-icon' }, icon(source.icon, { size: source.main ? 26 : 18 })), el('span', { text: t(`send.source.${source.key}`) }));
    return el('div', { class: 'snd-source-cell' }, button, input);
  });
  sheet = openSheet({ title: t('send.source.title'), body: el('div', { class: 'snd-srcbox' }, el('div', { class: 'snd-sources is-main' }, tiles.filter((_, i) => SOURCES[i].main)), el('div', { class: 'snd-sources' }, tiles.filter((_, i) => !SOURCES[i].main))), closeLabel: t('common.close') });
  return sheet;
}
