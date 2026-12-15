/*
 * Purpose: spike S-4. Looks at the first bytes of a picked image and reports whether EXIF, GPS and XMP metadata are still there,
 *   so the owner can compare the gallery photo picker with the Files app.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. Pure function over a Uint8Array (give it the first 256 KB). JPEG is parsed properly;
 *   PNG, WebP and HEIF are only probed for markers, and say `approximate: true`. Never returns the coordinates themselves.
 */
const EXIF_ID = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

const startsWith = (bytes, at, list) => list.every((value, i) => bytes[at + i] === value);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));

function indexOfBytes(bytes, needle, from = 0) {
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function readString(view, bytes, base, entry, little) {
  const count = view.getUint32(entry + 4, little);
  const at = count <= 4 ? entry + 8 : base + view.getUint32(entry + 8, little);
  return ascii(bytes, at, at + count).replace(/\0.*$/s, '').trim();
}

function readIfd(view, bytes, base, offset, little, wanted) {
  const found = {};
  const count = view.getUint16(base + offset, little);
  found.entries = count;
  for (let i = 0; i < count; i++) {
    const entry = base + offset + 2 + i * 12;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    if (!wanted.includes(tag)) continue;
    found[tag] = type === 2 ? readString(view, bytes, base, entry, little) : view.getUint32(entry + 8, little);
  }
  return found;
}

function parseTiff(bytes, base) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = view.getUint16(base) === 0x4949;
  if (view.getUint16(base + 2, little) !== 42) return { hasExif: true, parseError: true };
  const ifd0 = readIfd(view, bytes, base, view.getUint32(base + 4, little), little, [0x010f, 0x0110, 0x8769, 0x8825]);
  const result = { hasExif: true, hasGps: ifd0[0x8825] !== undefined, hasGpsCoords: false, make: ifd0[0x010f] || null, model: ifd0[0x0110] || null, dateTimeOriginal: null };
  if (ifd0[0x8769] !== undefined) {
    result.dateTimeOriginal = readIfd(view, bytes, base, ifd0[0x8769], little, [0x9003])[0x9003] || null;
  }
  if (result.hasGps) {
    const gps = readIfd(view, bytes, base, ifd0[0x8825], little, [0x0002, 0x0004]);
    result.hasGpsCoords = gps[0x0002] !== undefined || gps[0x0004] !== undefined;
  }
  return result;
}

function parseJpeg(bytes) {
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (marker === 0xe1 && startsWith(bytes, at + 4, EXIF_ID)) {
      try {
        return parseTiff(bytes, at + 10);
      } catch {
        return { hasExif: true, parseError: true };
      }
    }
    at += 2 + length;
  }
  return { hasExif: false, hasGps: false, hasGpsCoords: false, make: null, model: null, dateTimeOriginal: null };
}

/** @param {Uint8Array} bytes first bytes of the file */
export function scanImage(bytes) {
  const hasXmp = indexOfBytes(bytes, [0x3c, 0x78, 0x3a, 0x78, 0x6d, 0x70]) !== -1; // "<x:xmp"
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { format: 'jpeg', ...parseJpeg(bytes), hasXmp, approximate: false };
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) {
    return { format: 'png', hasExif: indexOfBytes(bytes, [0x65, 0x58, 0x49, 0x66]) !== -1, hasGps: null, hasGpsCoords: null, hasXmp, approximate: true };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    return { format: 'webp', hasExif: indexOfBytes(bytes, [0x45, 0x58, 0x49, 0x46]) !== -1, hasGps: null, hasGpsCoords: null, hasXmp, approximate: true };
  }
  if (ascii(bytes, 4, 8) === 'ftyp') {
    return { format: 'heif', hasExif: indexOfBytes(bytes, EXIF_ID) !== -1, hasGps: null, hasGpsCoords: null, hasXmp, approximate: true };
  }
  return { format: 'unknown', hasExif: false, hasGps: null, hasGpsCoords: null, hasXmp, approximate: true };
}
