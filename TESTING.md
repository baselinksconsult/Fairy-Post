# The Fairy Post implementation and acceptance report

## Vendor check-in verification, 26 December 2026

The Node.js 24.24.0 build and all 60 project tests passed on Windows. A clean temporary setup generated separate credentials. A production-mode build succeeded with a synthetic eight-character planner key and stopped when the planner key, event rules or OTP secret was omitted. Run `npm run check:email` and `npm run check:vendors` against the target settings before release.

- **Planner access** covered eight-character and longer keys, letters, numbers, special characters, rejection of blank, short and reused credentials, and the existing limit of ten attempts per five minutes. Chromium confirmed form validation and sign-in with an eight-character key.
- **Registration and passes** covered three workers, replacement, contact changes, management link revocation and regeneration, approval, late changes, the Lagos deadline and 100 synthetic company submissions in memory.
- **Admission** covered concurrent gate requests, mandatory wristbands, explicit checkout, one authorized return, delayed actions from an earlier visit and cancellation of a pending return after suspension.
- **Google and email mocks** covered both vendor tabs, guest export, the scheduled purge, provider throttling, retry after a missing acknowledgement and cancellation of pending mail after revocation.
- **Local Chromium** covered mobile registration, CSV import, portrait upload, replacement, driver instructions, planner approval, CSV download, A4 print output, QR decoding via a simulated camera, checkout, re-entry, management link controls and guest lookup.
- **Guest load checks** passed 48 scenarios with 1,884 synthetic registrations in each of the in-memory and embedded PostgreSQL runs.

