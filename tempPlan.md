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
####   WHERE WE ARE (4 Dec)                                                 ####
####                                                                        ####
################################################################################
################################################################################

### Done this round (3-4 Dec, all merged into `master`)
- `conference-cap` (P2-15c): 182 overall conference places (`registration_settings.conference_capacity`, every ticket counts), the bundle sells the smaller of its own 56 and what's left of the 182, and a stop-all-sales switch (`sales_paused`), all set in Admin → Tickets and enforced in `create_pending_registration`. Also: the Stripe line item says no GST applies, and `receipt_email` is set on every Checkout Session so Stripe's own receipt goes out in live mode whatever the account setting.
- `registration-emails` (P2-19): every status change sends its emails (templates in `emailTemplates/`, delivery in `emailDelivery.server.ts`, logged in `email_log`, at most once each), with 3 quick tries, a daily Vercel cron retry, a Retry button in the attendee page's Emails section, and previews of every template at `/admin/emails`. The "pay the difference" link is emailed automatically.
- `ganz-receipts` (P2-19b): a GANZ "Tax Receipt" email for every payment (members on payment), and a separate one for a paid difference. Numbers `GANZ27-XXXXXXXX` (`-D` for a difference), shown on the attendee page.
- `admin-attendee-tools` (P2-24, P2-24b): "Edit name or email" for transfers (audited, payment untouched), resend the status email or the receipts, and "Download CSV" / "Copy emails" on the attendee list (current filters, every page).

### Decisions this round (3 Dec)
- Vercel is on **Hobby**: the email retry cron runs once a day (6am Brisbane), and only on Production (Vercel never runs crons on previews).
- The GANZ receipt is its own email, not part of the confirmation.
- A rejected membership gets "membership not verified" (refund on its way) and not "refund processed" as well.
- `ADMIN_ALERT_EMAIL` is a comma-separated list, set per Vercel environment.
- The 4 held workshop places stay unsold, with no code. If GANZ want entries for those people, decide how they're stored first (e.g. a complimentary flag that `registration_holds_place()` skips).

### My to-dos
- [ ] Run the migrations `20261206` (conference cap), `20261207` (emails), `20261208` (receipts) and `20261209` (attendee edit) on the live DB before the next `master` → `prod`.
- [ ] Vercel: `CRON_SECRET` in **Production** (any long random string), and `ADMIN_ALERT_EMAIL` per environment (comma-separated, no brackets or quotes): the client's inbox(es) in Production, whoever should get staging alerts in Preview. Redeploy after.
- [ ] Once on prod: make a test registration and check the emails in Gmail, Outlook and Apple Mail, and the spam folder.
- [ ] Show GANZ `/admin/emails` (every email, both receipts), and ask about receipt numbering, refunds (no credit note for now) and the purchase description wording. Defaults are in `GANZ_RECEIPT_DETAILS`.
- [ ] Tell Michelle the 182 cap and the stop-sales switch are in, and whether they're covered by the quote (not in the quoted scope, same as P2-15b).
- [ ] (Still) run `supabase/snippets/add_register_section.sql` on the live DB.
- [ ] Run the migration `20261210` (attendee summary, P2-24d) on the live DB before the next `master` → `prod`.
- [ ] (P2-25) Hosted Supabase: Authentication → Sign In / Providers → "Allow new users to sign up" **off**, anonymous sign-ins off. The one admin is created by `scripts/create-admin.mjs`, so nothing else should be able to sign up (local `config.toml` already has it off).
- [ ] (P2-25) Once on prod: `curl -i -X POST https://<real domain>/api/stripe/webhook -d '{}'` answers 400 and nothing shows in `stripe_events`.
- [ ] (P2-25) About 30 days after the conference ends: run `supabase/snippets/delete_private_details.sql` on the live DB (dietary and access answers). Confirm the timing with GANZ first, and that their privacy policy says so.
- [ ] (P2-28) Supabase Pro + backups: walkthrough under P2-28 below. Do it now, it was due around 7 Dec.

