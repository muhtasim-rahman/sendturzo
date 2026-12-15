/*
 * Purpose: talks to the Worker spike routes and gets a short-lived Google access token (drive.file) in the browser.
 * Added: v1.0.0
 * Notes: TEMPORARY, removed in v1.1. The spike key is sent as a Bearer header; the Google token only travels in request
 *   bodies to our own Worker over HTTPS and is kept in memory. Google Identity Services is loaded from accounts.google.com
 *   (allowed by the /spike/ CSP only). The popup needs a user gesture, so call requestGoogleToken from a click.
 */
/** The deployed app.json: { name, version, api }. */
export async function loadAppConfig(fetchFn = fetch) {
  const res = await fetchFn('/app.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`app.json ${res.status}`);
  return res.json();
}

/** Small client for the Worker spike routes. Returns { status, data } and throws only on network failure. */
export function createApiClient({ baseUrl, getKey, fetchFn = fetch }) {
  const headers = () => ({ Authorization: `Bearer ${getKey()}` });
  return {
    async get(route) {
      const res = await fetchFn(`${baseUrl}/spike/${route}`, { headers: headers() });
      return { status: res.status, data: await res.json().catch(() => null) };
    },
    async post(route, payload = {}) {
      const res = await fetchFn(`${baseUrl}/spike/${route}`, {
        method: 'POST',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    },
  };
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('could not load Google Identity Services'));
    document.head.append(script);
  });
}

/** Opens the Google consent popup and resolves with an access token string. */
export async function requestGoogleToken(clientId) {
  await loadScript(GIS_SRC);
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (response) => (response.access_token ? resolve(response.access_token) : reject(new Error(response.error || 'no token'))),
      error_callback: (error) => reject(new Error(error.type || 'popup closed')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}
