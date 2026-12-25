/*
 * Purpose: the Google OAuth parts of connecting Drive: the consent address, trading the one-time code for tokens, trading the refresh
 *   token for a short access token, and revoking.
 * Added: v1.2.0
 * Notes: one scope only, `drive.file` (files this app creates or the admin picks), plus `openid email` so the panel can show which Google
 *   account is connected. `access_type=offline` and `prompt=consent` make Google return a refresh token every time. The redirect address is
 *   the Worker's own `/admin/drive/callback`, built from the request address, and must match the OAuth client in Google Cloud exactly. All
 *   calls use ctx.fetchFn so tests can replace Google. Errors carry only a fixed short code, never Google's text.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

export class OAuthError extends Error {
  /** @param {string} code 'invalid_grant' (the token is dead: reconnect), 'unavailable' or 'bad_answer' */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Names of the Drive variables that are missing or too weak (names only, never values). */
export function missingDriveConfig(env) {
  const out = ['GOOGLE_CLIENT_SECRET', 'TOKEN_KEY'].filter((name) => typeof env[name] !== 'string' || env[name].trim() === '');
  if (typeof env.TOKEN_KEY === 'string' && env.TOKEN_KEY.length > 0 && env.TOKEN_KEY.length < 32) out.push('TOKEN_KEY too short');
  return out;
}

export const redirectUri = (url) => `${url.origin}/admin/drive/callback`;

export function consentUrl(env, redirect, state) {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirect,
    response_type: 'code',
    scope: `openid email ${DRIVE_SCOPE}`,
    access_type: 'offline',
    prompt: 'consent select_account', // v1.3.2: a second account can be picked
    state,
  });
  return `${AUTH_URL}?${params}`;
}

async function tokenCall(ctx, form) {
  let res;
  try {
    res = await ctx.fetchFn(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(10000) });
  } catch {
    throw new OAuthError('unavailable');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new OAuthError(data && data.error === 'invalid_grant' ? 'invalid_grant' : 'unavailable');
  if (!data || typeof data.access_token !== 'string') throw new OAuthError('bad_answer');
  return data;
}

export const exchangeCode = (ctx, code, redirect) => tokenCall(ctx, { code, client_id: ctx.env.GOOGLE_CLIENT_ID, client_secret: ctx.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' });

export const refreshAccess = (ctx, refreshToken) => tokenCall(ctx, { refresh_token: refreshToken, client_id: ctx.env.GOOGLE_CLIENT_ID, client_secret: ctx.env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' });

/** Tell Google to forget a token. A failure is ignored: the admin asked to disconnect and the record is removed either way. */
export async function revokeToken(ctx, token) {
  try {
    await ctx.fetchFn(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000) });
  } catch {
    // The token also dies by itself when the admin removes the app's access in their Google account.
  }
}
