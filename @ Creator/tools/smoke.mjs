#!/usr/bin/env node
/*
 * Purpose: post-deploy smoke test. `hosting <site-url>` checks the deployed site (status codes, security headers,
 *   version, 404 behaviour, the /admin/ header override); `worker <site-url>` checks the Worker (/health, version, CORS
 *   allow-list, /hello, the admin door answers).
 * Added: v1.0.0 (hub and admin door checks replaced the spike checks in v1.1.0; Worker mode became a manual check in v1.1.2)
 * Notes: Node built-ins only (R1). Reads public/app.json for the expected version and the Worker URL. Hosting mode retries because the CDN
 *   needs a moment after a deploy; Worker mode retries only briefly, because a Worker pasted into the Cloudflare dashboard is live at once.
 *   CI runs hosting mode only; run Worker mode by hand after pasting a new Worker. Exit code 1 when any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function retry(fn, { tries = 12, delayMs = 10000, wait = sleep } = {}) {
  let last;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      last = error;
      if (attempt < tries) await wait(delayMs);
    }
  }
  throw last;
}

/** Compare response headers against expectations. `get` is `(name) => string | null`. Returns a list of problems. */
export function checkHeaders(get, expected) {
  const issues = [];
  for (const [name, want] of Object.entries(expected)) {
    const got = get(name);
    if (got === null || got === undefined) issues.push(`missing header ${name}`);
    else if (want instanceof RegExp ? !want.test(got) : got !== want) issues.push(`${name} is "${got}", expected ${want}`);
  }
  return issues;
}

export const BASE_HEADERS = {
  'content-security-policy': /^default-src 'self'; script-src 'self'; /,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': /noindex/,
  'cross-origin-opener-policy': 'same-origin',
};

/** v1.4.1: the home page also allows Turnstile's script and frame (asked only on suspicion). */
export const HOME_HEADERS = { ...BASE_HEADERS, 'content-security-policy': /^default-src 'self'; script-src 'self' https:\/\/challenges\.cloudflare\.com; / };

export const HUB_HEADERS = {
  'content-security-policy': /accounts\.google\.com\/gsi\/client/,
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
};

export function localConfig(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'public/app.json'), 'utf8'));
}

const must = (condition, message) => {
  if (!condition) throw new Error(message);
};
const headerIssues = (res, expected) => {
  const issues = checkHeaders((n) => res.headers.get(n), expected);
  must(issues.length === 0, issues.join('; '));
};

/** Checks of the deployed site. Each entry is [label, async () => void] and throws when it fails. */
export function hostingChecks(site, version, options = {}) {
  const get = options.fetchFn || fetch;
  const wait = options.retryOptions || {};
  return [
    ['/ answers 200 with security headers', async () => {
      const res = await get(`${site}/`);
      must(res.status === 200, `status ${res.status}`);
      headerIssues(res, HOME_HEADERS);
    }],
    ['/app.json carries the expected version', () => retry(async () => {
      const res = await get(`${site}/app.json`, { cache: 'no-store' });
      must(res.status === 200, `status ${res.status}`);
      const body = await res.json();
      must(body.version === version, `deployed version ${body.version}, expected ${version}`);
    }, wait)],
    ['/sw.js is not cached and has the same version', async () => {
      const res = await get(`${site}/sw.js`, { cache: 'no-store' });
      must(res.status === 200, `status ${res.status}`);
      headerIssues(res, { 'cache-control': /no-cache/ });
      must((await res.text()).includes(`'${version}'`), 'sw.js VERSION differs');
    }],
    ['unknown path is a real 404 with the 404 page', async () => {
      const res = await get(`${site}/nope-${Math.random().toString(36).slice(2, 10)}-zz`);
      must(res.status === 404, `status ${res.status}`);
      must((await res.text()).includes('data-route="404"'), 'not the 404 page');
      headerIssues(res, BASE_HEADERS);
    }],
    ['/send/ and /send/<code> serve the placeholder', async () => {
      for (const p of ['/send/', '/send/abc123xyz0']) {
        const res = await get(`${site}${p}`);
        must(res.status === 200, `${p} status ${res.status}`);
        // v1.3.1: without this the browser blocks every upload. (`/send/` itself is redirected, the link pages carry it.)
        if (p !== '/send/') must(String(res.headers.get('content-security-policy')).includes('https://www.googleapis.com'), `${p} cannot reach Google Drive`);
      }
    }],
    ['/admin overrides referrer, COOP and CSP (later header rule wins)', async () => {
      const res = await get(`${site}/admin`);
      must(res.status === 200, `status ${res.status}`);
      headerIssues(res, HUB_HEADERS);
      must((await res.text()).includes('data-route="admin"'), 'not the admin page');
    }],
    ['the v1.0.0 spike page is gone', async () => {
      const res = await get(`${site}/spike/`);
      must(res.status === 404, `status ${res.status}`);
    }],
    ['repo files are not served', async () => {
      for (const p of ['/firebase.json', '/package.json', '/database/rules.json', '/.env']) {
        const res = await get(`${site}${p}`);
        must(res.status === 404, `${p} status ${res.status}`);
      }
    }],
  ];
}