### Done in earlier rounds (PRs #41-#52)
- `ticket-pricing` (P2-10, P2-11): Admin Tickets editor saves the 8 prices and the current tier to the DB, and the public ticket cards read prices and places left from the DB.
- `register-page` (P2-12): the `/register` form. It's admin-only, unlinked and noindex until registration opens (P2-34).
- `register-followups`: the member route wording (pending until GANZ confirm, and what happens if the check fails), the registration terms made CMS-editable (new `register` section), and the shared-pool tests for the workshop places.
  - [ ] Still to do by me (if not done yet): run `supabase/snippets/add_register_section.sql` on the live DB.
- `stripe-webhook` (P2-16): signed webhook endpoint, every event recorded once in `stripe_events`.
- `stripe-checkout` (P2-15 + P2-17): `submitRegistration` creates the pending registration (`create_pending_registration`) and redirects to Stripe Checkout (card only); the webhook applies paid / expired / refunded through the status machine and the audit log.
- `payment-pages` (P2-18): `/register/success` and `/register/cancelled`, looked up by `public_ref`, with the "processing" refresh while the webhook lands.
- The admin attendee list and detail page (P2-20, P2-21), approve (P2-22), charge the difference (P2-23b), and reject with a refund (P2-23a).

### Still waiting on GANZ (each has a default in P2-03)
- Item 3: approval turnaround (default 2 business days).
- Item 13: the Join GANZ link (`JOIN_GANZ_URL` in `config.ts` currently points at the GANZ membership page). Plus the full privacy policy URL (set in the CMS on `/register`), and the accommodation question (item 15).
- Receipts: numbering, refunds, the purchase description (`GANZ_RECEIPT_DETAILS`).
- Item 1's "pay the full rate" read as paying the difference: confirm when convenient.

### Decided (defaults used)
- **Item 8 (29 Nov):** prices are GST-inclusive, and Stripe's receipt is the only document. No Stripe Tax and no Stripe invoices. All of this lives in `CHECKOUT_TAX` in `src/lib/registration/config.ts`, so if GANZ need tax invoices it's one change (`createInvoice: true`).
  - **Superseded (30 Nov, Tegan via Michelle):** GANZ is **not GST registered**, so no GST is charged and nothing should say "includes GST". `CHECKOUT_TAX.note` gets the no-GST wording in `conference-cap`. GANZ also send their own receipt as well as Stripe's (P2-19b, `ganz-receipts`). Still no Stripe Tax or Stripe invoices.
