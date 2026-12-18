#!/usr/bin/env node
/*
 * Purpose: make the two secret hashes the Worker needs for the admin door (ADMIN_PIN_HASH and ADMIN_PATH_HASH), and
 *   optionally a fresh random secret or door path. Runs on the owner's own machine (Termux or computer); nothing is sent anywhere.
 * Added: v1.1.0 (moved to `@ Creator/worker/tools/` in v1.1.2)
 * Notes: Node built-ins only (R1). The PIN, the pepper and the door path are typed with the screen hidden and are never
 *   written to a file or printed again; only the two hashes are printed. The hash code is the Worker's own
 *   (`@ Creator/worker/src/admin-secrets.js`), so the two cannot disagree.
 *   Usage: `node "@ Creator/worker/tools/make-pin-hash.mjs"` (asks), `--new-key` (random SESSION_KEY or PIN_PEPPER value), `--new-path` (random door path).
 */
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { hashDoorPath, hashPin, isValidDoorPath, isValidPin } from '../src/admin-secrets.js';

/** A PIN that is too easy to guess: one repeated digit, a run up or down, or a repeated pair or triple. */
export function weakPin(pin) {
  if (/^(\d)\1{5}$/.test(pin)) return 'all digits are the same';
  if ('0123456789012345'.includes(pin) || '9876543210987654'.includes(pin)) return 'the digits run in order';
  if (/^(\d{2})\1{2}$/.test(pin) || /^(\d{3})\1$/.test(pin)) return 'it repeats a short pattern';
  return null;
}

/** @returns {Promise<{pinHash: string, pathHash: string}>} throws Error with a plain message when an input is not acceptable */
export async function buildHashes({ pepper, pin, path }) {
  if (typeof pepper !== 'string' || pepper.length < 16) throw new Error('PIN_PEPPER must be at least 16 characters (use the same value as the Cloudflare secret).');
  if (!isValidPin(pin)) throw new Error('The PIN must be exactly 6 digits.');
  const weak = weakPin(pin);
  if (weak) throw new Error(`That PIN is too easy to guess (${weak}). Choose another.`);
  if (!isValidDoorPath(path)) throw new Error('The door path must be 32 to 128 characters: letters, digits, "-" and "_" only, no slash.');
  return { pinHash: await hashPin(pepper, pin), pathHash: await hashDoorPath(pepper, path) };
}

export const randomSecret = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

let leftover = ''; // text already read from a piped stdin but not yet used (several answers can arrive in one chunk)

/** Read one line without echoing it. Falls back to plain lines when stdin is not a terminal (pipes, tests). */
export function readHidden(question, stdin = process.stdin, stdout = process.stdout) {
  return new Promise((resolve, reject) => {
    stdout.write(question);
    if (!stdin.isTTY) {
      const take = () => {
        const at = leftover.indexOf('\n');
        if (at === -1) return false;
        const line = leftover.slice(0, at).replace(/\r$/, '');
        leftover = leftover.slice(at + 1);
        stdout.write('\n');
        resolve(line);
        return true;
      };
      if (take()) return;
      stdin.setEncoding('utf8');
      const onData = (chunk) => {
        leftover += chunk;
        if (take()) stdin.off('data', onData);
      };
      stdin.on('data', onData);
      stdin.once('end', () => reject(new Error('Input ended early.')));
      stdin.resume();
      return;
    }
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onKey = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onKey);
          stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\n');
          return reject(new Error('Cancelled.'));
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onKey);
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--new-key')) {
    console.log(randomSecret(32));
    return;
  }
  if (args.includes('--new-path')) {
    console.log(randomSecret(32));
    console.log('\nThis is a door path (43 characters). Save it in your private secrets folder now; it is not stored anywhere else.');
    return;
  }
  console.log('SendTurzo: make ADMIN_PIN_HASH and ADMIN_PATH_HASH\nNothing you type is shown, saved or sent. Only two hashes are printed.\n');
  const pepper = (await readHidden('PIN_PEPPER (the same value as the Cloudflare secret): ')).trim();
  const pin = (await readHidden('Admin PIN (6 digits): ')).trim();
  const again = (await readHidden('Admin PIN again: ')).trim();
  if (pin !== again) throw new Error('The two PINs differ.');
  const path = (await readHidden('Secret door path (32 or more characters; make one with --new-path): ')).trim();
  const { pinHash, pathHash } = await buildHashes({ pepper, pin, path });
  console.log('\nSet these two as Cloudflare SECRETS on the Worker (Settings, Variables and Secrets):\n');
  console.log(`ADMIN_PIN_HASH=${pinHash}`);
  console.log(`ADMIN_PATH_HASH=${pathHash}`);
  console.log('\nDo not paste them in a chat or a file in the project. If you change PIN_PEPPER later, run this again.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\nError: ${error.message}`);
    process.exit(1);
  });
}
