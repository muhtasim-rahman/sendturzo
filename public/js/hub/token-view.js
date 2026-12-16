/*
 * Purpose: read the display fields (masked email, name) out of a sign-in proof token, only to show "Signed in as ...".
 * Added: v1.1.0
 * Notes: this does NOT verify anything (the page cannot: it has no key). The Worker verifies every token on every call. A
 *   forged token here could only change the text on the person's own screen.
 */
export function readClaims(token) {
  try {
    const body = String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const json = new TextDecoder().decode(Uint8Array.from(atob(body + '='.repeat((4 - (body.length % 4)) % 4)), (c) => c.charCodeAt(0)));
    const claims = JSON.parse(json);
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}
