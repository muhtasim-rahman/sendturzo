/*
 * Purpose: temporary spike endpoints for S-1 to S-5 (Drive resumable upload from the browser, resume status, metadata,
 *   cleanup, RTDB read). They answer only when the SPIKE_KEY secret exists and the caller sends it as a Bearer token;
 *   otherwise the router returns a plain 404, so the routes are invisible.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. The caller's Google access token (drive.file scope, about one hour) arrives in the
 *   request body, is used for one Drive call and is never stored or logged. Session URLs are only forwarded to the page.
 *   The status route refuses any URL that is not a Drive upload session (no open proxy).
 */
import { json, badRequest } from './respond.js';
import { sameSecret } from './secret-compare.js';
import { allowedOrigins } from './cors.js';
import { runDbSpike } from './spike-rtdb.js';

const DRIVE = 'https://www.googleapis.com';
const MAX_BODY = 8192;
const SAFE_FIELDS = 'id,name,size,mimeType,md5Checksum,modifiedTime,createdTime,appProperties';
const CHECKSUM_FIELDS = `${SAFE_FIELDS},sha1Checksum,sha256Checksum`;

const TOKEN = /^[\w.~+/=-]{20,4096}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,100}$/;
const MIME = /^[\w.+-]{1,60}\/[\w.+-]{1,60}$/;

export function isSessionUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'www.googleapis.com' && url.pathname === '/upload/drive/v3/files' && url.searchParams.has('upload_id');
  } catch {
    return false;
  }
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text || '{}');
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const bearer = (request) => {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
};

const upstreamFailure = (cors, status, reason) => json({ ok: false, error: 'drive_error', driveStatus: status, reason: String(reason || '').slice(0, 80) }, 502, cors);

async function reasonOf(res) {
  try {
    const data = await res.json();
    return data && data.error && (data.error.errors?.[0]?.reason || data.error.status || data.error.message);
  } catch {
    return '';
  }
}

const driveFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });

/* ---------- routes ---------- */

async function createFolder(body, cors) {
  if (!TOKEN.test(body.token || '')) return badRequest(cors);
  const res = await driveFetch(`${DRIVE}/drive/v3/files?fields=id,name`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${body.token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: `sendturzo-spike-${Date.now()}`, mimeType: 'application/vnd.google-apps.folder' }),
  });
  if (!res.ok) return upstreamFailure(cors, res.status, await reasonOf(res));
  return json({ ok: true, folderId: (await res.json()).id }, 200, cors);
}

async function createSession(body, request, env, cors) {
  const { token, folderId, name, size, mime, modified } = body;
  const valid = TOKEN.test(token || '') && DRIVE_ID.test(folderId || '') && typeof name === 'string' && name.length >= 1 && name.length <= 200
    && Number.isInteger(size) && size >= 0 && size <= 2 ** 40 && Number.isInteger(modified) && modified >= 0 && modified <= 4e12;
  if (!valid) return badRequest(cors);
  const contentType = MIME.test(mime || '') ? mime : 'application/octet-stream';
  const origin = request.headers.get('Origin') || allowedOrigins(env)[0];
  const res = await driveFetch(`${DRIVE}/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(SAFE_FIELDS)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': contentType,
      'X-Upload-Content-Length': String(size),
      Origin: origin, // S-1: the sender's origin is forwarded so the session answers CORS for it
    },
    body: JSON.stringify({ name, parents: [folderId], modifiedTime: new Date(modified).toISOString(), appProperties: { spike: '1' } }),
  });
  if (!res.ok) return upstreamFailure(cors, res.status, await reasonOf(res));
  const sessionUrl = res.headers.get('Location');
  if (!isSessionUrl(sessionUrl)) return upstreamFailure(cors, res.status, 'no_session_url');
  return json({ ok: true, sessionUrl, driveStatus: res.status, forwardedOrigin: origin, driveAllowOrigin: res.headers.get('Access-Control-Allow-Origin') }, 200, cors);
}

async function sessionStatus(body, cors) {
  if (!isSessionUrl(body.sessionUrl) || !Number.isInteger(body.size) || body.size < 0) return badRequest(cors);
  const res = await driveFetch(body.sessionUrl, { method: 'PUT', headers: { 'Content-Range': `bytes */${body.size}` } });
  const payload = { ok: true, status: res.status, range: res.headers.get('Range'), complete: res.status === 200 || res.status === 201 };
  return json(payload, 200, cors);
}

async function fileMeta(body, cors) {
  if (!TOKEN.test(body.token || '') || !DRIVE_ID.test(body.fileId || '')) return badRequest(cors);
  const headers = { Authorization: `Bearer ${body.token}` };
  let res = await driveFetch(`${DRIVE}/drive/v3/files/${body.fileId}?fields=${encodeURIComponent(CHECKSUM_FIELDS)}`, { headers });
  let checksums = true;
  if (res.status === 400) {
    checksums = false; // this API version may not know the sha fields: retry with the safe list
    res = await driveFetch(`${DRIVE}/drive/v3/files/${body.fileId}?fields=${encodeURIComponent(SAFE_FIELDS)}`, { headers });
  }
  if (!res.ok) return upstreamFailure(cors, res.status, await reasonOf(res));
  return json({ ok: true, checksumFieldsAccepted: checksums, file: await res.json() }, 200, cors);
}

async function deleteFolder(body, cors) {
  if (!TOKEN.test(body.token || '') || !DRIVE_ID.test(body.folderId || '')) return badRequest(cors);
  const res = await driveFetch(`${DRIVE}/drive/v3/files/${body.folderId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${body.token}` } });
  if (!res.ok && res.status !== 404) return upstreamFailure(cors, res.status, await reasonOf(res));
  return json({ ok: true, deleted: true }, 200, cors);
}

/**
 * @returns {Promise<Response|null>} null means "dark": the router answers a plain 404.
 */
export async function handleSpike(request, env, url, cors) {
  if (!env.SPIKE_KEY || !(await sameSecret(bearer(request), env.SPIKE_KEY))) return null;
  const route = url.pathname.slice('/spike/'.length);

  if (route === 'config' && request.method === 'GET') {
    return json({ ok: true, clientId: env.GOOGLE_CLIENT_ID || null, dbConfigured: Boolean(env.DB_URL), serviceAccountConfigured: Boolean(env.FIREBASE_SERVICE_ACCOUNT) }, 200, cors);
  }
  if (request.method !== 'POST') return null;
  const body = await readBody(request);
  if (!body) return badRequest(cors);

  try {
    switch (route) {
      case 'folder': return await createFolder(body, cors);
      case 'session': return await createSession(body, request, env, cors);
      case 'status': return await sessionStatus(body, cors);
      case 'meta': return await fileMeta(body, cors);
      case 'cleanup': return await deleteFolder(body, cors);
      case 'db': return json(await runDbSpike(env), 200, cors);
      default: return null;
    }
  } catch (error) {
    // Spike routes explain themselves (the caller holds the key); the message is one of our own fixed strings or a network error name.
    return json({ ok: false, error: 'spike_failed', reason: String(error && error.message ? error.message : error.name).slice(0, 80) }, 502, cors);
  }
}
