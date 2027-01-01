/*
 * Purpose: every number that shapes the admin door in one place: token lifetimes, lockout windows, limits.
 * Added: v1.1.0 (device and v1.2 burst numbers added in v1.2.0; the sender's numbers in v1.3.0)
 * Notes: times are seconds. Changing a value here changes behaviour without touching logic; docs/SECURITY.md lists them.
 *   The idle lock of 10 minutes is enforced twice: the page locks itself, and the session token itself expires after
 *   sessionIdleSec without a refresh, so a tampered page cannot keep a session alive.
 */
export const POLICY = Object.freeze({
  doorTicketSec: 900, // how long the door ticket (proof that the secret path was known) lasts
  preAdminSec: 43200, // Google-stage proof for a known admin: after an idle lock only the PIN is needed again for 12 hours
  preOnceSec: 600, // Google-stage proof for a first-admin claim or an invite: the PIN has to follow within 10 minutes (v1.3.4)
  sessionIdleSec: 600, // session expires this long after the last refresh (the 10-minute idle lock)
  sessionHardSec: 43200, // absolute session life: after 12 hours the PIN is needed again even when active
  inviteSec: 1800, // invite code life when none is chosen: 30 minutes, single use (v1.3.4)
  inviteTtls: Object.freeze([300, 600, 900, 1800, 3600, 10800, 21600, 43200, 86400, 172800, 259200, 604800]),
  inviteMaxPending: 5, // unused invites one admin may hold at once
  deviceSec: 2592000, // a remembered device stays valid 30 days after its last use (v1.2.0)
  deviceMaxSec: 7776000, // ...but never longer than 90 days after it was remembered, however often it is used
  deviceMax: 10, // remembered devices per admin; the least recently used one is dropped for a new one
  deviceTouchSec: 86400, // last-use and expiry are written at most once a day, so resuming costs one read
  stepSec: 60, // v1.4.1: after the PIN, sensitive actions need no new PIN for a minute
  guessChallenge: 5, // wrong link addresses or passcodes before Turnstile is asked
  linkRate: Object.freeze({ limit: 15, windowSec: 600 }), // sends on ONE link in ten minutes before Turnstile is asked
  humanSec: 3600, // how long a passed Turnstile check counts
  runLiveSec: 180, // a send with a sign of life this recent is "in progress"
  abandonSec: 900, // the timer reports a send without any sign of life for this long
  doorFails: Object.freeze({ limit: 30, windowSec: 3600 }), // wrong door guesses per IP per hour
  passSec: 86400, // a correct passcode is remembered by the sender's page for a day (v1.3.0, R-02)
  sendSec: 259200, // a send may take at most 3 days from its start; the token for adding files lasts that long (v1.3.0)
  burst: Object.freeze({ door: 20, login: 12, pin: 12, session: 60, admin: 60, hello: 60, resume: 20, link: 60, drive: 30, pass: 12 }), // per IP per minute, in-isolate guard (v1.4.1: none on sending)
});