- **Payment methods:** card only (`allowed_payment_method_types: ['card']`, which still includes Apple Pay and Google Pay. API version `2026-11-18.endive` removed `payment_method_types` from Checkout). Every completed session is paid at once, so the three webhook events cover everything. It also doesn't depend on whatever GANZ's account defaults are (for example BECS Direct Debit for the shop).
- **Item 1 (Michelle, 30 Nov):** if a membership check fails, GANZ contact the registrant straight away and give them 24 hours to join GANZ (then approve) or pay the difference to the non-member price (P2-23b). A full refund is the fallback if they do neither (P2-23a). "Pay the full rate" is read as paying the $150 difference; confirm with GANZ when convenient. The difference is the non-member price **at the registration's own tier** (decided 1 Dec).
- **Env names:** one name per Vercel environment (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`): sandbox values in local and Preview, live values only in Production. If I ever keep a copy of the live key locally for reference, it gets `_PROD` on the end, and the code never reads that name.

### Open GANZ items → where they live (all in `src/lib/registration/config.ts`)
- Item 1 → `MEMBERSHIP_CHECK_FAILED_NOTE` (reworded 3 Dec to Michelle's answer: 24 hours to join or pay the difference, otherwise a refund), `MEMBERSHIP_FOLLOWUP_HOURS`.
- Item 3 → `APPROVAL_TURNAROUND` (2 business days, shown on the form and the success page).
- Item 8 → `CHECKOUT_TAX` (no-GST wording from `conference-cap`).
- Overall conference cap → `registration_settings.conference_capacity` (182, admin-editable), with the sanity max in `CONFERENCE_CAPACITY_MAX` (added in `conference-cap`).
- Stop-sales message for visitors → `SALES_PAUSED_MESSAGE` (added in `conference-cap`).
- Receipt details (name, ABN, address, contact, GST wording, numbering) → `GANZ_RECEIPT_DETAILS` (added in `ganz-receipts`).

### Stripe account rule
GANZ's Stripe account also runs their WooCommerce shop, so **don't change any account-wide settings**: branding, customer receipt emails, statement descriptor and payment-method defaults all stay as they are. Everything we need is set per Checkout Session in code. The webhook already ignores events that aren't ours (no `source: ganz-conference-2027` metadata, or a payment intent that isn't one of our registrations), and it stores no payloads.

### Client preview on prod (decided 30 Nov)
GANZ will test on **prod** (the real domain), behind admin-only access, paying with **Stripe test cards**. They won't test on staging. So until go-live (P2-34), Vercel Production runs on the **sandbox**:
- Vercel **Production**: `STRIPE_SECRET_KEY` = the same sandbox `rk_test_…`.
- In the sandbox dashboard, add **one** endpoint at `https://<real domain>/api/stripe/webhook` with the 3 events and API version `2026-11-18.endive`. Its signing secret → `STRIPE_WEBHOOK_SECRET` in Vercel **Production**. This replaces the staging endpoint, which isn't needed. Production usually has no Vercel login wall, so no bypass is needed.
- Local dev keeps using `stripe listen`.
- Code (done):
  - `getStripe()` allows a test key in production while `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = true` in `src/lib/stripe/server.ts`. P2-34 sets it to `false`. A live key is still refused outside production.
  - Every registration records whether it was made with a test key (`registrations.livemode`, from the key mode). Test registrations are labelled "TEST" in the admin and on the return pages, and deleted in one go at go-live.
- **At go-live (P2-34):** swap Vercel Production to the live restricted key (Checkout Sessions: Write, PaymentIntents: Read, **Refunds: Write**), add the same endpoint in the live account and use its secret, set `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = false`, remove the admin-only gate on `/register` (`requireAdmin` on the page, the admin check in `submitRegistration`, `/register` in `PROTECTED_PATH_PREFIXES`), and delete the test data (`delete from registrations where not livemode;`, which cascades to private details, audit and email log; plus `delete from stripe_events where not livemode;`).
- Emails (P2-19, done): prod sends through the PROD Resend key, so test registrations email whatever address GANZ type in, with `[TEST]` in the subject and a banner. Go-live's test-data delete also removes their `email_log` rows (cascade).
- Stripe test mode never sends its own receipts; live mode will (`receipt_email` on each session).

Env summary (before go-live, Production uses the sandbox values too; see above):

| Variable | `.env.local` | Vercel Preview | Vercel Production |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | sandbox `rk_test_…` | sandbox `rk_test_…` | live `rk_live_…` (at go-live) |
| `STRIPE_WEBHOOK_SECRET` | from `stripe listen` | from the staging endpoint | from the live endpoint (at go-live) |
| `ADMIN_ALERT_EMAIL` | me | whoever gets staging alerts | the client's inbox(es) |
| `CRON_SECRET` | not needed | not needed (no crons on previews) | long random string |

### Carry forward to later cards (from the P2-15b / P2-20 round)
- The workshop cap is admin-editable in Admin → Tickets through `save_workshop_capacity` (audit rows go in `pricing_audit_log`). It can't go below the places already taken, and has a sanity max (`WORKSHOP_CAPACITY_MAX` in `config.ts`, mirrored in SQL). It's 56 as of the migration. Earlier "27" / "venue holds 30" references on other cards (P2-15a, P2-05, P2-03, the Waiting on GANZ card) are out of date.
- Test registrations on prod count towards the public places left until go-live deletes them. Known, no code change.
- The attendee list (`/admin/attendees`) never selects `registration_private_details`; the per-attendee detail view (P2-21) is where dietary/access answers get shown.
- The sidebar's awaiting-verification count is loaded in the admin layout, which doesn't re-render on client navigation, so admin actions that change a status (P2-21 approve/reject/cancel) must `revalidatePath("/admin", "layout")`.

### Carry forward (from the P2-15c / P2-19 / P2-24 round)
- **Emails for new features:** a status change asks through `queueStatusEmails` (sends in `after()`, tests mock `after` from `next/server`). A new template means an enum migration, `npm run db:types`, the tuple, label and recipient in `emails.ts`, a render function in `emailTemplates/templates.ts`, and a sample in `previews.ts`. Never put private details in an email.
- **A cancellation (if it ever gets a card)** sends nothing automatically yet (`EMAILS_ON_ENTER.cancelled` is empty).
- **Email images** (logo, Campton) load from the site's origin, so they only show from prod, not the protected staging preview.
- **Rare double email:** if Stripe's refund webhook lands before a rejection is saved, the person can get both "refund processed" and "not verified". Both are still accurate; it's documented, not fixed.
- **Receipt numbers** come from `public_ref`. If GANZ want their own sequence, the number lives in `receiptNumber()` (`receipt.ts`) and `GANZ_RECEIPT_DETAILS`.
- **Local DB:** this round's migrations were applied with `npx supabase migration up --local` (no reset). A `supabase db reset` would check them from scratch, but it logs me out and the local admin has to be recreated.
- **The admin dashboard** now has: Tickets (prices, two caps, stop-sales switch), Attendees (list with CSV / copy emails; detail page with membership actions, edit attendee, Emails section with resend / retry), and Emails (previews).

### Carry forward (from the P2-24e / P2-25 / P2-26 round, filled in as it lands)
- **CI** (`.github/workflows/ci.yml`, from `tests-and-ci`): every push and PR to `master` / `prod` runs lint, a typecheck, `test:run`, and `test:db` against a Supabase stack started in Actions (throwaway admin, no repo secrets). `test:email` stays local-only. So a new migration has to come with a fresh `npm run db:types`, or CI fails.
- **Logs** carry ids, never emails, names or whole error objects (PostgREST `details` can hold row values). Log errors with `describeError` (`src/lib/errors.ts`), never `console.error(error)`; `tests/log-hygiene.test.ts` checks.
- **Secrets:** any file that reads a secret env var starts with `import "server-only"`; `tests/server-secrets.test.ts` fails otherwise.
- **Admin pages:** the admin layout and every admin page use `requireAdmin` (not `requireUser`); `tests/admin-access.test.ts` fails for a new page without it.
- **RLS tests:** every table is covered for anon, non-admin and admin in `tests/db`. A new table gets its own checks there.
- **try/catch around cookies in a render:** call `unstable_rethrow(error)` (`next/navigation`) first in the catch, or Next's "dynamic page" and `notFound`/`redirect` signals get swallowed (see `getPricing`).
- **Retention:** dietary and access answers are deleted after the conference with `supabase/snippets/delete_private_details.sql` (one delete; receipts, audit and email log stay). The admin pages already show "deleted" for a missing private row.
- **Go-live (P2-34) gets one more check:** Vercel Preview has only test keys and Production only live keys (Stripe and Resend). `getStripe()` already refuses a live key outside Production.
- **Pronouns:** the form's "Prefer not to say" is a form-only value (`PRONOUN_PREFER_NOT_TO_SAY`), never stored. It and "no answer" both save `null`.



################################################################################
################################################################################
####                                                                        ####
####   p2-24e: Optional pronouns                                            ####
####   p2-25: Security and privacy pass on the payment + admin code         ####
####   p2-26: Unit tests - status rules, webhook handlers, refunds          ####
####   p2-28: Supabase paid plan + backups before real payments             ####
####                                                                        ####
################################################################################
################################################################################

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.
Do not make the branches, isntead just inform what branch to switch to after a PR, then await confirmation that PR has been merged, moved back to master, pulled and switched to new branch. don't need to confirm all that, just ask if ready to move on
The tasks this time are kind of written a while ago, not all need to be done as they say, I think many tests and ways of testing have been updated. The point of all this is more a security and testing round to check everything implemented so far is secure. After this we move to turning off all the "registration opening soon" and flip to live keys.

### Round plan (8 Dec)
Answers: CI runs **all** the tests (lint, unit, and the DB tests on a Supabase stack in Actions; `test:email` stays local). Retention is a SQL snippet I run about 30 days after the conference. Pronouns: "Prefer not to say" and a blank answer both save `null`, no migration.

Branches, in order. For each: work, commit plan + PR text, merge into `master`, then switch to the next one.
1. `optional-pronouns`: P2-24e
2. `security-pass`: P2-25
3. `tests-and-ci`: P2-26 (CI runs on its own PR, since it triggers on `pull_request`)
4. P2-28: no branch, dashboard walkthrough below. Can happen any time, ideally now.

Each branch is checked with `npm run lint`, `npm run test:run`, `npm run test:db` and `npm run build`.

### p2-24e: Optional pronouns
instead of the only way to to give a blank answer with pronouns in registration currently being picking other and leaving the text box blank. lets just untick "prefer not to say" from the start (it is that by default). 
Also, if the currently selected option is clicked again it should deselect it. (yes this makes 2 ways to give no answer, thats fine)

#### Plan (branch `optional-pronouns`) *(done 8 Dec)*
- [x] `options.ts`: `PRONOUN_PREFER_NOT_TO_SAY = "prefer_not_to_say"`, a form-only value, never stored.
- [x] `RegistrationForm.tsx`: "Prefer not to say" gets that value, so nothing starts checked (`pronounsChoice: ""` = nothing picked). Each radio gets an `onClick` that clears the choice when it's already the selected one (`onChange` doesn't fire for an already-checked radio, so they don't clash).
- [x] `formData.ts` (`pronounsValue`): the option if one is picked, the typed text only for Other, otherwise `""` (then `null` from the schema).
- [x] Tests: `registration-form.test.tsx` (nothing checked at start, clicking the checked one unchecks it and hides Other's box, prefer-not submits blank), `registration-form-data.test.ts` (prefer-not with leftover text → `""`).
- No change to the summary SQL, the CSV or the badge.

### p2-25: Security and privacy pass on the payment + admin code
Goal: check that nothing in Phase 2 can leak data or be tampered with. The existing "9. Pre-launch hardening & free-tier check" card covers the general Supabase audit; this one is specific to Phase 2.

Tasks

Re-run the RLS test matrix with the publishable key on every new table: anon can't read or write registrations, a logged-in non-admin can't either, admin can read

Confirm the Stripe secret key, webhook secret and Supabase secret key only appear in server-only code (search the client bundle and imports for them)

Forged webhook test: a request with a bad or missing signature must return 400 and change nothing

Price tampering test: edit the amount or ticket option in the browser, and confirm the server charges the database price

Every admin page and server action checks is_admin() on the server

Rate limiting and spam protection work on the registration submit

No personal data or keys in logs

Dietary and accessibility answers are readable only by admins. Decide a retention and deletion plan for after the conference and make sure GANZ's privacy policy covers it

Environment audit: Preview has test keys only, Production has live keys only (once P2-32 is done)

#### Checked against the code (8 Dec)
- *(done)* Forged webhook: no signature, the wrong secret or a changed body → 400, nothing written before the check (`tests/stripe-webhook.test.ts`). Live check on prod is in My to-dos.
- *(done)* Price tampering: the form schema is strict with no amount field, the price comes from `ticket_prices` inside `create_pending_registration`, and Checkout charges the DB's `price_cents` (`register-access.test.ts` "never takes a price from the browser", `registration-schema.test.ts`, `tests/db/registrations.db.test.ts`).
- *(done)* Rate limit + honeypot on submit: Postgres-backed, 5 per 10 min per hashed IP, fails closed (`register-access.test.ts`, `tests/db/rate-limits.db.test.ts`). Vercel overwrites `x-forwarded-for`, so the IP can't be spoofed (confirmed in their docs).
- *(done)* Every server action and the CSV export route checks for admin. RLS tests exist for every registration table (anon, non-admin, admin).
- *(moved)* Environment audit → P2-34 go-live list (Production is on the sandbox until then on purpose).

#### Plan (branch `security-pass`) *(done 8 Dec)*
- [x] `src/app/admin/page.tsx` used `requireUser` only → `requireAdmin`. The admin layout → `requireAdmin` too. `tests/admin-access.test.ts`: a non-admin gets a 404 before anything loads, and every admin page/layout/route is checked for its guard.
- [x] `src/lib/email.ts` → `import "server-only"`.
- [x] `tests/server-secrets.test.ts`: every file mentioning a secret env var is `server-only` (or a route handler), and no `"use client"` file reaches a `server-only` file. Bundle search after `npm run build`: no secret names and no key-shaped strings in `.next/static`.
- [x] Logs: admin emails → user ids. New `describeError` in `src/lib/errors.ts` (moved from `checkout.server.ts`): Stripe → type/code/param/status/request id, DB/Auth → code/message (never `details`/`hint`), other errors → name/message. Used by `handleError` and every log that passed a whole error or `JSON.stringify(error)`. The attendee list/export log only the code (a parse error could repeat the search text). `tests/log-hygiene.test.ts` keeps it that way.
- [x] RLS: `tests/db/cms.db.test.ts` (12 tests, all three roles plus the bucket). Non-admin added for `registration_transitions` and the fulfilment RPCs, anon for `membership_difference_payments`.
- [x] Retention: `supabase/snippets/delete_private_details.sql`. **Changed from the plan:** I left the code fallback privacy statement alone. It's Michelle's wording, and the live text is the CMS `register` row (seeded, and on prod once `add_register_section.sql` runs), so the fallback never shows. The deletion sentence belongs in the CMS once GANZ approve it (to-do below).
- [x] Vercel overwrites `x-forwarded-for` and doesn't forward external IPs ("to prevent IP spoofing", Vercel request-headers docs), so the rate limit's IP can't be spoofed. No change.
- [x] The build logged `[getPricing] couldn't load pricing (... Dynamic server usage ...)`: `getPricing`'s try/catch caught Next's "this page reads cookies, so it's dynamic" signal while prerendering. `unstable_rethrow` now goes first in the catch blocks that read cookies during a render (`getPricing`, `getAwaitingVerificationCount`, `getCmsEditSession`). The build log is clean and `/` is still dynamic. `tests/pricing-query.test.ts` covers it.

#### For GANZ (P2-25)
- [ ] Ask GANZ to confirm: dietary and access answers are deleted about 30 days after the conference, and their privacy policy says so. Suggested sentence to add to the `/register` privacy statement in the CMS: "Dietary and accessibility details are deleted after the conference."

### p2-26: Unit tests - status rules, webhook handlers, refunds
Goal: the money and status logic is covered by fast tests that run in CI.

Tasks

Status transition rules: every allowed move passes and every disallowed move is blocked (including moving backwards on a late event)

Webhook handlers with mocked Stripe events: completed (member and non-member), duplicate event, expired, refunded, and amount mismatch

Refund logic: full refund and (if built) price-difference refund, amounts in cents

Email selection: the right template for each status change

Run vitest in the GitHub Actions workflow as well as locally

#### Checked against the code (8 Dec)
- *(done)* Status rules: all 192 `canTransition` moves are tested, and the DB tests check the SQL table matches `TRANSITIONS`.
- *(done, DB tests)* Webhook handlers: completed member and non-member, duplicate, expired, refunded, amount/currency/mode mismatch (`tests/db/stripe-fulfilment.db.test.ts`, `membership-difference.db.test.ts`), plus the mocked route tests.
- *(done, DB tests)* Refunds in cents: full, partial, partials adding up, too large, the difference charge kept separately. Reject → refund is unit-tested.
- *(was missing)* There was no `.github` folder, so no CI (added below).

#### Plan (branch `tests-and-ci`) *(done 8 Dec)*
- [x] `resolveTransition`: all 192 moves checked against hand-written answers (a `LATER` table worked out from the agreed machine, not from `TRANSITIONS`), plus the named late Stripe events (expiry after payment → flagged, payment after a refund → already done, payment after an abandoned checkout → flagged, and so on). `tests/registration-status.test.ts`.
- [x] Mocked webhook: a completed **member** payment goes to `awaiting_verification` and asks for `member_payment_received`, `payment_receipt` and the admin alert (`tests/stripe-webhook.test.ts`).
- [x] Emails: `EMAILS_ON_ENTER` pinned for every status. `tests/status-emails.test.ts` covers `queueStatusEmails` (every status, only after the response, skips). `tests/plan-status-emails.test.ts` covers `planStatusEmails` (no "refund processed" after a rejection; still sent if the check fails).
- [x] Non-admin and signed-out tests for `resendStatusEmail`, `resendReceipts`, `retryRegistrationEmail` (`admin-attendee-tools.test.ts`; the old `resendReceipts` one only covered signed out) and `saveTicketPricing`, `saveCapacity`, `setSalesPaused` (`tests/pricing-actions-access.test.ts`).
- [x] `.github/workflows/ci.yml`: job `unit` runs lint, `next typegen` + `tsc --noEmit` and `test:run`; job `db` runs `npx supabase start` (the CLI version from the lockfile, unused services skipped), writes `.env.local` from `supabase status -o env` with a throwaway admin, then `create-admin.mjs --dev` and `test:db`. No repo secrets. Checked first: `test:run` passes with `.env.local` moved aside, and the typecheck and env steps work locally.
- [x] CLAUDE.md's Testing note mentions CI.
- Refunds: nothing new needed. Already covered in cents by the DB tests (full, partial, partials adding up, too large, the difference charge separately), which now run in CI.

#### After the PR (me)
- [ ] Watch the first CI run on the `tests-and-ci` PR. The `db` job is the one that could need a tweak (Docker on the runner, Supabase start-up time).
- [ ] Optional: GitHub → Settings → Branches → protect `master` and `prod` with "Require status checks to pass" (both CI jobs), so a red run blocks the merge.

### p2-28: Supabase paid plan + backups before real payments
#### extra config
i know this is like another trello task but you can't really do any of it? if so, just walk me through it.
#### content
Goal: the database is safe and always-on once it holds real attendee and payment data.

Update 1 Dec (Michelle, 30 Nov evening): GANZ agreed to the upgrade and chose my option: I set up the paid plan under my own details, keep a record of what I pay, and add it to the final Phase 2 invoice as an expense (P2-36). GANZ's card details aren't needed.

Tasks

Upgrade the project off the free tier (about US$25 a month), so there is no inactivity pausing

Keep the receipts and a note of the dates, for the invoice expense line in P2-36

Confirm daily backups are on, and decide whether point-in-time recovery is worth adding

Review usage against the plan limits (database size, storage, API use)

Write down a backup / export plan, and test restoring once

Do it before go-live (around Mon 7 Dec): a busy first load of registrations can hit free-tier limits

Remember to move it back to the free plan after the conference (or after the first big rush) if GANZ want that

#### Walkthrough (no code, no branch)
1. **Upgrade:** Supabase dashboard → Organization settings → Billing → change the plan to **Pro** (US$25/month, which includes US$10 of compute credit and covers the Micro compute this project runs on).
   - The plan is per **organization**. If other projects are in the same org, move them out first, or they're billed compute too.
   - Leave the **spend cap on**.
   - Changing the plan doesn't restart the database.
2. **Receipts (for P2-36):** Billing → Invoices. Save each month's PDF in a P2-36 folder and note the start date.
3. **Backups:** Database → Backups should show daily backups (Pro keeps 7 days).
   - Point-in-time recovery: I'd skip it. It's about US$100/month extra and needs a bigger compute size, and a day's registrations can be rebuilt from Stripe and the email log.
4. **Usage:** Organization → Usage. Check database size (Pro includes 8 GB), egress, storage and monthly active users. A few hundred registrations is tiny next to those limits.
5. **Your own backup and a restore test:**
   - `npx supabase link`, then `npx supabase db dump --linked -f prod-schema.sql` and `npx supabase db dump --linked --data-only -f prod-data.sql` (asks for the DB password).
   - Keep the files encrypted and outside the repo, since they hold personal data. Delete them after the conference, with the retention delete.
   - Test the restore on the **local** stack only, never prod: load both files with `psql` into a fresh local DB, check the registration counts, then `supabase db reset` (this logs you out; recreate the local admin afterwards).
   - The Summary CSVs are the human-readable copy.
6. **After the conference:** downgrade to Free if GANZ want. Do it after the retention delete, because Free loses the backups and pauses when idle.
