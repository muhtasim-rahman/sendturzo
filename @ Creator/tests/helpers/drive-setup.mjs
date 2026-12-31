/*
 * Purpose: shared setup for the Drive and link tests: a world with the Drive variables set, a signed-in owner, and shortcuts that run
 *   the real connect, callback and folder routes against the fake Google.
 * Added: v1.2.0
 * Notes: nothing here bypasses the Worker: the state in the callback comes from /admin/drive/connect, the folder from /admin/drive/folder.
 */
import { makeWorld } from './fakes.mjs';
import { fakeDrive, MAIN_FOLDER } from './fake-drive.mjs';
import { resetDriveCaches } from '../../worker/src/drive-api.js';

export const OWNER = { sub: '100000000000000000001', email: 'owner@example.com', name: 'Owner One' };
export const DRIVE_ENV = { GOOGLE_CLIENT_SECRET: 'client-secret-for-tests', TOKEN_KEY: 'token-key-for-tests-0123456789-abcdefghijkl', PICKER_API_KEY: 'picker-key-for-tests', DEFAULT_FOLDER_ID: MAIN_FOLDER };

export async function driveWorld({ env = DRIVE_ENV, without = [], driveOptions } = {}) {
  resetDriveCaches();
  const world = await makeWorld({ overrides: env, without });
  const drive = fakeDrive(world, driveOptions);
  const owner = await world.unlock(OWNER);
  world.owner = owner.body.session;
  world.drive = drive;
  world.admin = (path, body = {}, extra = {}) => world.call(path, { body, bearer: world.owner, ...extra });
  /** The admin session lasts 10 idle minutes; tests that move the clock far sign in again. */
  world.relogin = async () => {
    world.owner = (await world.unlock(OWNER)).body.session;
  };
  return world;
}

/** Run connect + callback. Returns the callback response (a 302 to the hub). */
export async function connectDrive(world, { code = 'good-code' } = {}) {
  const start = await world.admin('/admin/drive/connect');
  const state = new URL(start.body.url).searchParams.get('state');
  return world.call(`/admin/drive/callback?code=${code}&state=${encodeURIComponent(state)}`, { method: 'GET', origin: null });
}

export async function readyDrive(world) {
  const back = await connectDrive(world);
  const folder = await world.admin('/admin/drive/folder', { id: MAIN_FOLDER, makeDefault: true }); // v1.4.0: nothing is default by itself
  return { back, folder };
}
