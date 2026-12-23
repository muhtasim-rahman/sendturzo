/*
 * Purpose: bringing back what was saved before a reload: read the files again, and ask for the ones that cannot be read by themselves.
 * Added: v1.3.1 (the resume card was part of pages/send.js in v1.3.0)
 * Notes: a file comes back from the copy on this device, or through a file handle that is still allowed. Handles that need permission and
 *   files with neither are listed; one press asks for permission, then the chooser opens for the rest (matched by name, size and time).
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { sameFile } from './files.js';

/** @returns {Promise<{found: object[], lost: object[]}>} found entries carry `file` */
export async function readSaved(saved, copyOf) {
  const found = [];
  const lost = [];
  for (const f of saved.files) {
    let file = f.copy ? await copyOf(f.id) : null;
    if (!file && f.handle) {
      try {
        if ((await f.handle.queryPermission({ mode: 'read' })) === 'granted') {
          const got = await f.handle.getFile();
          if (sameFile(f, got)) file = got;
        }
      } catch {
        file = null;
      }
    }
    if (file && !(file instanceof File)) file = new File([file], f.name, { type: f.type, lastModified: f.modified });
    if (file) found.push({ ...f, file });
    else lost.push({ ...f, copy: false });
  }
  return { found, lost };
}

/** The card for an unfinished send that cannot carry on by itself. `onReady(files, later)` gets every file of the send again. */
export function renderResume(host, t, { saved, read, onReady, onDiscard }) {
  const have = new Map(read.found.map((f) => [f.id, f]));
  const missing = () => saved.files.filter((f) => !f.later && !have.has(f.id));
  const chooser = el('input', { type: 'file', multiple: true, hidden: true });
  const status = el('p', { class: 'snd-problem', role: 'alert', hidden: true });
  const say = () => {
    status.textContent = t('send.resumeNow.missing', { names: missing().map((m) => m.name).slice(0, 5).join(', ') });
    status.hidden = false;
  };
  const match = (files) => {
    for (const w of missing()) {
      const file = files.find((f) => sameFile(w, f));
      if (file) have.set(w.id, { ...w, file });
    }
  };
  const done = () => onReady(saved.files.filter((f) => !f.later).map((f) => have.get(f.id)), [...have.values()].filter((f) => f.later));
  const go = el('button', { class: 'ui-btn ui-btn-primary snd-send', type: 'button' }, icon('play', { size: 16 }), t('send.resumeNow.continue'));
  go.addEventListener('click', async () => {
    for (const w of missing()) {
      if (!w.handle) continue;
      try {
        if ((await w.handle.requestPermission({ mode: 'read' })) === 'granted') match([await w.handle.getFile()]);
      } catch {
        // the handle is gone or refused: the sender chooses the file again
      }
    }
    if (!missing().length) return done();
    say();
    chooser.click();
  });
  chooser.addEventListener('change', () => {
    match([...chooser.files]);
    chooser.value = '';
    if (!missing().length) return done();
    say();
  });
  const total = saved.files.reduce((sum, f) => sum + f.size, 0);
  fill(
    host,
    el(
      'section',
      { class: 'snd-app snd-end', 'aria-live': 'polite' },
      el('span', { class: 'snd-end-icon' }, icon('rotate', { size: 28 })),
      el('h1', { class: 'snd-title', text: t('send.resumeNow.title') }),
      el('p', { class: 'snd-text', text: t('send.resumeNow.text', { count: saved.files.length, size: formatBytes(total) }) }),
      status,
      el('div', { class: 'snd-dock' }, el('button', { class: 'ui-btn', type: 'button', on: { click: () => onDiscard() } }, t('send.resumeNow.discard')), go),
      chooser,
    ),
  );
}
