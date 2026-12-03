# CLAUDE.md
This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
@AGENTS.md

## Project
Marketing website + CMS for the GANZ (Gestalt Australia & New Zealand) 2027 Conference. Phase 1 (this repo): public marketing site and a CMS so the client can edit content (keynote presenters, committee, FAQs, registration pricing) without a developer. Phase 2 (registration/ticketing/admin dashboard) is out of scope for this repo.

Current state: freshly scaffolded (`create-next-app` + Tailwind + shadcn init, one commit for Supabase deps). `src/` currently only has `app/layout.tsx`, `app/page.tsx`, `app/globals.css`, `components/ui/button.tsx`, `lib/utils.ts` - the structure below is the intended shape per the README, not yet fully built out.

## Commands
```bash
npm run dev        # start dev server (http://localhost:3000)
npm run build      # production build
npm run lint       # ESLint
npm run docs       # generate TypeDoc reference into /docs from src/lib, src/app/api, src/hooks, src/types
npm run test       # Vitest, watch mode
npm run test:run   # Vitest, single run
npm run test:email # live Resend checks (opt-in, uses real API keys from .env.local)
npm run test:db    # RLS/grant/seed checks against the local Supabase stack (opt-in, tests/db)
npm run db:types   # regenerate src/types/database.ts from the local DB (formatted) - run after every migration
```

Single test file: `npm run test:run -- tests/registration-pricing.test.ts`.

