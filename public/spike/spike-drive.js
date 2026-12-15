/*
 * Purpose: spikes S-1, S-2 and S-3 in the browser. Uploads a picked file straight to a Drive resumable session in chunks,
 *   checks CORS and the 308 handling, whether modifiedTime survives, whether the offset can be learned after a reload,
 *   and whether the downloaded result matches (size, checksums).
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1; the upload engine of v1.3 reuses the ideas and public/js/core/chunks.js. Everything
 *   that touches the network or the clock is injected, so tests/spike-drive.test.mjs runs it against a fake Drive.
 */
import { planChunks, contentRange, statusRange, nextOffsetFromRange } from '../js/core/chunks.js';

export const MAX_HASH_BYTES = 200 * 1024 * 1024;

export async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function putChunk({ fetchFn, sessionUrl, file, start, end }) {
  const res = await fetchFn(sessionUrl, { method: 'PUT', headers: { 'Content-Range': contentRange(start, end, file.size) }, body: file.slice(start, end) });
  const out = { status: res.status, range: res.headers.get('range'), body: null };
  if (res.status === 200 || res.status === 201) out.body = await res.json().catch(() => null);
  return out;
}

const failure = (chunk, name, message) => ({ chunk, name, message: String(message).slice(0, 120) });

/**
 * Sends chunks from `startOffset`. `stopAfter` (> 0) stops after that many chunks to simulate an interruption.
 * @returns {{complete: boolean, stoppedEarly?: boolean, failed?: object, offset: number, chunks: object[], finalBody: object|null}}
 */
export async function uploadFromOffset({ fetchFn, sessionUrl, file, chunkSize, startOffset = 0, stopAfter = 0, onChunk = () => {}, now = () => performance.now() }) {
  const chunks = [];
  let offset = startOffset;
  for (const chunk of planChunks(file.size, chunkSize, startOffset)) {
    if (stopAfter > 0 && chunks.length >= stopAfter) return { complete: false, stoppedEarly: true, offset, chunks, finalBody: null };
    const t0 = now();
    let reply;
    try {
      reply = await putChunk({ fetchFn, sessionUrl, file, start: chunk.start, end: chunk.end });
    } catch (error) {
      return { complete: false, failed: failure(chunk.index, error.name, error.message), offset, chunks, finalBody: null };
    }
    const readable = reply.status === 308 ? reply.range !== null : null; // a 308 after stored data always has a Range header
    const entry = { index: chunk.index, status: reply.status, ms: Math.round(now() - t0), bytes: chunk.end - chunk.start, rangeReadable: readable, ackOffset: readable ? nextOffsetFromRange(reply.range) : null };
    chunks.push(entry);
    onChunk(entry);
    if (chunk.isLast) {
      if (reply.status === 200 || reply.status === 201) return { complete: true, offset: file.size, chunks, finalBody: reply.body };
      return { complete: false, failed: failure(chunk.index, 'UnexpectedStatus', `last chunk answered ${reply.status}`), offset, chunks, finalBody: null };
    }
    if (reply.status !== 308) return { complete: false, failed: failure(chunk.index, 'UnexpectedStatus', `chunk answered ${reply.status}`), offset, chunks, finalBody: null };
    if (entry.ackOffset !== null && entry.ackOffset !== chunk.end) return { complete: false, failed: failure(chunk.index, 'AckMismatch', `Drive stored up to ${entry.ackOffset}, expected ${chunk.end}`), offset: entry.ackOffset, chunks, finalBody: null };
    offset = chunk.end;
  }
  return { complete: false, offset, chunks, finalBody: null };
}

export function summarizeChunks(chunks) {
  const statuses = {};
  let totalMs = 0;
  let bytes = 0;
  for (const c of chunks) {
    statuses[c.status] = (statuses[c.status] || 0) + 1;
    totalMs += c.ms;
    bytes += c.bytes;
  }
  const flags = chunks.map((c) => c.rangeReadable).filter((v) => v !== null);
  return {
    chunks: chunks.length,
    statuses,
    avgChunkMs: chunks.length ? Math.round(totalMs / chunks.length) : 0,
    mbPerSecond: totalMs ? Number(((bytes / 1048576) / (totalMs / 1000)).toFixed(2)) : 0,
    rangeReadableInBrowser: flags.length ? (flags.every(Boolean) ? 'yes' : 'no') : 'not-seen',
  };
}

