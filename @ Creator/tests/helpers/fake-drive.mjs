/*
 * Purpose: a fake Google for the Drive tests: the OAuth token and revoke endpoints and the handful of Drive calls the Worker makes.
 * Added: v1.2.0 (folder listing, resumable upload sessions and uploaded files in v1.3.0)
 * Notes: install with `fakeDrive(world)`. Codes: `good-code` gives a refresh token, anything else is invalid_grant. A refresh token that was
 *   revoked (revoke endpoint, or `drive.killRefresh()`) gives invalid_grant. Folders the app "may use" are the ones in `drive.folders`
 *   (the Picker grant); folders it creates are added to the same map. Every Drive call must carry an access token it issued (v1.3.3: several accounts may hold one each), and
 *   `about` names the account it was asked about.
 */
import { b64u } from '../../worker/src/crypto-util.js';

const FOLDER = 'application/vnd.google-apps.folder';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
export const MAIN_FOLDER = 'mainFolderId0123456789';

export function fakeDrive(world, { email = 'drive.owner@example.com', sub = '200000000000000000001' } = {}) {
  const drive = {
    email,
    sub,
    folders: new Map([[MAIN_FOLDER, { id: MAIN_FOLDER, name: 'SendTurzo', mimeType: FOLDER, trashed: false, parents: ['root'], canAddChildren: true }]]),
    refresh: 'refresh-token-1',
    revoked: false,
    accessCount: 0,
    token: null,
    refreshCalls: 0,
    created: [],
    sessions: new Map(), // upload address -> what the Worker asked for
    files: new Map(), // uploaded files by id
    downPath: null,
    /** Pretend the browser finished the upload of a session: makes the file Drive would hold. `size` defaults to the declared one. */
    complete(address, { size, tag } = {}) {
      const s = drive.sessions.get(address);
      const id = `file${String(drive.files.size + 1).padStart(14, '0')}`;
      drive.files.set(id, { id, size: String(size ?? s.size), parents: s.parents, trashed: false, appProperties: { sk: tag ?? s.tag }, md5Checksum: 'd41d8cd98f00b204e9800998ecf8427e' });
      return id;
    },
    down: false,
    seen: [],
    killRefresh() {
      drive.revoked = true;
    },
  };
  const issue = () => {
    drive.accessCount++;
    drive.token = `drive-access-${drive.accessCount}`;
    drive.tokens ||= new Map();
    drive.tokens.set(drive.token, drive.email);
    return drive.token;
  };
  const idToken = () => `${b64u('{"alg":"none"}')}.${b64u(JSON.stringify({ sub: drive.sub, email: drive.email }))}.x`;

  world.hooks.push(async (target, init) => {
    if (target === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init.body));
      const grant = form.get('grant_type');
      if (grant === 'authorization_code') {
        drive.seen.push({ redirect: form.get('redirect_uri'), secret: form.get('client_secret'), id: form.get('client_id') });
        if (form.get('code') !== 'good-code') return json({ error: 'invalid_grant' }, 400);
        drive.revoked = false;
        return json({ access_token: issue(), refresh_token: drive.refresh, expires_in: 3600, id_token: idToken() });
      }
      if (grant === 'refresh_token') {
        drive.refreshCalls++;
        if (drive.down) return new Response('x', { status: 503 });
        if (drive.revoked || form.get('refresh_token') !== drive.refresh) return json({ error: 'invalid_grant' }, 400);
        return json({ access_token: issue(), expires_in: 3600 });
      }
      return null; // the service-account grant belongs to the database fake
    }
    if (target === 'https://oauth2.googleapis.com/revoke') {
      if (new URLSearchParams(String(init.body)).get('token') === drive.refresh) drive.revoked = true;
      return new Response('{}', { status: 200 });
    }
    if (target.startsWith('https://www.googleapis.com/upload/drive/v3/files?')) {
      const h = init.headers || {};
      if (!drive.tokens?.has(String(h.Authorization || '').slice(7))) return json({ error: 'unauthorized' }, 401);
      if ((init.method || 'GET') !== 'POST' || new URL(target).searchParams.get('uploadType') !== 'resumable') return json({ error: 'unexpected' }, 400);
      if (drive.downPath === 'upload') return new Response('x', { status: 503 });
      const body = JSON.parse(init.body);
      const address = `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=session${drive.sessions.size + 1}`;
      drive.sessions.set(address, { name: body.name, parents: body.parents, tag: body.appProperties && body.appProperties.sk, size: Number(h['X-Upload-Content-Length']), mime: h['X-Upload-Content-Type'], origin: h.Origin, modified: body.modifiedTime });
      return new Response('', { status: 200, headers: { Location: address } });
    }
    if (!target.startsWith('https://www.googleapis.com/drive/v3/')) return null;
    const auth = (init.headers || {}).Authorization;
    if (!drive.tokens?.has(String(auth || '').slice(7))) return json({ error: 'unauthorized' }, 401);
    const url = new URL(target);
    const path = url.pathname.replace('/drive/v3', '');
    if (path === '/about') {
      const who = String(drive.tokens.get(String(auth || '').slice(7)) || drive.email).split('@')[0];
      return json({ storageQuota: { limit: '16106127360', usage: '1073741824' }, user: { displayName: `${who[0].toUpperCase()}${who.slice(1)} Drive`, photoLink: `https://lh3.googleusercontent.com/a/${who}=s64` } });
    }
    if (path === '/files' && (init.method || 'GET') === 'POST') {
      const body = JSON.parse(init.body);
      const id = `created${String(drive.created.length + 1).padStart(12, '0')}`;
      drive.folders.set(id, { id, name: body.name, mimeType: body.mimeType, trashed: false, parents: body.parents, canAddChildren: true });
      drive.created.push(id);
      return json({ id, name: body.name });
    }
    if (path === '/files') {
      const q = url.searchParams.get('q') || '';
      if (!/name='/.test(q)) return json({ files: [...drive.folders.values()].filter((f) => f.mimeType === FOLDER && !f.trashed).map((f) => ({ id: f.id, name: f.name })) });
      const name = /name='([^']+)'/.exec(q)?.[1];
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const hits = [...drive.folders.values()].filter((f) => drive.created.includes(f.id) && f.name === name && f.parents.includes(parent) && !f.trashed);
      return json({ files: hits.slice(0, 1).map((f) => ({ id: f.id, name: f.name })) });
    }
    const match = /^\/files\/([A-Za-z0-9_-]+)$/.exec(path);
    if (match && drive.files.has(match[1])) return json(drive.files.get(match[1]));
    if (match) {
      const folder = drive.folders.get(match[1]);
      if (!folder) return json({ error: 'not found' }, 404);
      return json({ id: folder.id, name: folder.name, mimeType: folder.mimeType, trashed: folder.trashed, capabilities: { canAddChildren: folder.canAddChildren } });
    }
    return json({ error: 'unexpected' }, 400);
  });
  return drive;
}
