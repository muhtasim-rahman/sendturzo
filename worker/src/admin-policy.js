/*
 * Purpose: every number that shapes the admin door in one place: token lifetimes, lockout windows, limits.
 * Added: v1.1.0
 * Notes: times are seconds. Changing a value here changes behaviour without touching logic; docs/SECURITY.md lists them.
 *   The idle lock of 10 minutes is enforced twice: the page locks itself, and the session token itself expires after
 *   sessionIdleSec without a refresh, so a tampered page cannot keep a session alive.
 */
export const POLICY = Object.freeze({
  doorTicketSec: 900, // how long the door ticket (proof that the secret path was known) lasts
  preAdminSec: 43200, // Google-stage proof for a known admin: after an idle lock only the PIN is needed again for 12 hours
  preOnceSec: 900, // Google-stage proof for a first-admin claim or an invite: 15 minutes, one purpose
  sessionIdleSec: 600, // session expires this long after the last refresh (the 10-minute idle lock)
  sessionHardSec: 43200, // absolute session life: after 12 hours the PIN is needed again even when active
  inviteSec: 86400, // invite code life: 24 hours, single use
  inviteMaxPending: 5, // unused invites one admin may hold at once
  doorFails: Object.freeze({ limit: 30, windowSec: 3600 }), // wrong door guesses per IP per hour
  loginFails: Object.freeze({ limit: 10, windowSec: 3600 }), // refused Google sign-ins per IP per hour
  burst: Object.freeze({ door: 20, login: 12, pin: 12, session: 60, admin: 60, hello: 60 }), // per IP per minute, in-isolate guard
});