/** S-2: did the file's last-modified time reach Drive as modifiedTime? */
export function evaluateS2(lastModified, file, now = Date.now()) {
  const got = file && file.modifiedTime ? Date.parse(file.modifiedTime) : NaN;
  const diffMs = Number.isNaN(got) ? null : got - lastModified;
  const created = file && file.createdTime ? Date.parse(file.createdTime) : NaN;
  return {
    expected: new Date(lastModified).toISOString(),
    got: (file && file.modifiedTime) || null,
    diffMs,
    modifiedPreserved: diffMs !== null && Math.abs(diffMs) <= 1000,
    createdIsUploadTime: !Number.isNaN(created) && Math.abs(now - created) < 600000,
    pickerLastModifiedLooksFresh: Math.abs(now - lastModified) < 120000, // some pickers report "now": then the test proves nothing
  };
}

/** Integrity: size and whatever checksums Drive returned. */
export function evaluateIntegrity(size, localSha256, file) {
  const remote = file ? String(file.sha256Checksum || '').toLowerCase() : '';
  return {
    sizeMatches: Boolean(file) && Number(file.size) === size,
    md5Present: Boolean(file && file.md5Checksum),
    sha256Present: remote !== '',
    sha256Matches: remote !== '' && localSha256 ? remote === localSha256 : null,
  };
}

/** S-3: can the browser learn the offset after a reload, or is the Worker proxy needed? */
export async function queryOffset({ fetchFn, api, sessionUrl, size }) {
  const direct = await fetchFn(sessionUrl, { method: 'PUT', headers: { 'Content-Range': statusRange(size) } })
    .then((res) => ({ ok: true, status: res.status, range: res.headers.get('range') }))
    .catch((error) => ({ ok: false, error: error.name }));
  const proxy = await api.post('status', { sessionUrl, size });
  const proxyOk = proxy.data && proxy.data.ok;
  const proxyOffset = proxyOk ? (proxy.data.complete ? size : nextOffsetFromRange(proxy.data.range)) : null;
  const directOffset = direct.ok && direct.status === 308 && direct.range !== null ? nextOffsetFromRange(direct.range) : null;
  let directRangeReadable = null;
  if (direct.ok && direct.status === 308) directRangeReadable = direct.range !== null ? true : (proxyOffset > 0 ? false : null);
  const decision = directOffset !== null ? 'browser-reads-range' : proxyOffset !== null ? 'use-worker-status-proxy' : 'unknown';
  return { direct: { ok: direct.ok, status: direct.status ?? null, error: direct.error ?? null }, directRangeReadable, directOffset, proxyStatus: proxy.status, proxyOffset, decision };
}

/* ---------- orchestration ---------- */

async function finishUpload({ api, token, file, result, report, log, resumedFrom = null }) {
  const final = result.finalBody;
  let remote = final;
  let checksumFieldsAccepted = null;
  if (token && final && final.id) {
    const meta = await api.post('meta', { token, fileId: final.id });
    if (meta.data && meta.data.ok) {
      remote = { ...final, ...meta.data.file };
      checksumFieldsAccepted = meta.data.checksumFieldsAccepted;
    }
  }
  const hashed = file.size <= MAX_HASH_BYTES;
  const localSha = hashed ? await sha256Hex(file) : null;
  const s2 = evaluateS2(file.lastModified, remote);
  const integrity = evaluateIntegrity(file.size, localSha, remote);
  const transfer = summarizeChunks(result.chunks);
  const ok = integrity.sizeMatches && integrity.sha256Matches !== false;
  report.set(resumedFrom === null ? 'S-1' : 'S-3b', ok ? 'PASS' : 'FAIL', { ...transfer, resumedFrom, size: file.size, ...integrity, hashedLocally: hashed, checksumFieldsAccepted });
  report.set('S-2', s2.modifiedPreserved && !s2.pickerLastModifiedLooksFresh ? 'PASS' : (s2.pickerLastModifiedLooksFresh ? 'INFO' : 'FAIL'), s2);
  log(`Upload ${ok ? 'complete and verified' : 'finished but did not verify'} (${transfer.chunks} chunk(s)).`);
}

