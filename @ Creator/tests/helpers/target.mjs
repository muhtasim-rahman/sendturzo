/*
 * Purpose: one place that decides WHAT the Worker tests talk to: the modular source (default) or the single-file bundle that the
 *   owner pastes into Cloudflare (`WORKER_BUNDLE=1`), so the same tests can prove both behave the same.
 * Added: v1.1.2 (paths follow the v1.2.1 layout: `worker/worker.js` is the latest single file)
 * Notes: the bundle ignores injected dependencies, so in bundle mode a world points the global fetch at its fakes and the global
 *   Date.now at its fake clock (see installGlobals). Every world gets a fresh copy of the bundle module (its caches start empty).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handle as sourceHandle } from '../../worker/src/router.js';

const WORKER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'worker');
export const BUNDLE_MODE = process.env.WORKER_BUNDLE === '1';

export const currentVersion = () => /VERSION\s*=\s*'(\d+\.\d+\.\d+)'/.exec(fs.readFileSync(path.join(WORKER_DIR, 'src', 'version.js'), 'utf8'))[1];
export const bundlePath = () => path.join(WORKER_DIR, 'worker.js');

let copies = 0;

/** @returns {Promise<(request: Request, env: object, deps?: object) => Promise<Response>>} a request handler for the chosen target */
export async function makeHandler() {
  if (!BUNDLE_MODE) return sourceHandle;
  const module = await import(`${pathToFileURL(bundlePath()).href}?copy=${++copies}`);
  return (request, env) => module.default.fetch(request, env);
}

/** In bundle mode: route the global fetch and clock to the fakes of one world. */
export function installGlobals(world) {
  if (!BUNDLE_MODE) return;
  globalThis.fetch = (...args) => world.fetchFn(...args);
  Date.now = () => world.now * 1000;
}
