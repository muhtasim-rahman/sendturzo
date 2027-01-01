/*
 * Purpose: make your own pair of Web Push (VAPID) keys. OPTIONAL: without them the Worker makes and keeps its own.
 * Added: v1.4.1
 * Notes: usage `node "@ Creator/tools/make-vapid.mjs"`. Put the two lines into Cloudflare (Worker, Settings, Variables and
 *   Secrets): VAPID_PUBLIC_KEY as Text, VAPID_PRIVATE_KEY as Secret. Never commit, paste in a chat or zip the private one.
 *   After changing keys, switch notifications off and on again on each device.
 */
import { pathToFileURL } from 'node:url';

export async function makeVapid() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const priv = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
  return { pub, priv };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pub, priv } = await makeVapid();
  console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${priv}`);
}