export async function runUpload({ api, fetchFn, kv, token, file, chunkSize, stopAfter, report, log, now = () => performance.now() }) {
  if (!file || file.size === 0) return log('Pick a non-empty file first.');
  const folder = await api.post('folder', { token });
  if (!folder.data || !folder.data.ok) {
    report.set('S-1', 'FAIL', { step: 'create-folder', httpStatus: folder.status, reason: folder.data && folder.data.reason });
    return log('Could not create the spike folder in Drive. Is the Google sign-in done and the Drive API enabled?');
  }
  const folders = (await kv.get('folders')) || [];
  await kv.put('folders', [...folders, folder.data.folderId]);
  const session = await api.post('session', { token, folderId: folder.data.folderId, name: file.name, size: file.size, mime: file.type, modified: file.lastModified });
  if (!session.data || !session.data.ok) {
    report.set('S-1', 'FAIL', { step: 'create-session', httpStatus: session.status, reason: session.data && session.data.reason });
    return log('Drive refused to create the upload session.');
  }
  const record = { sessionUrl: session.data.sessionUrl, name: file.name, size: file.size, lastModified: file.lastModified, mime: file.type, chunkSize, startedAt: Date.now() };
  await kv.put('resume', record);
  log(`Session created (Drive CORS header for our origin: ${session.data.driveAllowOrigin || 'none'}). Uploading...`);
  const result = await uploadFromOffset({ fetchFn, sessionUrl: record.sessionUrl, file, chunkSize, stopAfter, now, onChunk: (c) => log(`chunk ${c.index}: ${c.status} in ${c.ms} ms`) });
  if (result.failed) {
    const status = await api.post('status', { sessionUrl: record.sessionUrl, size: file.size });
    report.set('S-1', 'FAIL', { step: 'chunk', ...result.failed, driveHasUpTo: status.data && status.data.range, driveAllowOrigin: session.data.driveAllowOrigin, hint: result.failed.name === 'TypeError' ? 'browser blocked the response: probably CORS' : '' });
    return log(`Upload failed at chunk ${result.failed.chunk}: ${result.failed.name}.`);
  }
  if (result.stoppedEarly) {
    await kv.put('resume', { ...record, offset: result.offset });
    report.set('S-1', 'INFO', { ...summarizeChunks(result.chunks), note: 'stopped early on purpose, see S-3', driveAllowOrigin: session.data.driveAllowOrigin });
    return log(`Stopped after ${result.chunks.length} chunk(s) at byte ${result.offset}. Now reload the page, enter the key again and press Resume.`);
  }
  await kv.del('resume');
  report.set('S-1a', 'INFO', { forwardedOrigin: session.data.forwardedOrigin, driveAllowOrigin: session.data.driveAllowOrigin });
  return finishUpload({ api, token, file, result, report, log });
}

export async function runResume({ api, fetchFn, kv, token, file, report, log, now = () => performance.now() }) {
  const record = await kv.get('resume');
  if (!record) return log('No saved upload. Run an upload with "stop after" first.');
  if (!file || file.name !== record.name || file.size !== record.size) return log('Pick the same file again (same name and size) before resuming.');
  const found = await queryOffset({ fetchFn, api, sessionUrl: record.sessionUrl, size: record.size });
  log(`Offset query: browser reads Range = ${found.directRangeReadable}, Worker says ${found.proxyOffset}. Decision: ${found.decision}.`);
  if (found.proxyOffset === null) {
    report.set('S-3', 'FAIL', { ...found, note: 'session unknown or expired' });
    return log('Could not learn the offset from the Worker. The session may have expired.');
  }
  const result = await uploadFromOffset({ fetchFn, sessionUrl: record.sessionUrl, file, chunkSize: record.chunkSize, startOffset: found.proxyOffset, now, onChunk: (c) => log(`chunk ${c.index}: ${c.status} in ${c.ms} ms`) });
  if (result.failed || !result.complete) {
    report.set('S-3', 'FAIL', { ...found, resumedFrom: found.proxyOffset, failed: result.failed || 'not complete' });
    return log('Resume did not complete.');
  }
  await kv.del('resume');
  report.set('S-3', 'PASS', { ...found, resumedFrom: found.proxyOffset, reloadSurvived: true });
  return finishUpload({ api, token, file, result, report, log, resumedFrom: found.proxyOffset });
}

export async function cleanupFolders({ api, kv, token, log }) {
  const folders = (await kv.get('folders')) || [];
  for (const folderId of folders) await api.post('cleanup', { token, folderId });
  await kv.del('folders');
  await kv.del('resume');
  log(`Deleted ${folders.length} spike folder(s) from Drive.`);
}
