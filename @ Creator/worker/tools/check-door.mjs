#!/usr/bin/env node
/*
 * Purpose: tell the owner, from his own phone or computer, which Worker version is live and whether the Worker accepts his
 *   secret door path, so "page not found" can be told apart from a broken Worker without reading logs.
 * Added: v1.1.2
 * Notes: Node built-ins only (R1). The door path is typed with the screen hidden and is never printed or stored. A right path only
 *   makes the Worker hand out a short-lived ticket, which this tool throws away (it is harmless). It sends the site's Origin like
 *   the browser does. Usage: `node "@ Creator/worker/tools/check-door.mjs"` (add `--site https://other.web.app` if the site differs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isValidDoorPath } from '../src/admin-secrets.js';
import { readHidden } from './make-pin-hash.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** What a /door answer means, in plain words. */
export function explainDoor(status, body) {
  const code = body && body.error;
  if (status === 200 && body && body.ok) return 'OPEN: the Worker accepts this path. The door works; if the browser still shows "page not found", look at the Network tab for the /door request (see the setup guide).';
  if (status === 404) return 'REFUSED (404 not_found): the Worker does not accept this path. Either the path differs from the one used for ADMIN_PATH_HASH, or ADMIN_PATH_HASH and PIN_PEPPER in Cloudflare do not belong together, or an admin secret is missing (then every admin route answers 404 and the Worker log says "admin_dark" with the variable name).';
  if (status === 429) return `BLOCKED (429 ${code}): too many wrong guesses from this IP. Wait ${body && body.retryAfter ? Math.ceil(body.retryAfter / 60) : 'a while'} minute(s) or use another network.`;
  if (status === 403) return 'FORBIDDEN (403): the Worker refused the Origin. PUBLIC_SITE in Cloudflare must equal the site address exactly, for example https://sendturzo.web.app (no trailing slash).';
  if (status === 500) return 'BROKEN (500 server_error): the Worker failed inside. Open the Cloudflare log and look for a "db_error" line (it names the failed database call) or an "unhandled" line.';
  if (status === 0) return 'NO ANSWER: the Worker could not be reached (network or wrong address).';
  return `UNEXPECTED: status ${status}, code ${code || 'none'}.`;
}

async function main() {
  const args = process.argv.slice(2);
  const site = args.includes('--site') ? args[args.indexOf('--site') + 1] : 'https://sendturzo.web.app';
  const appFile = path.join(HERE, '..', '..', '..', 'public', 'app.json');
  const api = fs.existsSync(appFile) ? JSON.parse(fs.readFileSync(appFile, 'utf8')).api : null;
  if (!api) throw new Error('Cannot find public/app.json (needed for the Worker address).');

  console.log(`Worker: ${api}\nSite:   ${site}\n`);
  try {
    const res = await fetch(`${api}/health`);
    const body = await res.json();
    console.log(`/health -> ${res.status}, Worker version ${body.version}`);
  } catch {
    console.log('/health -> no answer. The Worker cannot be reached.');
    return;
  }
  const pathText = (await readHidden('\nSecret door path (hidden, not stored): ')).trim();
  if (!isValidDoorPath(pathText)) {
    console.log('That is not a valid door path (32 to 128 letters, digits, "-" or "_", no slash). Nothing was sent.');
    return;
  }
  let status = 0;
  let body = null;
  try {
    const res = await fetch(`${api}/door`, { method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' }, body: JSON.stringify({ p: pathText }) });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch {
    status = 0;
  }
  console.log(`\n/door -> ${status}${body && body.error ? ` ${body.error}` : ''}\n${explainDoor(status, body)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\nError: ${error.message}`);
    process.exit(1);
  });
}
