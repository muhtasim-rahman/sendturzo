/*
 * Purpose: small pure helpers about the files a sender picks: which kind of file it is (for the icon and the preview), matching a file again
 *   after a reload, and checking a new batch against the link's limits before anything is sent.
 * Added: v1.3.0
 * Notes: the same limits are enforced again by the Worker at every file (worker/src/sends.js); this check only lets the page explain it kindly
 *   and early. Empty files are refused here because Drive's resumable upload needs at least one byte. Pure, tested in tests/send-core.test.mjs.
 */
const IMAGE = /^(jpe?g|png|gif|webp|avif|bmp|svg|heic|heif|tiff?)$/;
const VIDEO = /^(mp4|m4v|mov|webm|mkv|avi|3gp|mpe?g)$/;
const AUDIO = /^(mp3|m4a|aac|wav|ogg|oga|opus|flac|amr)$/;
const TEXT = /^(txt|md|csv|json|log|xml|html?|css|js|rtf)$/;

const extOf = (name) => {
  const i = String(name).lastIndexOf('.');
  return i < 0 ? '' : String(name).slice(i + 1).toLowerCase();
};

/** @returns {'image'|'video'|'audio'|'pdf'|'text'|'other'} */
export function fileKind({ name, type }) {
  const t = String(type || '').toLowerCase();
  const e = extOf(name);
  if (t.startsWith('image/') || IMAGE.test(e)) return 'image';
  if (t.startsWith('video/') || VIDEO.test(e)) return 'video';
  if (t.startsWith('audio/') || AUDIO.test(e)) return 'audio';
  if (t === 'application/pdf' || e === 'pdf') return 'pdf';
  if (t.startsWith('text/') || TEXT.test(e)) return 'text';
  return 'other';
}

/** Is `file` (a File) the file that was remembered as `was` ({name, size, modified})? */
export const sameFile = (was, file) => was.name === file.name && was.size === file.size && was.modified === file.lastModified;

/**
 * Split a new batch into what can be added and what cannot, in order, keeping one reason per refused file.
 * @param {{name: string, size: number}[]} batch
 * @param {{files: number, bytes: number}} have what the queue already holds
 * @param {{fileSize: number, files: number, total: number}} limits
 */
export function validateFiles(batch, have, limits) {
  const accepted = [];
  const refused = [];
  let files = have.files;
  let bytes = have.bytes;
  for (const file of batch) {
    let reason = null;
    if (!(file.size > 0)) reason = 'empty';
    else if (limits.fileSize > 0 && file.size > limits.fileSize) reason = 'too_large';
    else if (files + 1 > limits.files) reason = 'too_many_files';
    else if (bytes + file.size > limits.total) reason = 'too_big_total';
    if (reason) refused.push({ file, reason });
    else {
      accepted.push(file);
      files++;
      bytes += file.size;
    }
  }
  return { accepted, refused };
}
