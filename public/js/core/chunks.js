/*
 * Purpose: chunk arithmetic for Google Drive resumable uploads: sizes, plans, Content-Range and Range parsing.
 * Added: v1.0.0 (adaptiveChunk in v1.3.0)
 * Notes: Pure functions, tested in tests/chunks.test.mjs. Drive wants chunks in multiples of 256 KiB, except the
 *   last one (docs: Drive API, resumable uploads). The v1.3 upload engine uses this file (the v1.0.0 spike page that first used it is gone).
 */
export const KIB = 1024;
export const MIB = 1024 * KIB;
export const GRANULARITY = 256 * KIB;
export const DEFAULT_CHUNK = 8 * MIB;

/** Round a requested size down to a multiple of 256 KiB, never below 256 KiB. */
export function normalizeChunkSize(requested) {
  return Math.max(GRANULARITY, Math.floor(requested / GRANULARITY) * GRANULARITY);
}

/**
 * Split [startOffset, totalSize) into chunks. An empty file gives one empty chunk.
 * @returns {{index: number, start: number, end: number, isLast: boolean}[]} end is exclusive
 */
export function planChunks(totalSize, chunkSize = DEFAULT_CHUNK, startOffset = 0) {
  if (!Number.isInteger(totalSize) || totalSize < 0) throw new RangeError('totalSize must be a non-negative integer');
  if (!Number.isInteger(startOffset) || startOffset < 0 || startOffset > totalSize) throw new RangeError('startOffset is outside the file');
  const size = normalizeChunkSize(chunkSize);
  if (totalSize === 0) return [{ index: 0, start: 0, end: 0, isLast: true }];
  const chunks = [];
  for (let start = startOffset, index = 0; start < totalSize; start += size, index++) {
    const end = Math.min(start + size, totalSize);
    chunks.push({ index, start, end, isLast: end === totalSize });
  }
  return chunks;
}

/** Content-Range value for a chunk. `end` is exclusive. An empty file uses the "unknown range" form. */
export function contentRange(start, end, total) {
  if (total === 0) return 'bytes */0';
  return `bytes ${start}-${end - 1}/${total}`;
}

/** Content-Range value that asks Drive how much it already has. */
export function statusRange(total) {
  return `bytes */${total}`;
}

/**
 * Next offset to send from a `Range` response header such as "bytes=0-8388607".
 * No header means nothing was stored yet (0). Returns null when the header cannot be understood.
 */
export function nextOffsetFromRange(rangeHeader) {
  if (rangeHeader === null || rangeHeader === undefined || rangeHeader === '') return 0;
  const match = /^bytes=0-(\d+)$/.exec(String(rangeHeader).trim());
  return match ? Number(match[1]) + 1 : null;
}

export const MIN_CHUNK = 1 * MIB;
export const MAX_CHUNK = 16 * MIB;

/**
 * v1.3.0: pick the next chunk size from the recent speed (bytes per second): about 8 seconds of data per chunk, so a slow line loses
 * little when a chunk fails and a fast one makes few requests. Never below 1 MiB or above 16 MiB; no speed known yet gives `fallback`.
 */
export function adaptiveChunk(speed, fallback = DEFAULT_CHUNK) {
  if (!(speed > 0)) return normalizeChunkSize(fallback);
  return normalizeChunkSize(Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, speed * 8)));
}
