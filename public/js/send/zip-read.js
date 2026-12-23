/*
 * Purpose: read a zip file on the device: list what is inside and take one small text entry out. Used for the zip, docx and xlsx previews.
 * Added: v1.3.1
 * Notes: only the parts needed are read (`Blob.slice`), so a large archive is not loaded into memory. Zip64 and encrypted entries are not
 *   read. Unpacking stops at MAX_TEXT, whatever size the archive claims. Pure enough for Node (tests/sender.test.mjs).
 */
const MAX_DIR = 8 * 1024 * 1024;
export const MAX_TEXT = 12 * 1024 * 1024;

export async function zipEntries(blob) {
  const tail = new DataView(await blob.slice(Math.max(0, blob.size - 65557)).arrayBuffer());
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw new Error('not_zip');
  const size = tail.getUint32(at + 12, true);
  const offset = tail.getUint32(at + 16, true);
  if (offset === 0xffffffff || size > MAX_DIR) throw new Error('zip_too_big');
  const buffer = await blob.slice(offset, offset + size).arrayBuffer();
  const dir = new DataView(buffer);
  const decoder = new TextDecoder();
  const found = [];
  let p = 0;
  while (p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50 && found.length < 5000) {
    const nameLength = dir.getUint16(p + 28, true);
    found.push({ name: decoder.decode(new Uint8Array(buffer, p + 46, nameLength)), method: dir.getUint16(p + 10, true), packed: dir.getUint32(p + 20, true), size: dir.getUint32(p + 24, true), local: dir.getUint32(p + 42, true) });
    p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  return found;
}

export async function zipText(blob, entry, max = MAX_TEXT) {
  if (entry.size > max) throw new Error('too_big');
  const head = new DataView(await blob.slice(entry.local, entry.local + 30).arrayBuffer());
  const start = entry.local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const data = blob.slice(start, start + entry.packed);
  if (entry.method === 0) return data.text();
  if (entry.method !== 8 || typeof DecompressionStream !== 'function') throw new Error('method');
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      reader.cancel();
      throw new Error('too_big');
    }
    parts.push(value);
  }
  return new Blob(parts).text();
}