`test:db` needs the local stack running (`npx supabase start`) plus `SUPABASE_*_DEV`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env.local`, and the local admin to exist (`node --env-file=.env.local scripts/create-admin.mjs --dev`, which has to be re-run after every `supabase db reset`). It also fails if `src/types/database.ts` is stale. The files run one at a time because they share the one local database, and `registrations.db.test.ts` deletes every local registration before each test.

## Architecture
- **Next.js 16, App Router, TypeScript.** Read the relevant guide under `node_modules/next/dist/docs/` before writing App Router code - see `AGENTS.md` for why (this Next.js version diverges from training data).
- **Styling:** Tailwind CSS v4 (config lives in `src/app/globals.css` via `@theme`, not a `tailwind.config.*` file - see `components.json` → `tailwind.config: ""`).
- **UI components:** shadcn/ui, `base-nova` style (Base UI primitives, not Radix). Generated components land in `src/components/ui`. Path aliases per `components.json`: `@/components`, `@/components/ui`, `@/lib`, `@/hooks`, utils at `@/lib/utils`.
- **Backend:** Supabase (Postgres, Auth, Storage). Client setup is intended to live at `src/lib/supabase/` (not yet created).
- **Registration (Phase 2):** `src/lib/registration/` (client-safe, no server-only imports). Every closed set (ticket option, audience, tier, ...) is an `as const` tuple in `options.ts` that mirrors a Postgres enum; `tests/registration-enums.test.ts` fails if they drift, so a new enum value means: migration → `npm run db:types` → tuple + label. Money is integer cents branded as `Cents` (`money.ts`). Prices only ever come from `ticket_prices` rows (`pricing.ts`); nothing accepts an amount from the client.
  - Closed sets live in `options.ts` (form answers), `status.ts`, `audit.ts`, `emails.ts` and `stripe.ts`; `schema.ts` is the zod form schema shared by client and server; `model.ts` maps rows to typed results and form input to RPC args.
  - **Status machine** (`status.ts`): 8 statuses, with no stored `paid` (payment moves `pending_payment` straight to `confirmed`/`awaiting_verification`; "paid" means `paid_at is not null`). Every status write is a compare-and-set on the current status, checked with `canTransition`/`resolveTransition`.
  - **Write paths:** anon and authenticated (including admins) can't write the registration tables at all; RLS only lets admins read them. Pending registrations are created only by the `create_pending_registration` RPC (secret key), which decides tier, price snapshot and workshop capacity in one transaction. Admin changes (approve, reject, cancel, correct details) must be `security definer` functions that check `is_admin()` and write the audit log, not raw updates.
  - **Attendee list (P2-20):** `/admin/attendees` (`requireAdmin`; `/admin/registrations` redirects there). Filters, search, sort and page all live in the URL (`parseAttendeeSearchParams` / `attendeesHref` in `attendees.ts`); the filter form is a `next/form` GET form. `attendees.server.ts` reads with the cookie client, so the admin RLS policy decides what comes back, and selects only `ATTENDEE_COLUMNS` (never private details). The search goes through `toSearchOrFilter`, which escapes LIKE wildcards and quotes the PostgREST value. The default view hides unpaid statuses. The sidebar's awaiting-verification badge is loaded in `src/app/admin/layout.tsx`, which doesn't re-render on client navigation, so admin actions that change a status must `revalidatePath("/admin", "layout")`.
  - **Attendee detail (P2-21):** `/admin/attendees/[id]` (`requireAdmin`, names in the list link there). `attendeeDetail.server.ts` reads with the cookie client: the registration (`ATTENDEE_DETAIL_COLUMNS`), its private details (the **only** admin view that shows them), the audit log as a timeline and any `needs_review` Stripe events. Display mapping is in `attendeeDetail.ts`; the page body is `AttendeeDetailView`, whose `actions` slot takes only the buttons that apply to the current status.
  - **Admin audit entries** go through the SQL helper `write_registration_audit` (migration `20261202090000`), called from inside the admin `security definer` functions so the entry is in the same transaction as the change. Nobody can execute it directly; it takes the admin's id from `auth.uid()`, and admin-typed text goes in the log's `reason` column.
  - **Admin actions (P2-22 onwards):** server actions live in `adminActions.ts` (`"use server"`), and their input schema, result type and `availableActions(status)` (which buttons show) live in `adminActions.shared.ts` (client-safe). Each one checks `isAdminUser`, calls its `security definer` RPC with the cookie client, calls `queueStatusEmails(id, status, "admin")` only when the RPC made the change, and always runs `revalidatePath("/admin", "layout")`. RPCs return `(applied, status)`: a registration that has already moved on comes back `applied = false` with nothing written, so double-clicks and stale pages are harmless. `RegistrationActions` (client) renders the buttons and keeps the last outcome note across the refresh. Approve: `approveMembership` → `approve_membership`, only from `awaiting_verification`.
  - **Paying the difference (P2-23b):** when GANZ can't find a membership, "Charge the difference" (`requestMembershipDifference`) makes a second Checkout Session for the non-member price at the registration's **own tier** minus what they paid (`membership_difference_quote`), lasting `DIFFERENCE_LINK_MINUTES` (just under Stripe's 24h max, which is also the person's deadline, `MEMBERSHIP_FOLLOWUP_HOURS`). It's recorded by `record_difference_checkout` in `membership_difference_payments` (one row per link, at most one `open`; admins read only). The link is emailed to the person (`membership_difference_requested`, one email per link via `email_log.difference_payment_id`), and GANZ can also copy it from the detail page. Its metadata has `purpose: "membership_difference"` (`parseCheckoutPurpose`; a missing purpose means a registration payment), so the webhook sends it to `apply_difference_completed` / `apply_difference_expired`. Paying converts the registration (`membership_choice` → `non_member`, `price_cents` → the full price, `amount_paid_cents` += the difference, `converted_to_non_member_at`, status `awaiting_verification` → `confirmed`, a Stripe-only transition), but only from `awaiting_verification`: a late payment is recorded on the link and the amount paid, and flagged `needs_review`. Approve and reject first close an open link (`closeOpenDifferenceLink` in `difference.server.ts`), and stop if Stripe says it was just paid. `apply_charge_refunded` matches either charge and keeps each one's running total (a link's on its row, the original's as the rest of `refunded_amount_cents`). Return URLs carry `&for=difference` (`isDifferenceReturn`).
  - **Reject and refund (P2-23a):** `rejectMembership` (only from `awaiting_verification`, optional reason ≤ `REJECT_REASON_MAX_LENGTH`) closes any open difference link, refunds what's left of the original payment with `stripe.refunds.create` (idempotency key `membership-refund:<id>`, `charge_already_refunded` counts as done), and only then calls `reject_membership`, which moves it to `rejected` and audits the reason and refund id. If Stripe refuses, nothing changes and no email is asked for. The `charge.refunded` webhook then moves it to `refunded`. If the webhook lands first, `reject_membership` still records the decision on the `refunded` registration. Until then the admin pages show "Refund processing" (`adminStatusLabel` / `isRefundProcessing` in `attendees.ts`).
  - **Editing the attendee (P2-24):** "Edit name or email" on the detail page (`EditAttendeeButton`, shown when `canEditAttendee(status)`, i.e. once paid) → `updateAttendeeDetails` → the `update_attendee_details` security definer RPC (migration `20261209090000`). It's for transfers on written request (GANZ keep the request) and typo fixes. It changes only `full_name` / `email` (same rules as the form: `personNameSchema`, `emailAddressSchema`), never the payment, price or the membership details GANZ checked, and audits `attendee_details_corrected` with only the changed fields plus the optional note. Nobody is emailed automatically.
  - **Resending (P2-24):** the Emails section's `ResendEmailButtons` → `resendStatusEmail` (the attendee templates for the current status, `resendableStatusEmails`, decided on the server) and `resendReceipts` (every receipt: the registration's plus one per paid difference). Both go through `resendEmails` in `emailDelivery.server.ts`, each as a new send (`manualEmailKey`, trigger `manual`, `requested_by` = the admin), to the attendee's current address, awaited so the button can say how it went.
  - **Export (P2-24b):** "Download CSV" (`/admin/attendees/export`, a route handler that checks `isAdminUser` itself and 404s otherwise) and "Copy emails" (`getAttendeeEmails`) under the attendee filters. Both use the list's filters and sort across every page (`selectAttendeesForExport`, which pages past PostgREST's 1000-row limit) and read only `ATTENDEE_EXPORT_COLUMNS` (`attendeeExport.ts`, never private details). The CSV has a BOM for Excel, a Test column, and `csvCell` guards against formula injection. The ticket filter gives Michelle's two MailChimp lists.
  - **Status emails (P2-19):** every status change (webhook or admin) asks for its emails through `queueStatusEmails` (`statusEmails.server.ts`, `EMAILS_ON_ENTER`), never directly; a new difference link asks through `queueDifferenceLinkEmail`. Both send in `after()`, so the webhook and the action answer first (tests mock `after` from `next/server`). `emailDelivery.server.ts` (secret-key client, since admins can't write `email_log`) loads and renders each email, inserts its `email_log` row under its idempotency key (`automaticEmailKey`; an existing key means it's already handled), claims the row by bumping `attempts`, and sends it with the row id as Resend's `Idempotency-Key`: up to `EMAIL_SEND_TRIES` quick tries for errors that might clear, then `sent` or `failed` (`last_error` holds Resend's status and code only, never the message). It never throws. Failed or stuck emails are retried by the daily cron (`/api/cron/emails`, `vercel.json`, `CRON_SECRET`, up to `EMAIL_MAX_ATTEMPTS`) or the Retry button in the attendee page's Emails section (`retryRegistrationEmail`). A refund after a rejected membership skips `refund_processed` (`planStatusEmails`). Wording is in `emailTemplates/templates.ts`, all built from `EmailBlock`s, so the HTML (`layout.ts`, inline-styled tables like GANZ's webinar receipt) and the plain text always match. Emails never use the private details. Test registrations get `[TEST]` and a banner. GANZ can see every template with sample data at `/admin/emails` (`previews.ts`).
  - **GANZ receipts (P2-19b):** every payment gets a `payment_receipt` email ("Tax Receipt", laid out like GANZ's webinar receipt, alongside Stripe's own) for that payment only. The registration payment's goes with `confirmed` / `awaiting_verification` (`EMAILS_ON_ENTER`, so members get it on payment). A paid difference skips that one and gets its own (`queueDifferenceReceiptEmail` → `deliverDifferenceReceipt`, keyed by link, `email_log.difference_payment_id`). `receipt.ts` works out each one: the registration's is the total paid minus paid difference links, at the member price if it converted. The receipt number is `receiptNumber()` (`GANZ27-` + the first 8 of `public_ref`, `-D` for a difference), which is also shown in the attendee page's Payment panel. Everything still to confirm with GANZ (GST wording, numbering) is in `GANZ_RECEIPT_DETAILS` (`config.ts`). Refunds get no credit note; "refund processed" is the record.
- **Sensitive answers** (dietary, access) are in `registration_private_details`; never join it into list queries, and never copy its values into `registration_audit_log` (see `auditSnapshot`).
  - **Server-only files** in `src/lib/registration/` end in `.server.ts` and start with `import "server-only"` (e.g. `queries.server.ts`); `actions.ts` is the `"use server"` file. Everything else there must stay client-safe.
  - **Prices:** Admin → Tickets (`src/components/admin/TicketsEditor.tsx`) saves through `saveTicketPricing` → the `save_ticket_pricing` RPC, which checks `is_admin()`, writes `pricing_audit_log` and never touches the capacity. The public ticket cards are CMS `stat_items` linked to a ticket by `ticket_option`/`audience` (set by migration/seed, not CMS-editable); their text is CMS-edited but their prices and availability come from `getPricing()` via `toTicketCardPricing`. There are no CMS price rows any more.
  - **Places and the stop-sales switch (P2-15b, P2-15c):** two caps in `registration_settings`, each changed only by its own RPC (the column grants stay revoked): `conference_capacity` (182, every ticket counts) via `save_conference_capacity`, and `workshop_capacity` (56, Conference + Workshop only) via `save_workshop_capacity`. Both are set in Admin → Tickets with `CapacityEditor` → `saveCapacity`; the RPCs check `is_admin()`, refuse anything below the places already taken (`registration_holds_place()`) or above the max (`CAPACITY_MAX` in `pricingForm.ts`, from `config.ts`, mirrored in the SQL), and audit into `pricing_audit_log`. The bundle's places left are the smaller of its own and the conference's (`placesLeft()` in `pricing.ts` mirrors `workshop_places_left()` / `conference_places_left()`; pages read the counts from `places_taken()`). `sales_paused` (`SalesSwitch` → `setSalesPaused` → `save_sales_paused`) stops every sale. `create_pending_registration` is the authority: under the settings lock it refuses `sales_paused` (before reusing an open checkout), then `conference_sold_out`, then the bundle's own `sold_out`. The cards and the form show the same states through `ticketAvailability()`.
  - **`/register`** (`src/app/register/`) is **admin-only** while GANZ test it (`requireAdmin` on the page, an admin check in `submitRegistration`, and `/register` in the proxy's `PROTECTED_PATH_PREFIXES`), noindex and unlinked. GANZ preview it on **prod with Stripe test cards**. At go-live (P2-34): remove those three, set `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = false` (`src/lib/stripe/server.ts`), swap Vercel Production to the live Stripe key (with the same permissions, including Refunds: Write) and endpoint secret, and delete the test data (`delete from registrations where not livemode;` then `delete from stripe_events where not livemode;`).
  - **Checkout (P2-15):** `submitRegistration` checks the honeypot, the rate limit (`checkRateLimit(..., { failOpen: false })`), the schema and the policy version (`getRegistrationPolicy`, a hash of the CMS terms), then `startCheckout` (`checkout.server.ts`). That calls `create_pending_registration` (price, tier, capacity, plus `livemode` from the key and a `dedupe_key`, so the same answers submitted twice reuse the open registration and its session), creates the Checkout Session from `buildCheckoutSessionParams` (`checkout.ts`, card only via `allowed_payment_method_types`, idempotency key `checkout:<id>`), saves the session id and returns its URL. If Stripe fails, the registration is abandoned (`abandon_unstarted_checkout`). Tax handling is P2-03 item 8 and lives only in `CHECKOUT_TAX` (`config.ts`). `RegistrationForm` takes the action (and `navigate`) as props, so it never imports server code and can be tested in jsdom.
  - **Return pages (P2-18):** `/register/success` and `/register/cancelled` (Stripe's success and cancel URLs, `?ref=<public_ref>`) both render `ReturnPageView`. It looks the registration up with the secret key by its reference (`returnPage.server.ts`, which selects only status, ticket, audience, tier, price, expiry and livemode, never personal details), and shows `toReturnPageState` (`returnPage.ts`, where all the wording lives). While the webhook hasn't landed it shows "processing", and `PaymentStatusRefresher` calls `router.refresh()` every 3s for up to 90s. Both pages are noindex and `no-referrer`. They have no admin check of their own; the proxy's `/register` prefix covers them until P2-34.
  - **Fulfilment (P2-17):** the webhook hands our events to `apply_checkout_completed` / `apply_checkout_expired` / `apply_charge_refunded`. Each one claims the event in `stripe_events`, checks it, moves the status through `registration_transitions` (exactly `TRANSITIONS`; `resolve_registration_transition` mirrors `resolveTransition`, and tests/db checks both) and writes the audit entry, all in one transaction. Mismatches are `needs_review` with a `STRIPE_EVENT_DETAILS` reason, never applied. When the status changes, the webhook asks for that status's emails (`queueStatusEmails`, see Status emails).
  - **Terms on `/register`** are all CMS text: the `policies` section items (same rows as `/policies`) plus the `register` section (privacy statement, agreement checkbox sentence, privacy policy link; field mapping in `policy.ts`), with code fallbacks while `register` is missing. `RegisterTerms` (server) renders them editable in place and is passed into `RegistrationForm` as `terms`. All of it, sentence and link included, goes into the policy hash.
- **Docs generation:** TypeDoc pulls from `/** */` comments in `src/lib`, `src/app/api`, `src/hooks`, `src/types` only. Use the doc-comment style shown in `devInfo.md` (`@remarks`, `@param`, `@returns`) for anything in those directories, since it's the only place they render into `/docs`.
- **Testing:** Vitest is the only test runner in use: unit tests live in `tests/` (`vite.config.mts`, jsdom environment). Playwright is configured (`playwright.config.ts`, `testDir: ./e2e`) and `e2e/` has a couple of old specs, but it's completely unused right now and there are no plans to use it yet. Don't write, run or update Playwright tests, and don't suggest them as verification - use Vitest.

## Environment variables
`.env.local` (gitignored):
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=          # live; scripts/create-admin.mjs and src/lib/supabase/admin.ts (server-only). Also needed in Vercel (Preview + Production)
SUPABASE_URL_DEV=             # local stack
SUPABASE_PUBLISHABLE_KEY_DEV=
SUPABASE_SECRET_KEY_DEV=
ADMIN_EMAIL=                  # the one admin login (no sign-ups)
ADMIN_PASSWORD=
NEXT_PUBLIC_FACEBOOK_APP_ID=  # optional, Messenger share option is hidden without it
RESEND_API_KEY_MAIN=          # send-only key, local dev + Vercel previews
RESEND_API_KEY_PROD=          # send-only key, Vercel Production only (VERCEL_ENV=production)
EMAIL_FROM=                   # "GANZ Conference 2027 <registration@ganzconference2027.com.au>" (verified domain)
EMAIL_REPLY_TO_MAIN=
EMAIL_REPLY_TO_PROD=
ADMIN_ALERT_EMAIL=            # optional, comma-separated inboxes for the new-registration alert (no brackets or quotes); unset = no alert. Different per Vercel environment
CRON_SECRET=                  # Vercel Production only (crons never run on previews): any long random string; Vercel Cron sends it to /api/cron/emails, which refuses every call without it
STRIPE_SECRET_KEY=            # restricted key (Checkout Sessions: Write, PaymentIntents: Read, Refunds: Write). Sandbox rk_test_ locally + Vercel Preview, live rk_live_ in Vercel Production only
STRIPE_WEBHOOK_SECRET=        # whsec_ - locally from `stripe listen`, on Vercel from that URL's endpoint in the Stripe dashboard
```
Stripe goes through `src/lib/stripe/server.ts`. GANZ's Stripe account is shared with their WooCommerce shop, so never change account-wide settings; everything is set per Checkout Session. `getStripe()` refuses a live key outside Vercel Production, and a test key in it once `ALLOW_TEST_PAYMENTS_IN_PRODUCTION` is switched off at go-live. It also returns the key's mode, which is saved on each registration as `livemode`. The SDK pins the API version (`STRIPE_API_VERSION`, currently `2026-11-18.endive`); every webhook endpoint in the dashboard must use that same version. A live key kept locally for reference gets a `_PROD` suffix, which the code never reads.