Before circulation, the owner should verify the restricted staging workbook and sync trigger, confirm delivery to a controlled inbox, scan passes on the intended phones and print the full roster on an approved device. See [vendor release steps](README.md#before-live-registration).

## Earlier guest verification report

17 December 2026 · Windows · Node.js 24.24.0

**Local build and automated checks passed. Live deployment and delivery remain unverified.** No real WhatsApp or email messages were sent. No online database, provider account, DNS, deployment or live workbook was changed.

## Delivered changes

- Family registration requires a name, party limits and a WhatsApp number or email address. Both contacts can be saved. Nigerian and international number validation, normalised email, unique contacts, protected contact changes and replacement links are enforced server-side. Empty legacy contacts can be repaired in Family → Guests. A phone-only letter remains valid.
- Guests see only masked registered methods. The UI preselects a single available method. It supports switching, return to the code, paste, resend, reload, automatic verification, RSVP, QR passes and wishes. The browser binding prevents another browser from using a verified letter. The envelope, artwork, animation and mobile dashboard menu were retained.
- The Node.js backend owns both OTP flows. It uses random four-digit strings, an HMAC per invitation and challenge, Redis expiry and throttling, and atomic PostgreSQL verification and consumption. Delivery providers receive messages only. Server-side channel flags, attempt and rate budgets, delivery failures, webhooks with signature checks and receipt deduplication are covered.
- Guest and RSVP updates commit alongside History events. The organiser receives separate confirmed, changed and declined notices via the Resend outbox. The queue stores limited fields, uses Africa/Lagos time, retries temporary failures and gives OTPs priority. The Apps Script update preserves the existing Form fields and adds status columns to History. Secret values, pass tokens and OTP proofs are excluded from the public client and synchronised snapshots.
- The previous verification provider was removed from runtime, configuration, setup, tests and documentation. No package was installed for that provider. No application dependencies were added or removed. Provider calls use the built-in fetch API. The optional SQL simulator and browser automation ran outside the shipped dependency tree.

## Verification performed

- Clean dependency install, production build, `npm test` and `npm run dev` succeeded in the VS Code project. All **24 tests passed**. The local test server on an isolated port returned the expected guest, family and gate pages. Family sign-in succeeded. The dashboard returned masked records. Malformed requests to all four auth routes were rejected. The preview path returned 404.
- Checks covered masked contacts, duplicate prevention, channel flags, an unavailable channel, tampered destinations, interrupted and stale requests, expiration and resend, browser reset, invalid codes, single consumption, competing requests, OTP and IP budgets, role separation, duplicate admissions, QR rotation, staff expiry, dietary notes and wishes. The build test checks public assets and excludes private settings and demo controls. Original artwork and the existing local data and credentials were compared by file hash.
- Mocked HTTP tests checked template body and copy-button parameters, sender preflight, plain-text and HTML email, explicit 429 responses from both providers, stable retry keys and no automatic retry of an ambiguous WhatsApp send. Webhook tests covered GET verification, signed events, bad bodies, old signatures, duplicate and early callbacks. An isolated integration run exercised the production handler with embedded SQL and simulated Redis, Graph and Resend responses. It handled a failed WhatsApp receipt, successful email, first RSVP, duplicate rejection, update and decline. Three distinct organiser notices were accepted by the mock.
- No hosted services or physical devices were used. Mocks establish application behaviour. They cannot establish the sender’s eligibility, template approval, actual inbox arrival or carrier latency.

## Load measurements

Each engine ran 48 cases, with 1,884 isolated registrations per engine. The group sizes were 2, 5, 50 and 100. For every size we tested WhatsApp, email, mixed channels, switching, wrong code, expiry, duplicates, slow delivery, WhatsApp failure, email failure, HTTP throttling and temporary database failure. The database failure was injected on the first save and the client retried. A failed write was never reported as a successful RSVP. The throttled email simulation used a 429 and a second request with the same key and content.

Zero missing or duplicate final guest registrations and zero cross-guest approvals were observed. The SQL run also read and acknowledged exactly one RSVP event per guest through the sync interface and checked one queued notification per RSVP. This measures events ready for Google. Apps Script and Forms were tested with mocks.

Times below are milliseconds. Each summary cell shows the largest per-scenario value at that group size, including the largest per-scenario 95th percentile. Ack measures request to queued response. Code measures simulated provider receipt from the start of a successful send. Save measures the RSVP request, including an injected outage retry when applicable. Finish measures the entire scripted flow through the live-pass response, with automatic code entry. Expiry advances the test clock. The simulation excludes human input, real inboxes, provider pacing for guest codes and actual remote database or network latency.

### Embedded PostgreSQL

| Guests | Ack p95 | Ack max | Code p95 | Code max | Save p95 | Save max | Finish p95 | Finish max |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 22 | 22 | 1524 | 1524 | 14 | 14 | 1560 | 1560 |
| 5 | 29 | 29 | 1526 | 1526 | 24 | 24 | 1565 | 1565 |
| 50 | 511 | 527 | 2049 | 2050 | 912 | 915 | 3531 | 3552 |
| 100 | 760 | 791 | 2189 | 2294 | 659 | 665 | 5063 | 5074 |

PGlite runs a single embedded database with serialised transactions. Clients launch concurrently. This is a controlled regression test, not a measurement of a hosted connection pool.

### Local development adapter

| Guests | Ack p95 | Ack max | Code p95 | Code max | Save p95 | Save max | Finish p95 | Finish max |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 3 | 3 | 1503 | 1503 | 4 | 4 | 1506 | 1506 |
| 5 | 13 | 13 | 1516 | 1516 | 4 | 4 | 1522 | 1522 |
| 50 | 71 | 71 | 1574 | 1575 | 37 | 37 | 1628 | 1628 |
| 100 | 644 | 645 | 2115 | 2131 | 377 | 378 | 2764 | 2764 |

### Organiser email queue

The mixed-channel SQL batches exercised two competing workers at eight starts per second with mocked 15 ms email responses. The timer starts when the queued batch begins draining. Each idempotency key was accepted once.

| Guests | p95 ms | Last acceptance ms |
| ---: | ---: | ---: |
| 2 | 195 | 195 |
| 5 | 547 | 547 |
| 50 | 5904 | 6152 |
| 100 | 11781 | 12407 |

The simulations met the two-second acknowledgement, three-second save and 30-second scripted completion targets. The ten-second OTP delivery and 30-second organiser inbox targets remain open. The example eight-per-second email setting needs about 12.4 seconds just to start 100 email sends. Real approval, delivery callbacks, retries, rate limiting, queue wait and inbox placement must be measured separately.

### Detailed SQL timings

| Guests | Scenario | Sends | Ack max ms | Mock code max ms | RSVP save max ms | Finish max ms | RSVP events |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | whatsapp | 2 | 22 | 56 | 12 | 103 | 2 |
| 2 | email | 2 | 17 | 41 | 14 | 78 | 2 |
| 2 | mixed | 2 | 13 | 32 | 9 | 65 | 2 |
| 2 | switch | 4 | 11 | 29 | 8 | 77 | 2 |
| 2 | wrong | 2 | 10 | 32 | 7 | 66 | 2 |
| 2 | expired | 4 | 10 | 40 | 10 | 99 | 2 |
| 2 | duplicate | 2 | 13 | 45 | 7 | 70 | 2 |
| 2 | slow | 2 | 8 | 1524 | 12 | 1560 | 2 |
| 2 | WhatsApp failure | 4 | 11 | 36 | 8 | 101 | 2 |
| 2 | Email failure | 4 | 14 | 43 | 13 | 124 | 2 |
| 2 | HTTP 429 | 2 | 11 | 919 | 5 | 935 | 2 |
| 2 | Database interruption | 2 | 8 | 24 | 8 | 45 | 2 |
| 5 | whatsapp | 5 | 18 | 55 | 12 | 94 | 5 |
| 5 | email | 5 | 20 | 43 | 24 | 90 | 5 |
| 5 | mixed | 5 | 20 | 47 | 12 | 85 | 5 |
| 5 | switch | 10 | 27 | 59 | 19 | 150 | 5 |
| 5 | wrong | 5 | 20 | 50 | 14 | 101 | 5 |
| 5 | expired | 10 | 29 | 63 | 12 | 137 | 5 |
| 5 | duplicate | 5 | 20 | 50 | 15 | 92 | 5 |
| 5 | slow | 5 | 16 | 1526 | 15 | 1565 | 5 |
| 5 | WhatsApp failure | 10 | 17 | 47 | 13 | 140 | 5 |
| 5 | Email failure | 10 | 15 | 44 | 9 | 113 | 5 |
| 5 | HTTP 429 | 5 | 14 | 870 | 19 | 908 | 5 |
| 5 | Database interruption | 5 | 16 | 42 | 13 | 76 | 5 |
| 50 | whatsapp | 50 | 151 | 343 | 128 | 656 | 50 |
| 50 | email | 50 | 144 | 329 | 131 | 647 | 50 |
| 50 | mixed | 50 | 136 | 315 | 102 | 624 | 50 |
| 50 | switch | 100 | 357 | 799 | 283 | 2322 | 50 |
| 50 | wrong | 50 | 332 | 743 | 314 | 1791 | 50 |
| 50 | expired | 100 | 421 | 989 | 915 | 3552 | 50 |
| 50 | duplicate | 50 | 527 | 992 | 251 | 1735 | 50 |
| 50 | slow | 50 | 295 | 2050 | 319 | 2878 | 50 |
| 50 | WhatsApp failure | 100 | 391 | 743 | 276 | 2455 | 50 |
| 50 | Email failure | 100 | 391 | 764 | 279 | 2496 | 50 |
| 50 | HTTP 429 | 50 | 342 | 1657 | 300 | 2297 | 50 |
| 50 | Database interruption | 50 | 377 | 815 | 317 | 1621 | 50 |
| 100 | whatsapp | 100 | 674 | 1504 | 585 | 3046 | 100 |
| 100 | email | 100 | 676 | 1567 | 431 | 2725 | 100 |
| 100 | mixed | 100 | 679 | 1661 | 621 | 3330 | 100 |
| 100 | switch | 200 | 791 | 1917 | 665 | 5074 | 100 |
| 100 | wrong | 100 | 267 | 641 | 285 | 1515 | 100 |
| 100 | expired | 200 | 287 | 695 | 249 | 1861 | 100 |
| 100 | duplicate | 100 | 270 | 540 | 261 | 1236 | 100 |
| 100 | slow | 100 | 227 | 1878 | 213 | 2425 | 100 |
| 100 | WhatsApp failure | 200 | 261 | 518 | 251 | 1787 | 100 |
| 100 | Email failure | 200 | 283 | 608 | 503 | 2097 | 100 |
| 100 | HTTP 429 | 100 | 503 | 2294 | 632 | 3523 | 100 |
| 100 | Database interruption | 100 | 774 | 1595 | 612 | 3125 | 100 |

To repeat the local suite use `npm run test:load`. For the optional embedded harness use a disposable copy of the project with `npm ci`, then `npm install --no-save --package-lock=false @electric-sql/pglite@0.6.3`. Run `node scripts/load-postgres.js` and `node scripts/check-connected.js`. Both use isolated embedded stores. The connected check replaces outbound HTTP with simulated responses. The harness is separate from `npm run connected`, which contacts live services.

## Browser checks

Chrome and WebKit desktop mobile emulation passed at 320 pixels for email, 360 for dual channels and 390 for WhatsApp. Checks included dark mode, the family form at desktop width, opening the envelope, a single preselected method, masked choices, switching, wrong input, paste, manual entry, returning after reload, RSVP, QR display, forwarding protection and contact edits. HTML email previews were checked at 320, 390 and 960 pixels, including a leading zero. The existing mobile hamburger already passed separate Chrome and WebKit motion checks. Browser rendering cannot verify native autofill, camera permissions or mail-client CSS filtering.

## Physical-device checklist

### Android

- [ ] Test a lower-memory Android phone in Chrome and a Samsung phone in Samsung Internet. Open a personal link from WhatsApp, then repeat in the regular browser with a new letter.
- [ ] Check the envelope and menu, numeric keyboard, large text, dark mode, small width, paste and manual entry, and OTP autofill when available.
- [ ] Leave for WhatsApp or Gmail, switch back to the original browser, reload and confirm the pending code survives. Repeat on a slow connection. Check expired code, cooldown, switching, RSVP and the live QR pass. Use an usher phone to test camera scanning and duplicate rejection.

### iPhone

- [ ] Test Safari, Chrome for iOS and the WhatsApp in-app browser separately. Check portrait and landscape safe areas, keyboard, paste, manual entry, backgrounding, refresh and return after changing apps.
- [ ] Try Gmail for iOS and Apple Mail with a leading zero, larger text, dark mode, images blocked and copying the code. Confirm that the original browser opens the RSVP and another browser remains sealed.
- [ ] Verify a pass on a second phone and test the family-approved recovery link after an intentional cookie reset.

### Delivery and deployment

- [ ] Verify the actual Meta account, number, billing and approved template. Preview a real copy-code message. Confirm delivery status callbacks against the stored message ID.
- [ ] Confirm DNS verification, sender identity and receipt in Gmail on both platforms, Apple Mail, Yahoo Mail, Outlook and desktop clients. Check spam and delayed, bounced, suppressed and complaint events.
- [ ] Test the deployed app with a separate PostgreSQL database, Upstash, Google workbook and Form. Repeat concurrent tests within authorised provider limits. Check worker recovery and retries after a simulated sync failure. Do not send bulk messages without explicit approval.
- [ ] Confirm exactly one organiser email for the first RSVP and each edit or decline, with correct Lagos times, counts, private dashboard link and no sensitive guest details.

## Configuration and changed files

The [setup guide](README.md) covers provider approval, estimated costs, migration and Vercel settings. The complete key list is in [environment.example](environment.example). Configure the following values only in the appropriate server environment.

`META_WHATSAPP_ACCESS_TOKEN`, `META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_BUSINESS_ACCOUNT_ID`, `META_GRAPH_API_VERSION`, `META_WHATSAPP_AUTH_TEMPLATE`, `META_WHATSAPP_TEMPLATE_LANGUAGE`, `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`, `META_RPS`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_FROM_NAME`, `EMAIL_FROM_ADDRESS`, `ORGANISER_EMAIL`, `RESEND_RPS`, `OTP_HASH_SECRET`, `OTP_EXPIRY_SECONDS`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_COOLDOWN_SECONDS`, `OTP_MAX_REQUESTS_PER_HOUR`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `DATABASE_URL`, `SESSION_SECRET`, `APP_BASE_URL`, `FAIRY_EVENT_JSON`, `GOOGLE_SCRIPT_URL`, `BRIDGE_SECRET`, `FAMILY_KEY`, `GATE_PIN`, `VENUE_ADDRESS`, `VENUE_MAP`, `INVITE_EXPIRES_AT`, `WHATSAPP_VERIFICATION_ENABLED`, `EMAIL_VERIFICATION_ENABLED`, `ORGANISER_NOTIFICATIONS_ENABLED`

The update includes these files. The framework and dependency lockfile stayed unchanged.

- `environment.example`
- `README.md`
- `TESTING.md`
- `api/auth/resend-otp.js`
- `api/auth/send-otp.js`
- `api/auth/switch-channel.js`
- `api/auth/verify-otp.js`
- `api/sync.js`
- `api/webhooks/resend.js`
- `api/webhooks/whatsapp.js`
- `google/Code.gs`
- `google/adapter.gs`
- `scripts/check-connected.js`
- `scripts/check-meta.js`
- `scripts/dev.js`
- `scripts/load-postgres.js`
- `scripts/load.js`
- `scripts/migrate.js`
- `scripts/setup.js`
- `server/database.js`
- `server/delivery.js`
- `server/dispatch.js`
- `server/email.js`
- `server/handler.js`
- `server/notifications.js`
- `server/otp.js`
- `server/state.js`
- `server/webhooks.js`
- `src/app.js`
- `src/site.css`
- `test/build.test.js`
- `test/flows.test.js`
- `test/integrations.test.js`
- `vercel.json`