/** Checks of the Worker. `site` is the allowed browser origin (PUBLIC_SITE). */
export function workerChecks(api, site, version, options = {}) {
  const get = options.fetchFn || fetch;
  const wait = options.retryOptions || { tries: 3, delayMs: 5000 };
  return [
    ['/health answers with the expected version', () => retry(async () => {
      const res = await get(`${api}/health`, { cache: 'no-store' });
      must(res.status === 200, `status ${res.status}`);
      headerIssues(res, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      const body = await res.json();
      must(body.ok === true, 'ok is not true');
      must(body.version === version, `Worker version ${body.version}, expected ${version}`);
    }, wait)],
    ['CORS allows the site origin', async () => {
      const res = await get(`${api}/health`, { headers: { Origin: site } });
      must(res.status === 200, `status ${res.status}`);
      headerIssues(res, { 'access-control-allow-origin': site });
    }],
    ['CORS refuses any other origin', async () => {
      const res = await get(`${api}/health`, { headers: { Origin: 'https://evil.example' } });
      must(res.status === 403, `status ${res.status}`);
      must(res.headers.get('access-control-allow-origin') === null, 'CORS header leaked');
    }],
    ['preflight is answered for the site origin', async () => {
      const res = await get(`${api}/health`, { method: 'OPTIONS', headers: { Origin: site, 'Access-Control-Request-Method': 'GET' } });
      must(res.status === 204, `status ${res.status}`);
      headerIssues(res, { 'access-control-allow-origin': site });
    }],
    ['unknown route is a generic 404', async () => {
      const res = await get(`${api}/nope`);
      must(res.status === 404, `status ${res.status}`);
      must((await res.json()).ok === false, 'ok should be false');
    }],
    ['/hello answers with a country hint field', async () => {
      const res = await get(`${api}/hello`, { headers: { Origin: site } });
      must(res.status === 200, `status ${res.status}`);
      const body = await res.json();
      must(body.ok === true && 'country' in body, 'unexpected body');
    }],
    ['a wrong door path looks like any unknown route (404, generic body)', async () => {
      const res = await get(`${api}/door`, { method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' }, body: JSON.stringify({ p: 'smoke-test-path-that-is-not-the-door-0000' }) });
      must(res.status === 404, `status ${res.status}`);
      must((await res.json()).error === 'not_found', 'not the generic body');
    }],
    ['admin routes refuse a call without a session (401 when configured, 404 while dark, never 200 or 500)', async () => {
      const res = await get(`${api}/admin/admins`, { method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' }, body: '{}' });
      must([401, 404].includes(res.status), `status ${res.status}`);
    }],
    ['admin routes refuse a call with no browser Origin', async () => {
      const res = await get(`${api}/admin/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      must(res.status === 403, `status ${res.status}`);
    }],
    ['the v1.0.0 spike routes are gone', async () => {
      const res = await get(`${api}/spike/config`);
      must(res.status === 404, `status ${res.status}`);
    }],
  ];
}

export async function runChecks(checks, log = console.log) {
  let failed = 0;
  for (const [label, run] of checks) {
    try {
      await run();
      log(`PASS ${label}`);
    } catch (error) {
      failed++;
      log(`FAIL ${label}: ${error.message}`);
    }
  }
  return failed;
}

async function main() {
  const [mode, site] = process.argv.slice(2);
  if (!['hosting', 'worker'].includes(mode) || !/^https:\/\/[^/]+$/.test(site || '')) {
    console.log('usage: node "@ Creator/tools/smoke.mjs" hosting|worker https://<site-host>');
    process.exit(2);
  }
  const cfg = localConfig();
  const checks = mode === 'hosting' ? hostingChecks(site, cfg.version) : workerChecks(cfg.api, site, cfg.version);
  const failed = await runChecks(checks);
  console.log(failed ? `\nSmoke (${mode}): ${failed} failed` : `\nSmoke (${mode}): all passed`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
