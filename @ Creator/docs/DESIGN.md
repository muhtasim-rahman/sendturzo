# DESIGN

## 1. Identity (final, chosen by the owner)
- Logo: **Mirror**. Two identical document pages mirrored across a dotted axis. Left page ink, right page accent. Meaning: what you send arrives identical, untouched. Source: `resources/brand/mirror-logo-light.svg` and `-dark.svg` (viewBox 48, stroke 3.4, round caps).
- App icon and favicon: **Corner** on an accent rounded square (radius about 22.5 percent), mark in white (light) or near-black (dark). Source: `resources/brand/corner-icon-light.svg`, `corner-icon-dark.svg`, `favicon.svg`.
- Wordmark: `SendTurzo`, one word, no spaces. Font decision O-02 (never Google Fonts).
- Reference sheet: `resources/sendturzo-identity.html` (open in a browser; the Gold palette there keeps its old colour and is NOT used).
- Clear space around the mark: half the mark width. Minimum size 16 px (favicon uses Corner for that reason).

## 2. Colour (accent Rose)
| Token | Light | Dark |
|---|---|---|
| bg | #F5F6F4 | #0F1112 |
| surface | #FFFFFF | #171A1B |
| ink | #151718 | #ECEEED |
| muted | #6B7072 | #8D9396 |
| line | #E1E3E0 | #26292B |
| accent | #B33A5A | #F08AA3 |
| on-accent | #FFFFFF | #0F1112 |
Accent is used sparingly: progress, the primary action, the right half of the logo, focus rings. Everything else is neutral. Add semantic colours (success, warning, error) in v1.1, muted and accessible, never neon.

## 3. Feel
A compact, polished mobile app, not a form. Calm, quiet, generous touch targets, one idea per screen. Canva-like direct manipulation: drag, tap, sheets, previews. Light first.
It must not read as AI-made: no blue-purple gradients, no stacked glass cards, no decorative badges or pills, no emojis, no stock hero, no icon-in-circle grids, no all-caps micro labels above every heading.
One memorable element: the drop zone and a thin progress line under each file name. Everything else stays quiet.

## 4. Typography
System stack for everything (Bangla uses the device font). Optionally one self-hosted non-Google font for the wordmark and headings (O-02). Scale: 12, 14, 16, 20, 24, 32. Line height 1.5 body. Numbers tabular in progress and sizes.

## 5. Components and patterns
- Buttons: filled primary (accent), quiet secondary (outline), text tertiary. 44 px minimum height. No pill badges.
- Sheets and dialogs slide from the bottom on mobile and centre on desktop. Swipe down to dismiss where safe.
- Lists: rows with a leading thumbnail or icon, clear size and status, swipe or trailing button to remove.
- Progress: a thin line per file, a total line at the top of the queue, text for speed and ETA, `aria-live` updates at most once a second.
- Skeletons for every async view, written empty states, error boundaries with a retry button.
- Icons: FontAwesome Free subset as inline SVG; custom SVG in the same stroke weight when missing.
- Haptics: short vibration on add, done and error where supported. Never required.
- Motion: 120 to 240 ms, ease-out, interruptible, off for `prefers-reduced-motion`.

## 6. Screens
Sender `/send`: loading skeleton; link state screens; passcode; welcome with step guide (add, review, send) and name/message; queue and preview; uploading (wake lock banner, pause/resume/stop); done and error with the contact line; muted record notice at the bottom; creator card above the footer; footer.
Landing `/`: logo and one line. No actions.
Admin: lock screen (PIN), dashboard, links list, link form with live phone-frame preview, link detail, sends log and detail, drives, admins and invites, settings. Dense is fine here; the sender side stays minimal.

## 7. Creator card (send page only, above the footer)
Replicate the Linkivo card layout exactly (references: `resources/brand/badge-reference-wide.png` and `badge-reference-compact.png`): round avatar with a ring and a small check mark at the bottom right, name in bold ("Muhtasim Rahman"), subtitle "Developer of SendTurzo", a Portfolio pill with a globe icon, round GitHub and mail icon buttons, faint dot grid and a `</>` watermark. Wide layout in one row, compact layout with the actions under the text. Recolour with the Rose palette and neutral tint (not blue). Photo: `resources/brand/creator-photo.png` (transparent background, 256 px, no EXIF).

## 8. Language and tone
Short, kind, plain. Bangla first-class: real Bangla strings, not machine-like. Errors say what happened and what to do, then offer the contact line "mdturzo.web.app/contact".

## 9. v1.1.0 additions
- **Status colours** (tokens in `base.css`, light and dark, all at least 4.5:1 on background, surface and sunken surface): `--ok`, `--warn`, `--bad`, plus `--sunken` for inset areas and `--scrim` behind sheets. Used for text and thin borders only, never as large fills.
- **Theme:** follows the system; the admin hub and panel have a moon/sun button that saves a manual choice. The landing page has no actions, so no toggle there.
- **Components** (`ui.css`): primary, default, quiet and danger buttons (44 px tall), icon buttons (44 x 44), fields with the label above and the hint below, skeleton, error view with a retry, toast with one action, bottom sheet (a centred dialog on wide screens; Escape, backdrop, close button and drag-down close it), confirm sheet for anything destructive.
- **Sign-in screen:** brand mark, one heading, one sentence, the Google button, a text link for "I have an invite code", a status line. No decoration.
- **PIN screen:** six dots, a 3 x 4 keypad with 56 px keys, hardware keyboard and paste supported, shake on a wrong PIN (static under reduced motion), a counting lockout message. Digits are cleared after every attempt.
- **Panel:** compact header (mark, language, theme, lock), "Your account" card, "Admins" list with one primary action. A muted line says what arrives next. Empty and error states use the same error view.
- Icons: Font Awesome Free solid subset (CC BY 4.0, attribution in `js/core/icons.js`).

## 10. v1.2.0 additions
Panel navigation: three icon tabs (Links, Drive, Account), a bar fixed at the bottom on phones and under the header from 720px. Switches for yes/no options, round segmented choices for days, language and status, one hairline-bordered group per topic. The link form shows a live preview beside it (from 900px) or below it, the very drawing the sender gets. The invite sheet has two numbered steps; the Google step is a grey button until the code is accepted. The share sheet shows a black-on-white QR code, the address and Copy/Share. Sender page: one card, at most 420px, flat. Legal page: one column of 68ch. Files: `css/admin.css`, `css/send.css`, `css/doc.css`.

## 11. v1.3.3 additions
Editor title bar stays at the top. Custom dropdown (avatar, two lines, chevron) instead of a native select where a picture helps. Cards for folders and accounts. Date popup: quick days, calendar, clock, quick times, the chosen moment written out. Charts are our own SVG; the info box follows the pointer and never leaves the chart.

## 12. v1.4.0
- Confirmations, row menus and quick choices: a compact card (312 px) beside the button, no second dimming, never centred; without a button it sits at the bottom. A full popup that opens over another takes its place.
- Phone sheets: drag from anywhere once the content is at the top.
- Install: a soft accent pill with an arrow dropping into a tray; on the success page one row with a drawn computer and phone. Motion stops for "reduce motion".
