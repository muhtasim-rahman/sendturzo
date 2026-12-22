/*
 * Purpose: send one chunk of a file straight to a Google Drive resumable upload address, and ask Drive how much it already has.
 * Added: v1.3.0
 * Notes: the address (made by the Worker, `file/start`) is itself the permission, so no Authorization header is sent; Drive allows the call
 *   because the Worker forwarded this page's Origin when it made the session (spike S-1). XMLHttpRequest is used instead of fetch because only
 *   it reports upload progress. Every answer is one of: `more` (Drive holds up to `next`), `done` (the file is complete; `file` is Drive's
 *   description of it), `retry` (a network problem or a busy Drive: try again), `dead` (the address no longer works: make a new one). An abort
 *   rejects with an AbortError so a pause is not mistaken for a failure. Drive answers 308 with a `Range` header; the browser may read it (spike S-3).
 */
import { contentRange, nextOffsetFromRange, statusRange } from '../core/chunks.js';

const CHUNK_TIMEOUT_MS = 5 * 60 * 1000;

/** Turn Drive's answer to a chunk or a status question into one of the four outcomes above. Pure, tested alone. */
export function readAnswer(status, rangeHeader, body) {
  if (status === 200 || status === 201) {
    try {
      const file = JSON.parse(body);
      return file && typeof file.id === 'string' ? { status: 'done', file } : { status: 'dead' };
    } catch {
      return { status: 'dead' };
    }
  }
  if (status === 308) {
    const next = nextOffsetFromRange(rangeHeader);
    return next === null ? { status: 'retry' } : { status: 'more', next };
  }
  if (status === 404 || status === 410 || status === 400 || status === 401 || status === 403) return { status: 'dead' };
  return { status: 'retry' }; // 0 (network), 408, 429, 5xx
}

function request({ session, headers, body, onProgress, signal, xhrFactory }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new DOMException('aborted', 'AbortError'));
    const xhr = xhrFactory();
    xhr.open('PUT', session);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.timeout = CHUNK_TIMEOUT_MS;
    if (onProgress && xhr.upload) xhr.upload.onprogress = (event) => onProgress(event.loaded);
    const onAbort = () => xhr.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const finish = (fn) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };
    xhr.onload = () => finish(() => resolve(readAnswer(xhr.status, xhr.getResponseHeader('Range'), xhr.responseText)));
    xhr.onerror = () => finish(() => resolve({ status: 'retry' }));
    xhr.ontimeout = () => finish(() => resolve({ status: 'retry' }));
    xhr.onabort = () => finish(() => reject(new DOMException('aborted', 'AbortError')));
    xhr.send(body);
  });
}

/** Send bytes [start, end) of a file. `blob` is that slice. */
export function putChunk({ session, blob, start, end, total, onProgress, signal, xhrFactory = () => new XMLHttpRequest() }) {
  return request({ session, headers: { 'Content-Range': contentRange(start, end, total) }, body: blob, onProgress, signal, xhrFactory });
}

/** Ask Drive how many bytes of the file it already has. */
export function askOffset({ session, total, signal, xhrFactory = () => new XMLHttpRequest() }) {
  return request({ session, headers: { 'Content-Range': statusRange(total) }, body: null, signal, xhrFactory });
}
