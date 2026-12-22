/*
 * Purpose: turn what was dropped on the page into a flat list of files, opening dropped folders (desktop browsers that allow it).
 * Added: v1.3.0
 * Notes: the folder entries must be taken from the drop event synchronously, so call `collectDropped(event.dataTransfer)` straight from the
 *   `drop` handler (everything after the first `await` may happen later). Folders are opened to any depth but at most `max` files are taken, so a
 *   huge folder cannot freeze the page; the page's own limits (validateFiles) then decide what is accepted. Where `webkitGetAsEntry` does not exist
 *   (or a drop has no folders) the plain file list is used. A file that cannot be read is skipped.
 */
const readBatch = (reader) => new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
const fileOf = (entry) => new Promise((resolve) => entry.file(resolve, () => resolve(null)));

async function walk(entry, out, max) {
  if (out.length >= max) return;
  if (entry.isFile) {
    const file = await fileOf(entry);
    if (file) out.push({ file });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = entry.createReader();
  for (;;) {
    const batch = await readBatch(reader);
    if (!batch.length || out.length >= max) return;
    for (const child of batch) await walk(child, out, max);
  }
}

/** @returns {Promise<{file: File}[]>} */
export async function collectDropped(dataTransfer, max = 1000) {
  const items = [...(dataTransfer.items || [])].filter((i) => i.kind === 'file');
  if (!items.length || typeof items[0].webkitGetAsEntry !== 'function') return [...dataTransfer.files].map((file) => ({ file }));
  const entries = items.map((i) => i.webkitGetAsEntry()); // taken now: they are gone once the event ends
  const plain = [...dataTransfer.files];
  if (!entries.some((e) => e && e.isDirectory)) return plain.map((file) => ({ file }));
  const out = [];
  for (const entry of entries) if (entry) await walk(entry, out, max);
  return out;
}
