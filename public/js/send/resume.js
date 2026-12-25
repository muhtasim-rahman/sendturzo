/*
 * Purpose: bringing back what was saved before a reload: read the files again, and ask for the ones that cannot be read by themselves.
 * Added: v1.3.1 (the resume card was part of pages/send.js in v1.3.0; it lists the files since v1.3.2)
 * Notes: a file comes back from the copy on this device, or through a file handle that is still allowed. Handles that need permission and
 *   files with neither are listed; one press asks for permission, then the chooser opens for the rest (matched by name, size and time).
 *   Entries marked `done` had already arrived and need no bytes.
 */
import { el, fill } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { formatBytes } from '../core/format.js';
import { sameFile } from './files.js';

/** @returns {Promise<{found: object[], lost: object[], done: object[]}>} found entries carry `file` */
export async function readSaved(saved, copyOf) {
  const found = [];
  const lost = [];
  const done = saved.files.filter((f) => f.done);
  for (const f of saved.files) {
    if (f.done) continue;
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
  return { found, lost, done };
}

/** The card for an unfinished send that cannot carry on by itself. `onReady(files, later)` gets every unfinished file again. */
export function renderResume(host, t, { saved, read, onReady, onDiscard }) {
  const have = new Map(read.found.map((f) => [f.id, f]));
  const open = saved.files.filter((f) => !f.later && !f.done);
  const missing = () => open.filter((f) => !have.has(f.id));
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
  const done = () => onReady(open.map((f) => have.get(f.id)), [...have.values()].filter((f) => f.later));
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
  const total = open.reduce((sum, f) => sum + f.size, 0);
  const listed = saved.files.filter((f) => !f.later);
  fill(
    host,
    el(
      'section',
      { class: 'snd-card snd-resume', 'aria-live': 'polite' },
      el('span', { class: 'snd-badge' }, icon('rotate', { size: 24 })),
      el('h1', { class: 'snd-title', text: t('send.resumeNow.title') }),
      el('p', { class: 'snd-text', text: t('send.resumeNow.text', { count: open.length, size: formatBytes(total) }) }),
      el(
        'ul',
        { class: 'snd-files snd-list snd-list-compact' },
        listed.map((f) => el('li', { class: 'snd-file', 'data-state': f.done ? 'done' : 'queued' }, el('span', { class: 'snd-thumb' }, icon(f.done ? 'check' : 'clock', { size: 13 })), el('span', { class: 'snd-file-name', text: f.name }), el('span', { class: 'snd-file-size', text: f.done ? t('send.fileState.done') : formatBytes(f.size) }))),
      ),
      status,
      el('div', { class: 'snd-dock' }, el('button', { class: 'ui-btn', type: 'button', on: { click: () => onDiscard() } }, t('send.resumeNow.discard')), go),
      chooser,
    ),
  );
}
