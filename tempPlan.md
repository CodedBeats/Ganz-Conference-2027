# Plan/Prompt for plan

I'm just going to include everything in my trello cards I wrote out.

## extra context
i know this file has changed, but use all the context from before. i also understand the trello cards don't have perfect context of the project in code so fill in or ask where needed

## questions
feel free to ask me any questions, better to ask that it be missed, theres a lot here and lot to come so i won't be surpriesed if i miss something.

## this file
this is a large file, if the output is going to be too big and you want to split it into multiple plans (especially if they would go better in different git branches and we can safely commit, push and merge other chunks first), thats totally fine. but edit this document to split it up putting in like big obvious page breaks. even if that means reordering things a bit thats ok too, but don't loose any content (adding to it is ok).

## how to read the cards
- The cards are written as I wrote them in Trello (P2-xx numbers, "Needs first", "Goal", "Tasks", dated "Update" notes). Treat them as the plan, not as a description of the code. Check each task against the code first and mark what's already done (like the earlier "*(done ...)*" notes), so the plan only covers what's left.
- "P2-03 item N" means the numbered open questions on the P2-03 card (decisions with GANZ, each with a default). Use the default unless I say otherwise, and keep anything that depends on an unanswered item in one place so it's easy to change later.
- Names in the cards (Michelle, Zoë, Tegan) are the GANZ people the answers came from.



################################################################################
################################################################################
####                                                                        ####
####   WHERE WE ARE (28 Nov)                                                ####
####                                                                        ####
################################################################################
################################################################################

Done (Parts 1-3 of the previous plan; 1 and 2 are merged, 3 merges before this starts):
- `ticket-pricing`: Admin Tickets editor saves the 8 prices and the current tier to the DB, and the public ticket cards read prices and places left from the DB (P2-10, P2-11).
- `register-page`: the `/register` form (P2-12). It's admin-only, unlinked and noindex until registration opens (P2-34). Submitting is a **preview**: it checks the honeypot, the rate limit, the schema, the policy version and the price, then shows what would be charged and **saves nothing**.
- `register-followups`: the member route wording (pending until GANZ confirm, and what happens if the check fails), the registration terms made CMS-editable (new `register` section), and the shared-pool tests for the 27 workshop places.
  - Still to do by me: run `supabase/snippets/add_register_section.sql` on the live DB after merging.

Already built for the next step, but not wired to the form yet:
- `create_pending_registration` RPC (secret key only): decides the tier, the price snapshot and workshop capacity in one locked transaction, and returns the id, public ref, price, tier and `checkout_expires_at` (35 minutes). It raises `tier_changed`, `price_unavailable` or `sold_out`.
- The status machine (`status.ts`), audit log, email log tables, `stripe_events` table, and `STRIPE_SOURCE` / `CHECKOUT_SESSION_MINUTES` / `CHECKOUT_HOLD_GRACE_MINUTES` in `config.ts`.
- `CreateRegistrationResult` in `schema.ts` (the shape `submitRegistration` returns once it redirects to Stripe).

Still waiting on GANZ (each has a default in P2-03):
- Item 1: failed membership check, full refund or charge the difference (form wording is hedged for now).
- Item 3: approval turnaround (default 2 business days).
- Item 8: are prices GST-inclusive, and do attendees need tax invoices beyond a Stripe receipt? **This one blocks P2-15.**
- Item 13: the Join GANZ link. Plus the full privacy policy URL (now set in the CMS on `/register`), and the accommodation question (item 15).