Webhook (`src/app/api/stripe/webhook/route.ts`, skipped by the proxy): signature check on the raw body, then `processStripeEvent` (`src/lib/registration/webhook.server.ts`) records each event once in `stripe_events` (an `error` row is retried). Test locally with `npm run dev` plus `stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.expired,charge.refunded`, then `stripe trigger checkout.session.completed`. The CLI must be on the same sandbox as `STRIPE_SECRET_KEY`, or the payments never reach it. Check with `stripe config --list`, change with `stripe reauth` + `stripe switch context`. Each sandbox prints its own `whsec_`.
`.env.development.local` (gitignored, `next dev` only, wins over `.env.local`) points dev at the local stack: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` **and `SUPABASE_SECRET_KEY`** (the local one). Without the last, the admin client sends the hosted key to the local stack and every server-side write fails with `42501 permission denied`.

Email goes through `src/lib/email.ts`, which picks the MAIN or PROD variables from `VERCEL_ENV`. `npm run test:email` runs live checks against Resend (sends to the `delivered@resend.dev` sandbox, including every rendered registration email; skipped in normal test runs). Images and fonts in the emails load from `siteOrigin()`, so they only show once that origin is publicly reachable (prod, not a protected preview).

## Coding Conventions
### React
- Avoid unnecessary `useEffect`; prefer derived state; memoize selectively
- Prefer early returns; avoid deeply nested JSX
- Keep components small and composable
- Prefer `setState((prev) => ({ ...prev, field: value }))` over `setState({ ...state, field: value })`, especially in async-sensitive flows
- Component Structure: functional components with explicit typing, named exports
- Page template: `const pageName = (props) => {}; export default pageName`
- Component template: `export const componentName = (props) => {}`

### TypeScript
- Prefer interfaces over `any`; use union types for finite options; avoid type assertions unless necessary; prefer inference when readable
- Strict typing throughout

### Naming
- Components: PascalCase. Functions: camelCase. Globals: UPPER_SNAKE_CASE.
- Boolean variables should read naturally: `isLoading`, `hasError`, `canSubmit`

### Styling
- Tailwind CSS, utility-first; avoid inline styles
- Class grouping: layout classes before color/visual classes
- Prefer reusable UI primitives

### Comments
- Explain intent/why, not implementation; remove dead code before finalizing
- Add more comments in more complex sections
- Functions in `/lib`, `/hooks`, and complex component handlers use TypeDoc-style `/** */` blocks (`@remarks` for rationale, `@param`/`@returns` only when non-obvious, `@see`/`{@link}` for cross-file coupling) - run `npm run docs` to generate a browsable reference

## Git
### Commit Format & Notes
commitType(topic): small description (in past-tense. e.g. "added xxx" instead of "add")
commit types: [`feat`, `fix`, `refactor`, `style`, `docs`, `tests`]
When a commit is requested, this does NOT mean to run the commit cmd. Instead, output in plain text with basically a plan. The plan should include each commit with its message and what files to commit for each commit (referencing the file in the text will help too).
Batch larger changes (>3 files at most changed) into multiple commits.
This applies no matter what triggered the commit request - a direct ask, a skill, or a subagent. Never actually run `git commit`, `git push`, `gh pr create`, or any other command that commits/pushes/opens a PR - text only, always. If a skill or subagent would otherwise take that action automatically, stop before the action and output the text instead.
Immediately after the commit plan text, in the same response, also output the Pull Request text (see format below) - don't wait for a separate request for it.

### Pull Request Format
Fixed header vocabulary, flexible per PR - include only the headers relevant to the change, skip the rest:
**Title** *Description*
**Summary** *Description*
**Problem** *Description*
**Fix** *Description*
**New Infrastructure** *Description*
**Tested** *Description*
e.g. a style/refactor PR might only need **Summary** + **Tested**; a bug fix might use **Problem** + **Fix** + **Tested**.
Keep PRs short and plain: a sentence or two (or a few short bullets) per header, written in plain English. Avoid walls of `code formatting` - only backtick something when it's a file, table or command the reader actually needs to find. No tables, no exhaustive per-column/per-row breakdowns; the diff covers the detail.

### Staging and Production
- Branch model: `master` is staging (feature branches merge here, auto-deploys to a persistent Vercel preview). `prod` is production (Vercel Production Branch, real domain) - ship via PR from `master` into `prod`.*.
