# TESTING

## 1. Automated (no dependencies)
`node tools/check.mjs` (gate) and `node --test` (no directory argument: Node 22 reads a directory as a file; it finds `tests/*.test.mjs` itself). Cover pure logic: chunk math (multiples of 256 KB, last chunk), code generation and validation, language resolver, i18n key parity, HMAC token sign and verify, PIN lockout state machine, rate limiter, subfolder name sanitiser, Content-Range builder, queue state machine, link status rules. The Worker is written as pure functions plus thin handlers so it can be tested with plain fakes.

## 2. Manual device matrix
Owner devices: his Android phones, plus a desktop browser. No iPhone available: iOS behaviour stays untested and is marked `[verify]` in the context file. Check each version on: Android Chrome (installed PWA and tab), desktop Chrome, and one more browser if available. Light and dark. Bangla and English. Slow network (throttle) and offline mid-upload.

## 3. Spikes (v1.0.0), see PLAN section 5.

## 4. Abuse checklist (v1.4 must pass)
Wrong PIN 10 times; wrong Google account; guessed link codes in a loop; expired, paused and stopped links; oversize and over-count sends; declared size lies; replayed session URL after completion; parallel sends from one IP; very long or odd file names; messages with HTML and script; stop while uploading; kill switch; admin idle lock; invite reuse and expiry; first-admin claim only once.

## 5. Owner checklist format
Every delivery message ends with a short checklist of what the owner should try on his phone, in Bangla, in the order to try it.