### Decisions for this round (29 Nov)
- **Item 8 (default used):** prices are GST-inclusive, and Stripe's receipt is the only document. No Stripe Tax and no Stripe invoices. All of this lives in `CHECKOUT_TAX` in `src/lib/registration/config.ts`, so if GANZ need tax invoices it's one change (`createInvoice: true`).
- **Payment methods:** card only (`allowed_payment_method_types: ['card']`, which still includes Apple Pay and Google Pay. API version `2026-11-18.endive` removed `payment_method_types` from Checkout). Every completed session is paid at once, so the three planned webhook events cover everything. It also doesn't depend on whatever GANZ's account defaults are (for example BECS Direct Debit for the shop).
- **Env names:** one name per Vercel environment (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`): sandbox values in local and Preview, live values only in Production. If I ever keep a copy of the live key locally for reference, it gets `_PROD` on the end, and the code never reads that name.
- **Branches:** 3. `stripe-webhook` (P2-16), then `stripe-checkout` (P2-15 + P2-17), then `payment-pages` (P2-18). Each merges into `master` before the next one starts.

### Open GANZ items touched by this round (all in `src/lib/registration/config.ts`)
- Item 1 → `MEMBERSHIP_CHECK_FAILED_NOTE` (hedged wording, already in place).
- Item 3 → `APPROVAL_TURNAROUND` (2 business days, shown on the form and now on the success page too).
- Item 8 → `CHECKOUT_TAX` (new, see above).



################################################################################
################################################################################
####                                                                        ####
####   NEXT - 4 cards/tasks:                                                ####
####   P2-15 Create registration + Stripe Checkout Session                  ####
####   P2-16 Stripe webhook endpoint (signature check + idempotency)        ####
####   P2-17 Webhook fulfilment (paid, expired, refunded)                   ####
####   P2-18 Payment success and cancelled pages                            ####
####                                                                        ####
################################################################################
################################################################################

For this part, walk me through what envs I need and need to create from stripe. This stripe account is the same GANZ uses for their main website so don't reat it like a new account (yes i know we will be starting in a sandbox anyway, I'll create/use a sandbox that isn't in use elsewhere).

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.

Order (reordered from the card numbers so each branch can merge on its own):
1. **PART 1 - `stripe-webhook`**: P2-16
2. **PART 2 - `stripe-checkout`**: P2-15 + P2-17 (built and tested together: pay with 4242 → the webhook moves the registration)
3. **PART 3 - `payment-pages`**: P2-18

Between Part 2 and Part 3, the Stripe return URL 404s on staging. That's fine: `/register` is admin-only and staging runs on the sandbox.



################################################################################
################################################################################
####                                                                        ####
####   STRIPE SETUP - envs and what to create in Stripe                     ####
####                                                                        ####
################################################################################
################################################################################

GANZ's Stripe account also runs their WooCommerce shop, so **don't change any account-wide settings**: branding, customer receipt emails, statement descriptor and payment-method defaults all stay as they are. Everything we need is set per Checkout Session in code. The webhook already ignores events that aren't ours (no `source: ganz-conference-2027` metadata, or a payment intent that isn't one of our registrations), and it stores no payloads.

1. **Sandbox.** Create a new sandbox that nothing else uses (Dashboard → sandboxes). Do everything below inside it.
2. **API key: a restricted key, not the full secret key.** Developers → API keys → Create restricted key, with:
   - Checkout Sessions: **Write**
   - PaymentIntents: **Read** (used when a `charge.refunded` arrives for a payment we haven't matched yet)
   - everything else: None

   → `STRIPE_SECRET_KEY` (`rk_test_…`) in `.env.local` and in Vercel **Preview**.
   Later, for go-live: create the same restricted key in the live account (`rk_live_…`) → Vercel **Production** only. The code refuses a live key outside production, and a test key in production.
3. **Webhook signing secret: a different value in each place.**
   - **Local:** install the Stripe CLI, run `stripe login` (choose the sandbox), then
     `stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.expired,charge.refunded`
     It prints a `whsec_…` → `STRIPE_WEBHOOK_SECRET` in `.env.local`. It stays the same between runs on the same machine.
   - *(30 Nov: staging endpoint deferred. Testing is local only for now, with `stripe listen` as the local endpoint. Until this is set up, a payment made on the staging site stays `pending_payment`. Add it before GANZ test on staging, or at P2-34 at the latest.)*
   - **Staging (when GANZ test on staging):** Developers → Webhooks → Add endpoint:
     - URL: `https://<master branch URL>/api/stripe/webhook`
     - Events: `checkout.session.completed`, `checkout.session.expired`, `charge.refunded` only
     - **API version: `2026-11-18.endive`**, the one the installed `stripe` package (23.2.0) pins, also exported as `STRIPE_API_VERSION`. Don't leave it on the account default, since the shop may run on an older one.
     - Its signing secret → `STRIPE_WEBHOOK_SECRET` in Vercel **Preview**.
   - **Vercel Deployment Protection:** if Preview deployments need a Vercel login, Stripe gets a 401. Either create a "Protection Bypass for Automation" secret and add `?x-vercel-protection-bypass=<secret>` to the endpoint URL, or loosen protection for the staging branch.
   - **Production (go-live, P2-34):** the same endpoint on the real domain in the live account → `STRIPE_WEBHOOK_SECRET` in Vercel **Production**.
4. **Site URL: no new env.** The success and cancel URLs are built from Vercel's system variables: `VERCEL_PROJECT_PRODUCTION_URL` in production, `VERCEL_BRANCH_URL` in preview, and `http://localhost:3000` locally. Check that "Automatically expose System Environment Variables" is on in the Vercel project settings (it is by default).
5. **No publishable key needed.** We redirect to the Checkout Session's `url` and never load Stripe.js in the browser.
6. Test card: `4242 4242 4242 4242`, any future expiry, any CVC.

### Client preview on prod (decided 30 Nov)
GANZ will test on **prod** (the real domain), behind admin-only access, paying with **Stripe test cards**. They won't test on staging. So until go-live (P2-34), Vercel Production runs on the **sandbox**:
- Vercel **Production**: `STRIPE_SECRET_KEY` = the same sandbox `rk_test_…`.
- In the sandbox dashboard, add **one** endpoint at `https://<real domain>/api/stripe/webhook` with the 3 events and API version `2026-11-18.endive`. Its signing secret → `STRIPE_WEBHOOK_SECRET` in Vercel **Production**. This replaces the staging endpoint, which isn't needed. Production usually has no Vercel login wall, so no bypass is needed.
- Local dev keeps using `stripe listen`.
- Code (Part 2):
  - `getStripe()` currently refuses a test key in production. That becomes one go-live switch, `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = true` in `src/lib/stripe/server.ts`. P2-34 sets it to `false`. A live key is still refused outside production.
  - Every registration records whether it was made with a test key (`registrations.livemode`, from the key mode). Test registrations can then be labelled "TEST" in the admin and on the return pages, and deleted in one go at go-live.
- **At go-live (P2-34):** swap Vercel Production to the live restricted key, add the same endpoint in the live account and use its secret, set `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = false`, and delete the test data (`delete from registrations where not livemode;`, which cascades to private details, audit and email log; plus `delete from stripe_events where not livemode;`).
- Note for P2-19 (emails): prod sends through the PROD Resend key, so test registrations email whatever address GANZ type in. Mark the subject with `[TEST]` when `livemode` is false.

Env summary (before go-live, Production uses the sandbox values too; see above):

| Variable | `.env.local` | Vercel Preview | Vercel Production |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | sandbox `rk_test_…` | sandbox `rk_test_…` | live `rk_live_…` (at go-live) |
| `STRIPE_WEBHOOK_SECRET` | from `stripe listen` | from the staging endpoint | from the live endpoint (at go-live) |



################################################################################
################################################################################
####                                                                        ####
####   PART 1 - branch `stripe-webhook`                                     ####
####   P2-16 Stripe webhook endpoint                                        ####
####                                                                        ####
####   Branch from `master` (register-followups is merged, #41).            ####
####   Before starting: run add_register_section.sql on live.               ####
####                                                                        ####
################################################################################
################################################################################

## P2-16 Stripe webhook endpoint (signature check + idempotency)  
Goal: a secure endpoint where Stripe tells the site what happened. This is the source of truth for payments, not the browser redirect.

Tasks
Route handler at /api/stripe/webhook on the Node runtime
- *How:* `src/app/api/stripe/webhook/route.ts` with `export const runtime = "nodejs"`. Add `api/stripe` to the `src/proxy.ts` matcher's negative lookahead, so the webhook skips the Supabase session refresh.

Read the raw request body and verify the signature with STRIPE_WEBHOOK_SECRET. Bad signature returns 400 and does nothing
- *How:* `await request.text()` → `stripe.webhooks.constructEvent(body, signature, secret)`. The client lives in `src/lib/stripe/server.ts` (server-only, modelled on `src/lib/supabase/admin.ts`), and pins the SDK's API version and guards against a live key.

Idempotency: insert the Stripe event id into stripe_events first. If it already exists, return 200 and skip, so a repeated event never double-processes
- *(done: the `stripe_events` table, with the `evt_…` id as primary key and outcome / detail / attempts columns.)*
- *How:* in Part 1, ignored events are recorded with an insert that skips duplicates. In Part 2, the fulfilment RPCs insert the event row **in the same transaction** as the status change, so a crash part-way through rolls both back and Stripe's retry processes it properly. If the event row were committed on its own first, an event could be marked as seen and then never processed. An event recorded as `error` is retried and `attempts` goes up.

Return 2xx quickly. Log failures without logging personal data or keys
- *How:* logs carry only the event id, type, outcome and detail. An unexpected error records `error` and returns 500, so Stripe retries.

Dispatch stub per event type (handlers come in P2-17)
- *How:* `dispatchStripeEvent` in `src/lib/registration/webhook.server.ts`, plus pure, unit-tested extractors in the client-safe `src/lib/registration/webhook.ts`. *(done: `HANDLED_STRIPE_EVENTS`, `parseCheckoutMetadata` and `STRIPE_EVENT_OUTCOMES` in `stripe.ts`.)*

Local test with the Stripe CLI (stripe listen, stripe trigger checkout.session.completed)
- *How:* `stripe trigger` creates sessions without our metadata, so expect a 200 and an `ignored` row. Then `stripe events resend evt_…` → still one row, and a wrong secret → 400. Plus Vitest: `tests/stripe-webhook-route.test.ts` signs test payloads with `stripe.webhooks.generateTestHeaderString`.

In the Stripe dashboard (test mode) add a webhook endpoint for the staging URL on Vercel
- *How:* after merge, see STRIPE SETUP step 3.

Events to subscribe to: checkout.session.completed, checkout.session.expired, charge.refunded

### Part 1 verify
`npm run test:run`, `npm run lint`, `npm run build`, then the Stripe CLI checks above.
- *(done 30 Nov: 23 new tests in `tests/stripe-webhook.test.ts`, full suite, tsc, lint and build all pass. Stripe CLI checks are for me to run.)*
- Note: in Part 1 our own Checkout events are recorded as `ignored` with their session or charge id. Sandbox events from before Part 2 won't be reprocessed, which is fine.

### Part 1 commits (text only)
1. `feat(stripe): added the Stripe client with a live-key guard` - `package.json`, `package-lock.json`, `src/lib/stripe/server.ts`
2. `feat(stripe): added the signed webhook endpoint that records every event once` - `src/app/api/stripe/webhook/route.ts`, `src/lib/registration/webhook.ts`, `src/lib/registration/webhook.server.ts`, `src/proxy.ts`
3. `tests(stripe): covered signature checks, ignored events and duplicate deliveries` - `tests/stripe-webhook-route.test.ts`
4. `docs(stripe): noted the Stripe env vars and how to test the webhook locally` - `CLAUDE.md`, `tempPlan.md`

### Part 1 PR
**Title** Stripe webhook endpoint (P2-16)
**Summary** Adds the signed endpoint at /api/stripe/webhook. Every event is recorded once in `stripe_events`, and events from GANZ's shop are ignored without storing anything about them. The handlers are stubs until P2-17.
**New Infrastructure** The `stripe` package, plus `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (sandbox values in local and Preview).
**Tested** Vitest for bad signatures, ignored and duplicate events, and the live-key guard; the Stripe CLI for listen, trigger and resend.

**After merge:** add the staging endpoint in the sandbox dashboard and set both envs in Vercel Preview.



################################################################################
################################################################################
####                                                                        ####
####   PART 2 - branch `stripe-checkout`                                    ####
####   P2-15 Create registration + Stripe Checkout Session                  ####
####   P2-17 Webhook fulfilment (paid, expired, refunded)                   ####
####                                                                        ####
####   Branch from `master` after Part 1 merges.                            ####
####                                                                        ####
################################################################################
################################################################################

## P2-15: Create registration + Stripe Checkout Session

Goal: submitting the form creates a pending registration and sends the person to Stripe to pay.

Tasks
Server action or route: validate everything again server-side
- *(mostly done: `submitRegistration` in `src/app/register/actions.ts` already checks admin, honeypot, rate limit, schema and policy version.)*
- *How:* the rate limit now **fails closed** for real checkout (new option on `checkRateLimit`). The action returns `CreateRegistrationResult` instead of the preview.

Recompute the price on the server from `ticket_prices` and the current tier. Ignore any amount from the browser
- *(done: `create_pending_registration` picks the price from `ticket_prices` and the current tier, and the schema has no amount field.)*

Insert the registration as pending_payment with the price snapshot (cents, AUD)
- *(done: the same RPC, called through `createAdminClient()` with `toCreatePendingRegistrationArgs` and the server's policy sha256.)*

Create the Checkout Session: payment mode, AUD, price sent as dynamic price data with a clear line-item description, customer email, the registration id in metadata and as the client reference, an idempotency key, and a sensible expiry (for example 30 minutes)
- *How:* `buildCheckoutSessionParams` (client-safe and pure, in `src/lib/registration/checkout.ts`) sets:
  - `mode: payment` and card only
  - one `price_data` line in `aud` for the snapshot `price_cents`, with a product name like "GANZ Conference 2027 – Conference + pre-conference workshop" and a description with tier, audience, dates and `CHECKOUT_TAX.note`
  - `customer_email`
  - `client_reference_id` = the registration id
  - our metadata on both the session and `payment_intent_data`
  - `expires_at` = the RPC's `checkout_expires_at` (35 min, since Stripe's minimum is 30)
  - `locale: en-AU`
  - `invoice_creation` only if `CHECKOUT_TAX.createInvoice`

  The idempotency key is `checkout:<registration id>`. The session is created in `src/lib/registration/checkout.server.ts`.

Save the session id on the registration, then redirect to Stripe
- *How:* update `stripe_checkout_session_id` where the status is still `pending_payment` and no session is saved yet. The action returns `checkoutUrl`, and the form calls `window.location.assign`.

success and cancel URLs go to the pages built in P2-18 using an unguessable reference
- *(done: `registrations.public_ref`, 32 random hex characters, separate from the id.)*
- *How:* `/register/success?ref=<public_ref>` and `/register/cancelled?ref=<public_ref>`, on the origin from Vercel's system envs.

Guard against double-clicks creating two registrations or sessions
- *How:* both in the browser and on the server.
  - Browser: a synchronous submit lock on the form, plus a disabled button while it's pending or redirecting.
  - Server: a new `dedupe_key` (sha256 of the validated answers plus the policy hash). Under the RPC's existing settings-row lock, a matching `pending_payment` registration with more than 10 minutes of session left is returned instead of creating a new one. Its open Stripe session is reused, and Stripe's idempotency key covers a session create that's still in flight. The same thing handles "back button, submit again". Changed answers get a new registration, and the old one expires on its own.

If Stripe fails, show a friendly error and don't leave a confusing orphan record
- *How:* retry the create once with the same idempotency key. If it still fails, call `abandon_unstarted_checkout` (system → `abandoned`, audited, workshop place released), then show `payment_unavailable` ("We couldn't start the payment…").

Test with Stripe's test card 4242 4242 4242 4242

## P2-17 Webhook fulfilment (paid, expired, refunded)   
Goal: payment events update the registration correctly, even if events arrive twice or out of order.

Tasks
checkout.session.completed: confirm payment_status is paid and the amount matches the registration's price snapshot. Mark the registration paid, then non-member becomes confirmed and member becomes awaiting_verification. Store the payment intent id
- *(done: `statusAfterPayment` in `status.ts`. There's no stored `paid` status: "paid" means `paid_at` is set, alongside `stripe_payment_intent_id` and `amount_paid_cents`.)*
- *How:* the `apply_checkout_completed` RPC (one transaction) also checks the currency and that the session id matches the one we saved.

checkout.session.expired: mark abandoned
- *How:* `apply_checkout_expired` → `abandoned` with audit `checkout_abandoned`, which releases the workshop place at once.

charge.refunded: mark refunded and record the amount. This also keeps the site in sync when a refund is done from the Stripe dashboard instead of the admin
- *How:* `apply_charge_refunded`, looked up by payment intent.
  - A full refund → `refunded`.
  - A partial refund records the amount (the highest seen, in case events arrive out of order) and keeps the status, flagged `needs_review` / `partial_refund`. That may be the P2-03 item 1 "charge the difference" path.
  - A refund for a payment intent we don't know: check its metadata with Stripe. A shop refund → `ignored`. One of ours that isn't marked paid yet → `error` + 500, so Stripe retries after the completed event.

Enforce the transition table from P2-05 so a late or duplicate event can't move a registration backwards
- *(done in TS: `TRANSITIONS` / `resolveTransition`.)*
- *How:* a `registration_transitions` table seeded with exactly the same rows, plus a SQL `resolve_registration_transition` that mirrors `resolveTransition`. A DB test checks all 8×8×3 combinations against the TS version. Every status write is a compare-and-set.

Unknown registration id, or amount mismatch: log it and flag for manual review, don't silently pass
- *How:* outcome `needs_review` with detail `unknown_registration` / `amount_mismatch` / `currency_mismatch` / `session_mismatch` / `payment_not_paid` / `transition_not_allowed`. Nothing about the registration changes.

Leave clear hook points for sending emails (wired up in P2-19)
- *How:* `onStatusEntered(registrationId, status)` in `webhook.server.ts` reads `EMAILS_ON_ENTER[status]` and only logs until P2-19.

Test: replay the same event twice with the Stripe CLI and confirm only one change happens
- *How:* `stripe events resend evt_…`, plus DB tests in `tests/db/stripe-fulfilment.db.test.ts`.

### Part 2 additions for the client preview on prod (30 Nov)
- `src/lib/stripe/server.ts`: `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = true` lets a test key through in Vercel Production. Live keys stay refused outside production. Add it to the P2-34 list in `CLAUDE.md` with the other admin-only switches.
- Migration: `registrations.livemode boolean not null`. `create_pending_registration` takes `p_livemode`, which `checkout.server.ts` fills from the key mode. `apply_checkout_completed` checks that the event's livemode matches the registration's, and otherwise flags `needs_review` / `livemode_mismatch`.
- Tests: the guard with the switch on and off, and the livemode mismatch in the DB tests.

### Part 2 verify
- `npm run test:run`, `npm run test:db`, `npm run lint`, `npm run build`. `test:db` needs `supabase db reset` for the new migration: warn first, and re-run `create-admin.mjs --dev` after.
- With `stripe listen` running, submit `/register` as admin and pay with 4242:
  - a non-member → `confirmed`, a member → `awaiting_verification`, with audit and event rows
  - resend the event → no second change
  - refund it in the sandbox dashboard → `refunded`
  - `stripe checkout sessions expire cs_…` on another one → `abandoned`
  - a double-click → one registration
- *(done 30 Nov: 718 unit + 113 DB tests, tsc, lint and build pass. A real sandbox Checkout Session was created from `buildCheckoutSessionParams` and expired again. The manual 4242 checks are for me to run.)*
- Notes from building it:
  - Checkout no longer takes `payment_method_types` in this API version; it's `allowed_payment_method_types`.
  - The return pages (`/register/success`, `/register/cancelled`) 404 until Part 3.
  - Refunds of shop payments trigger one PaymentIntent read each (to check the metadata), which is why the restricted key needs PaymentIntents: Read.

### Part 2 commits (text only)
1. `feat(registration): added the checkout dedupe key, transition table and fulfilment functions` - `supabase/migrations/<ts>_checkout_and_fulfilment.sql`, `src/types/database.ts`
2. `feat(register): created the pending registration and sent the person to Stripe Checkout` - `src/lib/registration/config.ts`, `checkout.ts`, `checkout.server.ts`, `policy.ts`, `rateLimit.server.ts`, `src/app/register/actions.ts`
3. `feat(register): moved the form from the preview to the payment redirect` - `src/lib/registration/schema.ts`, `src/components/register/RegistrationForm.tsx`
4. `feat(stripe): handled paid, expired and refunded events with the status machine` - `src/lib/registration/webhook.ts`, `webhook.server.ts`, `stripe.ts`
5. `tests(register): covered checkout params, the redirect and double submits` - `tests/registration-checkout.test.ts`, `tests/stripe-webhook-events.test.ts`, `tests/registration-form.test.tsx`, `tests/register-access.test.ts`
6. `tests(stripe): covered fulfilment, replays and out-of-order events against the local DB` - `tests/db/stripe-fulfilment.db.test.ts`, `tests/db/registrations.db.test.ts`
7. `docs(register): noted the checkout and webhook flow` - `CLAUDE.md`, `tempPlan.md`

### Part 2 PR
**Title** Stripe Checkout and webhook fulfilment (P2-15, P2-17)
**Summary** Submitting `/register` (still admin-only) now saves a pending registration and sends the person to Stripe Checkout. The webhook confirms payments, abandons expired checkouts and records refunds through the status machine.
**New Infrastructure** A migration for the dedupe key, the transition table and the fulfilment functions. Run it on live after merging.
**Tested** Unit and local DB tests, plus a sandbox payment with 4242, a replayed event and a refund from the dashboard.



################################################################################
################################################################################
####                                                                        ####
####   PART 3 - branch `payment-pages`                                      ####
####   P2-18 Payment success and cancelled pages                            ####
####                                                                        ####
####   Branch from `master` after Part 2 merges.                            ####
####                                                                        ####
################################################################################
################################################################################

## P2-18 Payment success and cancelled pages  
Goal: what people see when they return from Stripe, always based on the database, never on the URL.

Tasks

Success page looks the registration up by an unguessable reference and shows its real status
- *(done: `public_ref`.)*
- *How:* `src/app/register/success/page.tsx`. `getRegistrationForReturnPage(ref)` in `queries.server.ts` checks the ref format before any query and uses the secret-key client.

The webhook can arrive a few seconds after the redirect, so show a "processing" state that refreshes itself until the status changes
- *How:* `PaymentStatusRefresher` (client) calls `router.refresh()` every 3s for up to about 90s, with an `aria-live` message. After that: "This is taking longer than usual. You'll get an email once payment is confirmed."

Different content for non-members (confirmed) and members (payment received, membership being verified, with the turnaround from P2-03 item 3)
- *How:* the pure `toReturnPageState` in `src/lib/registration/returnPage.ts` holds all the copy in one place. Member copy uses `APPROVAL_TURNAROUND.label`.

Cancelled page: "payment not completed", with a way to try again
- *How:* `src/app/register/cancelled/page.tsx` with "Try again" → `/register`. Re-entering the same answers gets the same open session back (the dedupe key).

Show only minimal personal data and make sure one person can't view another person's registration
- *How:* it selects only status, ticket, membership choice, tier, price and expiry, with no name, email or private details. An unknown ref and a malformed ref look the same. The pages are `noindex` with `referrer: no-referrer`, so the ref doesn't leak to other sites.

Match the site styling, check mobile
- *How:* the same shell as `/register` (Navbar, Footer, `section-block container-site`). I check mobile myself.

Note: while `/register` is admin-only, both pages are behind the proxy's `/register` prefix, with no `requireAdmin` of their own. P2-34 only needs to remove that prefix.

### Part 3 verify
`npm run test:run` (`tests/registration-return-page.test.tsx`), lint, build. Then a sandbox payment: "processing" flips to the right status, cancelling in Checkout shows the cancelled page, and an edited ref shows not found.
- *(done 30 Nov: 23 new tests, full suite, tsc, lint and build pass. The sandbox payment and mobile checks are for me to do.)*
- Notes from building it:
  - The lookup lives in `returnPage.server.ts` (secret key), not `queries.server.ts`, which uses the cookie client under RLS.
  - The cancelled page shows the real status too, so a payment completed in another tab still reads as confirmed there.
  - Test registrations (`livemode = false`) get a "Test registration" note for the client preview on prod.

### Part 3 commits (text only)
1. `feat(register): added the return-page lookup by public reference` - `src/lib/registration/queries.server.ts`, `src/lib/registration/returnPage.ts`
2. `feat(register): added the payment success and cancelled pages` - `src/app/register/success/page.tsx`, `src/app/register/cancelled/page.tsx`, `src/components/register/PaymentStatusRefresher.tsx`
3. `tests(register): covered the return-page states and the processing refresh` - `tests/registration-return-page.test.ts`, `tests/payment-status-refresher.test.tsx`
4. `docs(register): noted the return pages and what P2-34 must open up` - `CLAUDE.md`, `src/lib/supabase/middleware.ts`, `tempPlan.md`

### Part 3 PR
**Title** Payment success and cancelled pages (P2-18)
**Summary** The pages people land on after Stripe. They show the registration's real status from the database, wait for the webhook while payment is processing, and give members the membership-check turnaround.
**Tested** Unit tests for each status and the refresh, plus a sandbox payment and a cancellation.
