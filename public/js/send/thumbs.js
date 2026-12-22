/*
 * Purpose: small preview pictures for the files in the sender's queue, made in the browser from the chosen image.
 * Added: v1.3.0
 * Notes: only images the browser can decode and that are under 60 MB get one; anything else (a HEIC photo, a video) shows an icon instead, which
 *   is not an error. At most two are made at once so a big batch does not freeze the phone. The picture is a tiny JPEG held as an object URL
 *   (the CSP already allows `blob:` images); callers give it back with `release`. Nothing leaves the device. Stripping EXIF from the image that
 *   is sent is a separate matter (docs/PRIVACY-RULES.md section 3) and is not done here: this makes a new picture only for the screen.
 */
const MAX_SOURCE = 60 * 1024 * 1024;
const waiting = [];
let running = 0;

async function make(file, size) {
  if (typeof createImageBitmap !== 'function') return null;
  const bitmap = await createImageBitmap(file, { resizeWidth: size * 2, resizeQuality: 'low' }).catch(() => null);
  if (!bitmap) return null;
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, (size * 2) / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.7));
  return blob ? URL.createObjectURL(blob) : null;
}

function next() {
  while (running < 2 && waiting.length) {
    const job = waiting.shift();
    running++;
    make(job.file, job.size)
      .catch(() => null)
      .then((url) => {
        running--;
        job.resolve(url);
        next();
      });
  }
}

/** @returns {Promise<string | null>} an object URL, or null when this file gets an icon instead */
export function thumbFor(file, size = 96) {
  if (!file || file.size > MAX_SOURCE) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiting.push({ file, size, resolve });
    next();
  });
}

export const release = (url) => {
  if (url) URL.revokeObjectURL(url);
};
