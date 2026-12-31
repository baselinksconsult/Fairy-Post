# The Fairy Post

The family creates private letters with a name, party allowances and an optional guest email. Guests verify their email through Resend before replying. Node.js generates and verifies the codes. PostgreSQL records RSVPs and queues changes for the existing Google workbook and Form. Upstash Redis holds expiring verification proofs and IP counters.

**Release order** — Back up the event, configure the stores and providers, apply the database schema, update Apps Script, deploy to Vercel and test a private invitation. Use a separate event for connected tests. See [test results and phone checks](TESTING.md).

## Vendor check-in

Use `npm run dev` and open [registration](http://localhost:3000/vendors), the [planner register](http://localhost:3000/planner) or the [gate](http://localhost:3000/gate). The local planner key and gate PIN are in the ignored file `.local/dev.json`. Use synthetic names only. Vendor records live in memory, clear on restart and send no messages. The local gate accepts test scans outside event day. The registration cutoff still applies.

The company contact keeps the private management link and shares each personal pass separately. Both links use URL fragments. Public edits reset approval. Replacing a worker revokes their old pass. The planner can approve, suspend, add late names with a reason, resend email, download CSV and print the gate list. Check identity and wristband before admitting each vendor. Check out explicitly at departure. If the network fails, call the planner, record times on the controlled paper roster and reconcile before retrying.

- **Management links** expire when the contact name, phone or email changes. The new contact can receive the link by email or request it from the planner. Revoke or regenerate a management link in the planner register. Existing workers keep their passes.
- **Re-entry** requires a fresh planner authorization after checkout. Refresh the register, select the person and record the reason. Security scans again, verifies identity and confirms the wristband. Each authorization permits one return. A change in approval cancels unused authorizations.
- **Email status** shows provider acceptance, pending attempts or failure. The private sync timer retries temporary failures with the same message and provider key, up to five attempts in total. Check the inbox before manually resending. Revoking a management link cancels queued retries.

### Before live registration

1. Set a separate `PLANNER_KEY` of at least 8 characters. Letters, numbers and special characters are allowed in any combination. Empty and whitespace-only keys are rejected. Longer existing planner keys remain valid. This minimum applies only to the vendor planner. Supply the approved `VENDOR_RULES`, `EXPECTED_VENDORS` separated by `|` including Baselinks, and `VENDOR_DRIVER_INSTRUCTIONS`. Missing rules block submissions. Confirm the public HTTPS `APP_BASE_URL`, existing Resend sender, `SESSION_SECRET`, `GATE_PIN` and `BRIDGE_SECRET`. The vendor API uses `VENDOR_SCRIPT_URL` when supplied, otherwise `GOOGLE_SCRIPT_URL`.
2. Run `npm run check:email`, `npm run check:vendors` and `npm run build`. In the restricted Baselinks Apps Script project, confirm `BOOK_ID`, `BRIDGE_SECRET` and the environment's `SYNC_URL`. Keep the authenticated vendor dispatch in `google/Code.gs` before the export guard. Add `google/Vendors.gs` separately. Its sources are `server/vendor-state.js` and `google/vendor-adapter.gs`. Enable the advanced Sheets v4 service as `Sheets` and the corresponding Cloud API. Run `setupVendors` once as owner. Verify the Vendors and Vendor people tabs, restricted editor access and one hourly purge trigger. Avoid sorting or manually editing hidden data.
3. Test a new web app version on an isolated staging workbook with synthetic records. Verify guest sync, vendor writes, actual email receipt in a controlled inbox, phone cameras and print pagination. Confirm private distribution arrangements with Yomi. The vendor flow has no automated WhatsApp delivery. Use approved devices for exports and printing.
4. Public registration and edits close at noon WAT on 28 December 2026. Production gate access runs from midnight on 28 December until midnight on 29 December WAT. Change `VENDOR_CUTOFF`, `VENDOR_GATE_START` or `VENDOR_GATE_END` only with planner approval.
5. Verify the hourly purge after 3 January 2027 at 11 pm WAT and by 4 January. Only company names and check-in totals remain in the active tabs. Arrange separate deletion of paper, downloads, emails, backups and revision history with their owners.

## Email verification release check

The current guest interface uses email only. A family-supplied address on a new letter is fixed for verification. Without one, the guest supplies their address and it becomes the guest contact upon successful verification. Earlier unclaimed letters still allow guest entry. A pending code is tied to its address and browser. The server starts the ten-minute lifetime and sixty-second cooldown when it accepts a request. These timings are fixed for email. The configurable timing settings still apply to WhatsApp. A resend invalidates the previous challenge.

Run `npm run check:email` and `npm run check:vendors` in the environment being checked. Both checks run offline. Shell variables take priority, followed by `.env.local` and `.env` outside Vercel. Invalid configuration returns a nonzero result without displaying private values. Production Vercel builds run both checks against the deployment environment. A valid vendor gate window that has ended produces a build warning so post-event reports can ship. The standalone vendor readiness check still fails after closing time. Vendor gate access stays closed, and invalid dates still block deployment. A successful build alone cannot confirm delivery.

- **Sender** — Set RESEND_API_KEY, EMAIL_FROM_ADDRESS and EMAIL_FROM_NAME. Use the verified sender and the public HTTPS origin in APP_BASE_URL. Enable EMAIL_VERIFICATION_ENABLED and disable WHATSAPP_VERIFICATION_ENABLED for the email-only rollout.
- **Access** — Set FAMILY_KEY (at least 12 characters) and GATE_PIN (six digits). Generate independent random SESSION_SECRET, OTP_HASH_SECRET and BRIDGE_SECRET values of at least 32 characters each.
- **Storage** — Set DATABASE_URL for a PostgreSQL database with the project schema. Use the Upstash REST endpoint and read/write token for UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.
- **Event and sync** — Configure GOOGLE_SCRIPT_URL and the matching bridge secret in Apps Script. Set a future INVITE_EXPIRES_AT with timezone. VENUE_ADDRESS and a secure HTTPS VENUE_MAP are optional. When no location details are configured, the pass directs guests to contact the family. Set FAIRY_EVENT_JSON for personalised copy.
- **Optional services** — RESEND_WEBHOOK_SECRET is for signed delivery updates. Set ORGANISER_EMAIL for RSVP notifications or disable ORGANISER_NOTIFICATIONS_ENABLED if unused.

After deploying, register a private test inbox in the family dashboard. Confirm the masked recipient, delivery and sender, request a replacement after the countdown and verify with the latest code. Confirm that the invitation stays locked in another browser. Inspect Resend delivery events and test mobile and desktop inboxes. Keep all credentials and test codes out of source control.

## Private event configuration

Keep the child’s details, location and message text out of Git. For local development, save the following JSON structure in **.local/event.json**. This folder and the personalised thumbnail are excluded from Git and Vercel uploads.

~~~json
{"invitation":{"name":"","title":"","occasion":""},"directions":"","messages":[["",""]]}
~~~

Fill in the event text privately. Each message is a pair containing its heading and text. For a deployment, set **FAIRY_EVENT_JSON** in Vercel to the complete contents of that private file. Keep it server-side. The connected development server also accepts this value through .env.local. When FAIRY_EVENT_JSON is empty, the deployed site reads the optional private fp_invitation_settings row with id 1. Its body uses the same JSON structure and can include invitationLetter with a {link} placeholder. Event-specific letter text takes precedence over INVITATION_LETTER. A boolean showOnGuestLogin set to true displays only the invitation name, title and occasion on /guest until the invitation expires. Keep the address and map out of those fields. The server caches the event for one minute. Without a configuration, new checkouts use generic invitation copy and empty directions. Set the venue and map separately.

## Run locally

Use Node.js 24.x and the npm bundled with it. Open a terminal in the folder containing package.json and run these commands.

```sh
npm ci
npm run build
npm test
npm run test:load
npm run dev
```

On Windows, `npm.cmd` also works in PowerShell. `Start-Local.cmd` starts the same local test mode. If the NVM installation on this PC is missing from PATH, open PowerShell in the project folder and select an installed Node 24 version before running npm.

```powershell
$env:NVM_HOME = "$env:USERPROFILE\AppData\Local\Author Software\nvm"
$env:Path = "$env:NVM_HOME;$env:NVM_HOME\.nodejs;$env:Path"
nvm use 24
node -v
```

The dev command explicitly selects `--local-test`. It binds to the loopback interface. Only this mode uses local records and prints the random family key, six-digit PIN and four-digit verification codes in the server terminal. Use fictional entries. Credentials persist in `.local/dev.json` and local records in `.local/data.json`. Keep both private. A fresh folder starts empty. Keep the terminal open and press Ctrl+C to stop it. Restart after source changes.

| Page | Local URL | Production path |
| --- | --- | --- |
| Private notice | [Home](http://localhost:3000/) | `/` |
| Family Room | [Family](http://localhost:3000/family) | `/family` |
| Usher check-in | [Gate](http://localhost:3000/gate) | `/gate` |
| Personal envelope | Use the link created by Family | `/invite/<token>` |

Use the same hostname throughout a session. A link with localhost only works on that computer. Older `/#letter/<token>` links redirect to the new path on the same site. Old invitation records must be in the same storage account. There is no public directory of invitations.

## Shared registration

1. Sign in to **/family** and choose **Shared links**. Select the number of registrations (50 by default) and adult and child limits for each RSVP. Create the link once and copy that same link to the group.
2. Each guest enters their full name, email and mobile number, then verifies a four-digit email code. Phone numbers are collected for contact and duplicate checks. Only the email address is verified. Each email and phone must be unique across the guest list.
3. Successful verification uses one registration, including if the guest later declines. The guest goes straight to RSVP. The personal letter and QR pass belong to the verifying browser. Reopening the group link there restores their personal letter.
4. Anyone with a copy of an open group link can claim an available place, including recipients of forwards. Use **Close link** to stop new registrations permanently. Full or closed links still serve existing verified guests. For a restricted invitation, use **New letter** with a designated email.

The first family-created shared link adds the PostgreSQL table `fp_shared` if missing. Existing databases need CREATE permission in the application schema or the table provisioned from server/database.js. Only verified guests enter the normal guest list and Google sync. Drafts expire after ten minutes and are removed on subsequent activity or a sync run. Verification uses the existing email service, cooldown and rate limits. No additional environment variables are needed.

## Invitations and attendance

1. In **New letter**, enter the guest’s name and adult and child allowances. Leave **I have the guest’s email** on to enter their address. The guest sees a masked address and can request a code only there. Switch it off to clear the field and let the guest enter their own email. Create the letter.
2. Share the link privately. Whoever verifies first claims the invitation. The guest opens the envelope, accepts and requests a code. Guests entering their own email can correct a typo and request another code after the cooldown. Each address must be unique.
3. Paste or enter four digits to continue directly to RSVP. The same browser can resume a pending verification or reopen a verified invitation while its cookie is valid. Another browser cannot claim a verified letter. Have guests use one browser throughout. WhatsApp’s embedded browser may have different cookies.
4. Guests can request a new email code after the countdown. A confirmed reply opens the address, rotating pass and Wishing Well. If enabled, separate emails notify the organiser of confirmations, edits and declines.
5. **Reset access** retires the link, pass, pending code and browser access. Confirm the adult’s identity first. Share the new link privately. A replacement for an email-verified invitation requires the previously verified address. The guest ID and prior RSVP remain.
6. Use the gate PIN at **/gate**. Scan a live pass over HTTPS or find the family by number, name or phone. Admit only those present. A later arrival needs a fresh pass or manual lookup. Sign out of shared devices.

## Production storage and migration

The Vercel function uses a shared PostgreSQL database for guest state, the current challenge ID, admission and durable event and notification queues. This keeps a burst of guests from queuing behind a single spreadsheet lock. A change to a guest and its History entry commit together. The dashboard reads the database. Google Sheets and Forms receive durable, retriable copies. Editing them directly will not change invitations.

**Before upgrading an existing event**, back up the Google workbook, Apps Script and existing server variables. Stop writes to the old deployment during import. Keep the same SESSION_SECRET, event domain, BRIDGE_SECRET, family key and gate PIN. Old phone-only letters and verified browser bindings are retained. Unfinished codes must be requested again. Existing local development data remains in .local and is never automatically uploaded.

1. Run `npm run setup` once for a new event. It writes private random keys to `.env.local` and refuses to overwrite existing files. For an upgrade, add the missing entries from `environment.example` to the existing private file. Generate a separate OTP_HASH_SECRET of at least 32 random bytes, for example with a password manager.
2. Provision a private, backed-up PostgreSQL database in the deployment region. A managed PostgreSQL integration with a pooled TLS connection is suitable. Give the migration role permission to create tables and indexes. Set DATABASE_URL to the connection string with certificate verification enabled. Use separate databases for production and testing.
3. Run `npm run build`. In [Apps Script](https://script.google.com/home/start) use the existing project or create a standalone project. Update Code.gs with the complete `google/Code.gs`. Set `BRIDGE_SECRET` and `SYNC_URL` in Script Properties before running setup. The production sync URL is `https://fairypost.baselinksng.com/api/sync`. Staging must use its own HTTPS origin followed by `/api/sync`. Keep existing BOOK_ID and FORM_ID. TEAM_EMAIL is optional for private team notes. Run **setup** once and authorise access. It creates the workbook and linked Form for a new event and labels History columns G through V. Keep A through F and the Form question order intact. Custom columns in that range must be reconciled before setup. Earlier rows stay unchanged.
4. Guest sync uses a private Apps Script timer. Vendor operations and legacy exports require an authenticated web app deployment. Follow [the vendor instructions](#before-live-registration) and publish the updated script version. Set `GOOGLE_SCRIPT_URL` to the deployed HTTPS `/exec` endpoint. Use `VENDOR_SCRIPT_URL` only for a separate vendor endpoint.
5. For **existing Sheets data**, run `npm run migrate` from a secure machine with .env.local or, when absent, the Neon-linked .env file. It imports the latest guest snapshots and activity into an empty database in a transaction. The import rejects duplicate records or a populated database. Confirm guest totals, old links, wishes and gate counts before switching traffic. For **an existing PostgreSQL installation or a new event**, run `npm run migrate -- --fresh` once before sending traffic to this version. It adds the missing tables and indexes without importing or deleting guests. The command does not erase data.
6. Verify that BRIDGE_SECRET matches the Vercel environment selected by SYNC_URL. Run syncNow. Check the execution log for Site connected. Run installSync once to schedule syncNow every five minutes. Use one owner only. If you already run syncHistory and retryPending on timers, keep the pair or run stopSync under the previous owner before installing the new schedule. stopSync removes only that owner's connector timers. Each cycle stores up to 100 events, acknowledges rows after a successful write and retries up to 40 pending RSVP or wish entries.
7. Check Apps Script executions, pending delivery and provider dashboards. Verify that a controlled RSVP appears once in History and Forms and that a wish follows. During an outage the database retains unsynchronised entries. Run the triggers again after restoring service. The new sheet snapshots omit challenge data, invitation tokens and binding hashes. Back up PostgreSQL for recovery after migration. The one-time importer is for legacy sheets only.

## Upstash Redis

1. In the [Upstash console](https://console.upstash.com/), create a regional Redis database for each environment near the Vercel functions and PostgreSQL. Disable eviction.
2. Copy the HTTPS REST URL and write token into UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN. The server uses the [REST interface](https://upstash.com/docs/redis/features/restapi) for EVAL, SET with NX and PX, GET and DEL. Keep credentials server-side and disable request body logging.
3. OTP_HASH_SECRET and SESSION_SECRET must be different, random and stable across instances. Keep all staff and bridge secrets separate. Set OTP_EXPIRY_SECONDS to 600, OTP_MAX_ATTEMPTS to 5, OTP_RESEND_COOLDOWN_SECONDS to 60 and OTP_MAX_REQUESTS_PER_HOUR to 5. You can tighten these limits. Keep the ten-minute setting consistent with the approved template.
4. Every challenge uses a random opaque ID and a cryptographically random four-digit string. Redis stores a keyed SHA-256 digest bound to the invitation and challenge. A transaction locks the guest, checks browser, challenge ID, age, delivery, active channel and attempts, compares in constant time and either counts the failure or consumes the challenge and binds the browser. A superseded digest is unusable and expires automatically. Redis expiry or an outage never approves a code.
5. An atomic Redis counter limits sends to 30 and checks to 60 per IP in ten minutes. PostgreSQL also enforces IP, destination and rolling guest limits. The hourly budget covers both methods. Shared Wi-Fi can hit an IP limit. Monitor Redis usage, failures and TTLs.

## Direct Meta WhatsApp Cloud API

1. Register at [Meta for Developers](https://developers.facebook.com/) and create a business portfolio in [Business Suite](https://business.facebook.com/). Complete security, legal business verification and applicable app review. Create a business app with the WhatsApp use case, connect the portfolio and add WhatsApp. Follow [Meta’s onboarding steps](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started/).
2. Create or link the WhatsApp Business Account (WABA). Check account quality, restrictions, business verification and current messaging limits in WhatsApp Manager. Authentication access can require a verified business and a limit of at least 2,000 business-initiated recipients. Confirm actual entitlement before planning the event. This is a capacity tier. Do not send bulk traffic to unlock it. See [eligibility guidance](https://api.support.vonage.com/hc/en-us/articles/30129084631068-Guidelines-and-Eligibility-Criteria-for-Creating-a-WhatsApp-Authentication-Template). Keep WHATSAPP_VERIFICATION_ENABLED=false until approved.
3. Add a sender number you control. Follow Meta’s supported onboarding or migration flow, confirm ownership by SMS or call, get display name approval and [register the number](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration/) with the two-step PIN. Check that it is connected. Under WhatsApp API setup copy the **Phone Number ID** to META_WHATSAPP_PHONE_NUMBER_ID and the **WhatsApp Business Account ID** to META_WHATSAPP_BUSINESS_ACCOUNT_ID. Neither field takes the phone digits.
4. In business settings assign the app and WABA to a system user. Generate a token with whatsapp_business_messaging for delivery. Use whatsapp_business_management for authorised setup and checks. Store META_WHATSAPP_ACCESS_TOKEN privately, record its expiry and rotation owner, and set META_GRAPH_API_VERSION to a supported version from the app dashboard, including the leading v. Set META_APP_SECRET from app settings. Never use a temporary developer token in production.
5. In WhatsApp Manager create an **Authentication** template in the exact language needed. Enable the security recommendation, ten-minute expiration warning and **Copy code** button. Set message validity no longer than the OTP lifetime where offered. Submit for approval and confirm translation, category and active status. Set META_WHATSAPP_AUTH_TEMPLATE and META_WHATSAPP_TEMPLATE_LANGUAGE to the approved name and exact locale. Use the [template reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/upsert_message_templates/). Creation uses an OTP button of type COPY_CODE. Delivery sends the same code as a text parameter to the body and URL button at index 0 via the versioned phone ID messages endpoint. No free-form fallback.
6. Add a valid payment method for the correct WABA and check billing currency, limits and regional eligibility. Confirm that recipients consent to verification. With an authorised management token in a private local environment, run `node scripts/check-meta.js` for a read-only number and template preflight. Missing fields or permissions need manual confirmation. Check billing, copy behaviour and rendered warning separately.
7. Configure the HTTPS callback **/api/webhooks/whatsapp** in the app. Use a separately generated META_WHATSAPP_WEBHOOK_VERIFY_TOKEN. Subscribe the app to the WABA and the **messages** webhook field. Verify the GET challenge, then send a test event. POST requests require a valid HMAC of the untouched body using META_APP_SECRET and matching account and sender IDs. See [Meta webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/).
8. Enable WhatsApp in a test deployment, use a permitted recipient, request one code and check the message ID, delivered event, warning, copy button, expiry and successful reply. Test the alternative with a controlled failure. Only enable the live account after these checks.

## Resend and organiser Gmail

1. Create a [Resend](https://resend.com/) account. Add a domain or sending subdomain you own. Publish exactly the SPF, DKIM, return-path and other records shown for that domain. Avoid duplicate SPF records at the same host. Wait for verification. See [domain setup](https://resend.com/docs/dashboard/domains/introduction).
2. Generate a sending-only API key scoped to the verified domain. Store RESEND_API_KEY. Set EMAIL_FROM_NAME to The Fairy Post and EMAIL_FROM_ADDRESS to a sender on that domain. Set APP_BASE_URL to the final HTTPS origin without a path. The email loads the PNG monogram there. Confirm the image is public and the invitation remains private.
3. Set ORGANISER_EMAIL to the intended private Gmail inbox. Set EMAIL_VERIFICATION_ENABLED and ORGANISER_NOTIFICATIONS_ENABLED separately. Disabling guest email does not disable organiser notices. No Gmail password or Google mail access is needed.
4. In Webhooks create the HTTPS endpoint **/api/webhooks/resend**. Subscribe to email.sent, email.delivered, email.delivery_delayed, email.failed, email.bounced, email.complained and email.suppressed where offered. Copy the signing secret including the whsec_ prefix into RESEND_WEBHOOK_SECRET. The server verifies [raw signed events](https://resend.com/docs/webhooks/verify-webhooks-requests) and a five-minute timestamp window before parsing and deduplicating. Check a redelivery and an intentional signature failure in staging.
5. Test a consenting inbox and verify the code, reply, separate new RSVP message, edited RSVP and decline. Confirm counts and Lagos time. The dashboard link requires family sign-in. Messages omit invitation credentials, codes, child names and food notes. Check spam, bounces, complaints, suppressions and delayed callbacks. Provider acceptance, delivery to the recipient’s server and actual inbox placement are distinct.

## Vercel deployment

1. Use a private project with Node 24.x and framework **Other**. Set install to `npm ci`, build to `npm run build` and output to `dist`. Deploy the root including api, server, source, scripts, the lockfile and Google files. Keep .env.local, .local, logs, keys, dependencies and test data out of source control.
2. Configure all [environment names](environment.example) in the matching Vercel environment. Keep production, preview and local secrets, stores, provider test accounts and Google destinations separate. Use a numeric six-digit GATE_PIN and a long random FAMILY_KEY. Set INVITE_EXPIRES_AT with timezone. Add VENUE_ADDRESS and HTTPS VENUE_MAP when available. Confirm the event date before going live. Never expose credentials as public variables.
3. Configure the domain and APP_BASE_URL. Apply the database update before switching deployments. Deploy after environment changes. Check both public webhook callbacks, server-side signature validation and the authenticated sync trigger. Redirects or deployment protection must not intercept signed callbacks. Keep app pages and API on one origin. Redact invitation paths and request bodies in logs and analytics.
4. For a controlled provider test use a separate deployment with test credentials. `npm run connected` uses .env.local (or the Neon-linked .env if .env.local is absent), real services and loopback cookies. Public delivery callbacks and Google pulls require a reachable deployment connected to the same isolated test backend. Live sends may cost money. Production never uses terminal codes.
5. Complete the [physical-device checklist](TESTING.md). Monitor rejected requests, the oldest pending History row, queued and failed organiser notices, provider quota errors and acceptance. Roll back using a compatible build. Preserve new RSVPs during rollback.

## API and operations

The UI uses POST /api/fairy. These JSON endpoints share its implementation and HttpOnly browser cookie. Use the same cookie jar across requests.

| POST path | Required fields |
| --- | --- |
| /api/auth/send-otp | invitationToken, channel (email), email (only when the guest supplies it) |
| /api/auth/resend-otp | invitationToken, challengeId, channel |
| /api/auth/switch-channel | invitationToken, challengeId, channel (the other saved method) |
| /api/auth/verify-otp | invitationToken, challengeId, code (four-character string) |

A 202 means the challenge is queued. The response includes success, challengeId, channel, maskedDestination, expiresIn and resendAfter. Use the **open** action with the invitation token in the code field to refresh pending status. Only the initial email request accepts an address. Resends use the same recipient. Start a new request to change the email before verification. Browser access lasts up to 180 days, bounded by the event cutoff. Staff sessions last eight hours. Production cookies use Secure, HttpOnly and SameSite.

A [Vercel background task](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package) claims the pending row before provider work. A sync run can recover a recent unclaimed send. An interrupted or uncertain send times out after 45 seconds. Explicit throttling can be retried once. An ambiguous WhatsApp result is never resent automatically. Resend uses a stable [idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). Previously accepted messages can still fail.

The RSVP, event and limited organiser payload commit in one transaction before the HTTP response. A leased worker sends notices after the commit. Verification gets priority over organiser mail. Set RESEND_RPS and META_RPS below confirmed quotas including other applications sharing the same account. The sync worker retries delayed receipts and notifications. Temporary mail errors use exponential backoff and provider Retry-After. Check fp_notice for repeated failures. After eight failed tries or 23 hours the job stops to stay inside the provider’s 24-hour idempotency period. Check the provider before manual recovery.

## Cost estimate in USD

Planning snapshot for 17 December 2026. Assume Nigerian recipients, domestic authentication, one delivered code per person, half by WhatsApp and half by email, and one organiser email per guest. All activity fits into one day. No resends, edits, taxes, domain registration or paid hosting are included.

| Guests | WhatsApp sends | Emails including organiser | Meta | Resend for that month | Messaging total |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 50 | 150 | $0.34 | $20 | $20.34 |
| 500 | 250 | 750 | $1.68 | $20 | $21.68 |
| 1,000 | 500 | 1,500 | $3.35 | $20 | $23.35 |

[Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/) applies by recipient market and category. The [October 2026 USD rate card, Nigeria on page 4](https://r2.automationpartner.in/USD_META_PRICING.PDF#page=4) lists $0.0067 domestic authentication and $0.0750 authentication-international. The linked PDF is a mirrored copy. Verify the applicable tier in WhatsApp Manager. International billing can change the figures substantially.

[Resend pricing](https://resend.com/pricing) lists 100 daily and 3,000 monthly emails on Free. Spreading registrations over enough days could remove the $20 monthly Pro charge. Pro includes 50,000 emails. [API requests per second](https://resend.com/docs/api-reference/rate-limit) are separate from daily volume. At eight starts per second, 100 email requests need at least 12.4 seconds for the last start. Obtain sufficient capacity before targeting ten seconds for all 100, or issue invitations in waves.

[Upstash Free](https://upstash.com/pricing/redis) lists 500,000 commands per month and 250 MB. A simple verification uses two throttle scripts, a set, a read and a delete, plus internal commands and retries. Monitor usage. [Neon’s free allowance](https://neon.com/pricing) may cover the existing PostgreSQL database on a small event. Check storage, compute and backups. [Vercel](https://vercel.com/pricing) Hobby is for personal non-commercial use. For a commercial deployment budget for the applicable paid plan, starting around $20 monthly plus usage. Check Apps Script quotas and existing domain or Google Workspace charges before launch.
