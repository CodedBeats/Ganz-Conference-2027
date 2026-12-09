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
####   WHERE WE ARE (8 Dec)                                                 ####
####                                                                        ####
################################################################################
################################################################################

### Done 8 Dec (all merged into `master`)
- `optional-pronouns` (P2-24e): the pronoun question starts with nothing picked, and clicking the picked choice again clears it. "Prefer not to say" and no answer both save `null`.
- `security-pass` (P2-25): the admin layout and main page need the admin role; the Resend config is server-only; logs carry ids and error codes only (`describeError`); RLS tests for the CMS tables and the files bucket; the post-conference delete snippet for dietary and access answers; the build no longer swallows Next's dynamic-page signal (`unstable_rethrow`). Already covered before: forged webhooks, price tampering, rate limit + honeypot, admin checks on every server action.
- `tests-and-ci` (P2-26): every status move checked against hand-written answers (late events included), a member's payment through the webhook, each status's emails pinned, non-admin tests on every admin action, and GitHub Actions CI (lint, typecheck, unit tests, DB tests on a Supabase stack it starts itself).

### Done 3-4 Dec (all merged into `master`)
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
- [x] Run the migrations `20261206` (conference cap), `20261207` (emails), `20261208` (receipts) and `20261209` (attendee edit) on the live DB before the next `master` → `prod`.
- [x] Vercel: `CRON_SECRET` in **Production** (any long random string), and `ADMIN_ALERT_EMAIL` per environment (comma-separated, no brackets or quotes): the client's inbox(es) in Production, whoever should get staging alerts in Preview. Redeploy after.
- [x] Once on prod: make a test registration and check the emails in Gmail, Outlook and Apple Mail, and the spam folder.
- [x] Show GANZ `/admin/emails` (every email, both receipts), and ask about receipt numbering, refunds (no credit note for now) and the purchase description wording. Defaults are in `GANZ_RECEIPT_DETAILS`.
- [x] Tell Michelle the 182 cap and the stop-sales switch are in, and whether they're covered by the quote (not in the quoted scope, same as P2-15b).
- [x] (Still) run `supabase/snippets/add_register_section.sql` on the live DB.
- [x] Run the migration `20261210` (attendee summary, P2-24d) on the live DB before the next `master` → `prod`.
- [ ] (P2-25) Hosted Supabase: Authentication → Sign In / Providers → "Allow new users to sign up" **off**, anonymous sign-ins off. The one admin is created by `scripts/create-admin.mjs`, so nothing else should be able to sign up (local `config.toml` already has it off).
- [ ] (P2-25) Once on prod: `curl -i -X POST https://<real domain>/api/stripe/webhook -d '{}'` answers 400 and nothing shows in `stripe_events`.
- [ ] (P2-25) About 30 days after the conference ends: run `supabase/snippets/delete_private_details.sql` on the live DB (dietary and access answers). Confirm the timing with GANZ first, and that their privacy policy says so.
- [ ] (P2-28) Supabase Pro + backups: walkthrough under P2-28 below. Do it now.
- [ ] (P2-26) Check the first CI runs went green (both jobs). If the `db` job ever fails on GitHub but not locally, it's usually Docker or Supabase start-up on the runner.
- [ ] (P2-26, optional) GitHub → Settings → Branches → protect `master` and `prod` with "Require status checks to pass" (both CI jobs), so a red run blocks the merge.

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
- Retention (P2-25): dietary and access answers deleted about 30 days after the conference, and their privacy policy saying so. Suggested sentence for the `/register` privacy statement in the CMS: "Dietary and accessibility details are deleted after the conference."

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

### Carry forward (from the P2-24e / P2-25 / P2-26 round)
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
####   p2-28: Supabase paid plan + backups before real payments             ####
####                                                                        ####
################################################################################
################################################################################

P2-24e, P2-25 and P2-26 are done and merged (summary in "Done 8 Dec" above; their leftover to-dos are in My to-dos and Still waiting on GANZ). P2-28 is dashboard work for me, no branch. Next round: opening registration and the live keys (GO-LIVE ROUND below).

### Supabase Paid Plan Walkthrough (no code, no branch)
1. **Upgrade:** Supabase dashboard → Organization settings → Billing → change the plan to **Pro** (US$25/month, which includes US$10 of compute credit and covers the Micro compute this project runs on).
   - The plan is per **organization**. If other projects are in the same org, move them out first, or they're billed compute too.
   - Leave the **spend cap on**.
   - Changing the plan doesn't restart the database.*done*
2. **Receipts (for P2-36):** Billing → Invoices. Save each month's PDF in a P2-36 folder and note the start date.*done*
3. **Backups:** Database → Backups should show daily backups (Pro keeps 7 days).
   - Point-in-time recovery: I'd skip it. It's about US$100/month extra and needs a bigger compute size, and a day's registrations can be rebuilt from Stripe and the email log.*done*
4. **Usage:** Organization → Usage. Check database size (Pro includes 8 GB), egress, storage and monthly active users. A few hundred registrations is tiny next to those limits.
5. **Your own backup and a restore test:**
   - `npx supabase link`, then `npx supabase db dump --linked -f prod-schema.sql` and `npx supabase db dump --linked --data-only -f prod-data.sql` (asks for the DB password).*done*
   - Keep the files encrypted and outside the repo, since they hold personal data. Delete them after the conference, with the retention delete.*done*
   - Test the restore on the **local** stack only, never prod: load both files with `psql` into a fresh local DB, check the registration counts, then `supabase db reset` (this logs you out; recreate the local admin afterwards).
   - The Summary CSVs are the human-readable copy.
6. **After the conference:** downgrade to Free if GANZ want. Do it after the retention delete, because Free loses the backups and pauses when idle.



################################################################################
################################################################################
####                                                                        ####
####   GO-LIVE ROUND: live keys, opening /register, deleting test data      ####
####   (P2-32 live keys, P2-34 go-live, plus the post-launch tidy-up)       ####
####                                                                        ####
################################################################################
################################################################################

How to use this: work through the phases in order with Claude, one task at a time. "Me" = done by me in a dashboard or terminal; "Claude" = code. Tick each box as it's done and add a dated note if anything differed. Phases A-D happen before the Zoom call; E is the Zoom call; F is after.

Why this order: the live key goes into Vercel **Production** first (phase B), while `/register` is still admin-only, so I can prove a real payment and a real refund work on prod with nobody else able to buy. Only then does the code that opens `/register` get built and tested on staging and locally with test keys (C, D). The Zoom call (E) is then just: delete the test data, deploy, flip the button.

Things that are true throughout:
- Live Stripe keys only ever go in Vercel **Production**. Never in `.env.local` (a live key there would also be refused by `getStripe()`), never in Preview. A copy kept locally for reference gets a `_PROD` suffix, which the code never reads.
- The tests don't need live keys: the unit tests use fake Stripe events and the DB tests use the local Supabase. Real-money checks happen once, by hand, in phase B.
- GANZ's Stripe account also runs their WooCommerce shop: **never change account-wide settings** (branding, receipts, statement descriptor, payment-method defaults). Check them, and raise anything wrong with GANZ.

### Phase A: decisions and prep (before anything else)
- [x] **A1 (me):** Confirm whether staging (Vercel Preview) and prod share one hosted Supabase project. I think they do. If so:
  - Test registrations made on staging land in the prod DB, count against prod's places, and are removed by the go-live delete (they're all `livemode = false`).
  - The stop-sales switch, prices and CMS text are shared: changing them on staging changes prod.
  - **The register button is CMS content** (Registrations section `subheading` = label, `excerpt` = link; `getRegisterCta` in `src/lib/content/site.ts`). Don't flip it until phase E, or prod visitors get sent to `/register` before prod has the code that opens it.
- [x] **A2 (me):** Confirm with GANZ that they've finished previewing on prod with test cards. Phase B swaps prod to the live key, after which test cards stop working there.
- [x] **A3 (me):** Book the go-live Zoom call with GANZ. Agree beforehand: the go-live date and time, which tier is current (early bird?), the final prices, both caps (182 / 56), and the button wording (e.g. "Register now").
- [x] **A4 (me):** Finish P2-28 (Supabase Pro + backups) and the leftover My to-dos that matter before real money: hosted Supabase sign-ups **off** and anonymous sign-ins off; CI green.
- [x] **A5 (me):** Any migrations merged since the last `master` → `prod` are run on the live DB (check `supabase/migrations` against what's applied: `npx supabase migration list --linked`).

### Phase B: live Stripe keys, then a real-money check on prod (admin walls still up)
- [x] **B1 (me) Check GANZ's Stripe branding, in live mode** (read only, don't change anything):
  - Settings → Business → Branding: logo, icon, brand colour and accent. These show on Checkout and Stripe's receipt.
  - Settings → Business → Public details: business name, support email, phone, website. These show on the receipt and Checkout.
  - Settings → Payments → Statement descriptor: what shows on the attendee's bank statement (e.g. "GESTALT AUS NZ"). It's shared with the shop, so it won't say "conference"; that's fine.
  - Settings → Emails → Customer emails → "Successful payments": doesn't matter either way, `receipt_email` on each session sends Stripe's receipt regardless.
  - Anything wrong → tell GANZ (it affects their shop too), don't change it.
- [x] **B2 (me) Create the live restricted key:** live mode → Developers → API keys → Create restricted key. Name it something like "GANZ Conference 2027 website". Permissions, and nothing else:
  - Checkout Sessions: **Write** (create, retrieve and expire sessions)
  - PaymentIntents: **Read** (the webhook looks up the payment)
  - Refunds: **Write** (reject → refund)
  - Copy the `rk_live_…` once (Stripe only shows it once). Keep it in a password manager.
- [x] **B3 (me) Create the live webhook endpoint:** live mode → Developers → Webhooks → Add endpoint.
  - URL: `https://<real domain>/api/stripe/webhook`
  - Events: `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`
  - API version: `2026-11-18.endive` (must match `STRIPE_API_VERSION`)
  - Copy its signing secret (`whsec_…`).
- [x] **B4 (me) Vercel Production env:** set `STRIPE_SECRET_KEY` = the `rk_live_…` and `STRIPE_WEBHOOK_SECRET` = the live `whsec_…`, **Production only**. Check Preview still has the sandbox `rk_test_…`. Redeploy Production (env changes need a redeploy).
- [x] **B5 (me) Disable the sandbox endpoint pointing at prod** (sandbox → Webhooks → the `https://<real domain>/…` endpoint → Disable). Prod no longer has its secret, so it would only fail and Stripe would email about it. Don't delete it yet, in case of a rollback.
- [x] **B6 (me) Real-money check on prod, as the admin** (only the admin can reach `/register`, so nobody else can buy):
  - **Done 2026-12-09, everything worked.**
  - [x] One ticket's current-tier prices set to member $1 / non-member $2 in Admin → Tickets (both changes are in `pricing_audit_log`). `ADMIN_ALERT_EMAIL` temporarily pointed at me.
  - [x] Paid as a **member** ($1) with my own card: Checkout showed GANZ's branding, the success page went "processing" → paid, and the attendee page showed it with no TEST badge.
  - [x] "Charge the difference" in the admin → paid the $1 link → it converted to non-member and confirmed, with its own difference receipt.
  - [x] Refunded both payments: the webhook moved it to `refunded`, Stripe sent its 2 refund receipts and the site sent 1 "refund processed". (Reject wasn't tested live, because a converted registration is already confirmed. It's covered by the tests and on staging in D2.)
  - [x] Every email arrived, from the website and from Stripe, with no `[TEST]`.
  - [x] Prices back to the real values, public cards checked.
  - [x] `ADMIN_ALERT_EMAIL` back to GANZ's two inboxes (comma-separated, no spaces), Production redeployed.
  - [x] No errors in prod's Vercel logs during the test.
  - [x] Forged-webhook `curl` → 400, nothing new in `stripe_events`.
- [x] **B7 (me):** Write down the public refs of these live test registrations. They're `livemode = true`, so the phase E delete won't remove them. Decide in E whether to delete them by id (my recommendation, since Stripe keeps the payment and refund record) or keep them.
- [ ] **B8 (me) Tell GANZ the real-money test passed** (before the Zoom call, so it's not news on the day). A short email to Michelle and Zoe:
  - What I did: on the live site, with real money and my own card, I bought a ticket as a member for $1, used "Charge the difference" from the admin to send myself the non-member top-up link, paid it ($1), and then refunded both payments. Prices were back to normal straight after.
  - What it proves: live payments, the membership top-up, refunds and every automatic email all work on the real site with their real Stripe account, before anyone else can buy.
  - Proof: screenshots of every email from the test, grouped so it's easy to follow: the website's own emails (payment received, GANZ tax receipts for both payments, the top-up link, the confirmation, "refund processed", and the new-registration alert they'll get for each sale) and Stripe's automatic ones (a receipt per payment and a refund receipt per refund). Explain that attendees get both sets, which is why there are so many.
  - Mention the $2 total shows in their Stripe dashboard as two payments and two refunds, so it isn't a surprise.

### Phase C: code that opens `/register` (branch `open-registration`, Claude)
- [x] **C1 (Claude) Remove the three admin-only gates:**
  - `requireAdmin()` on `src/app/register/page.tsx`
  - the admin check and the `NOT_OPEN_YET` message in `submitRegistration` (`src/app/register/actions.ts`); the honeypot, rate limit, schema and policy checks stay
  - `"/register"` from `PROTECTED_PATH_PREFIXES` in `src/lib/supabase/middleware.ts` (this also opens `/register/success` and `/register/cancelled`)
- [x] **C2 (Claude):** `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = false` in `src/lib/stripe/server.ts`. From this deploy on, prod refuses a test key, so the live key must already be in Production (phase B). Preview and local still use test keys as normal.
- [x] **C3 (decide together):** search indexing. Recommendation: let `/register` be indexed now (it's the main call to action), keep `/register/success` and `/register/cancelled` noindex and `no-referrer`.
  - **Decided 9 Dec:** as recommended. `/register` is indexed, the return pages stay noindex + `no-referrer` (pinned in `tests/register-access.test.ts`).
- [x] **C3b (added 9 Dec, decided together): test registrations hidden by default.** Staging shares the live DB, so after go-live its test registrations would show up in the prod admin, the Summary counts and the MailChimp exports. Now the attendee list, Summary, exports and the awaiting-verification badge show real registrations only, and `?test=include` brings test ones back (the Summary toggle, plus a new "Include test registrations" checkbox on the attendee list for staging testing). The old `?test=exclude` links still work, since excluding is now the default. On staging (all test registrations) tick the checkbox in D2, and expect the sidebar badge to stay at 0.
- [x] **C4 (Claude):** Update the tests that expect `/register` to refuse visitors (`tests/register-access.test.ts`, and any in `tests/admin-access.test.ts`), and add ones that a signed-out visitor can load the page and submit (still through the honeypot, rate limit and schema). Update the comments that say "until registration opens" (middleware, `stripe/server.ts`, the register page).
- [x] **C5 (Claude):** CLAUDE.md: rewrite the "`/register` is admin-only" bullet as open, and move the go-live steps into a short "went live on <date>" note. The admin pages' "deleted when registration opens" wording about test registrations (`attendees/page.tsx`, `summary/page.tsx`, `AttendeeBadges.tsx`, the email banner in `emailTemplates/layout.ts`) gets updated to fit after go-live (staging still makes test registrations).
- [ ] **C6 (Claude):** lint, typecheck, `test:run`, `test:db`, `build`. Then commit plan + PR text. **Merge into `master` only, not `prod`.** Prod gets it in phase E.
  - 9 Dec: lint, typecheck, `test:run` (1322 passed), `test:db` (241 passed) and `build` all green. Still to do: commit, PR and merge into `master`. CLAUDE.md has a "Went live on <date>" placeholder to fill in after phase E.

### Phase D: test the open registration on staging and locally (test keys)
- **9 Dec, shortened on purpose:** the payment path itself didn't change in `open-registration` and was already proven live in B6, so D was cut down to the one check that covers what the branch changed. On staging, in a private window not signed in to the site: `/register` opened, the form submitted, and it landed on Stripe Checkout. Not paid, so D1 (staging webhook) wasn't needed. The rest of D2 and D3 were skipped. The unpaid test registration this left in the shared DB stops holding a place once its checkout expires (`registration_holds_place`), and E2's `not livemode` delete removes it. The E5 smoke checks are the live re-check, and "Stop sales" (E7) is the fallback.
- [ ] **D1 (me) Staging webhook** (needed, or staging payments stay on "processing"):
  - Vercel → Project → Settings → Deployment Protection → "Protection Bypass for Automation" → create a secret.
  - Sandbox → Webhooks → Add endpoint: `https://<staging url>/api/stripe/webhook?x-vercel-protection-bypass=<secret>`, the same 3 events, API version `2026-11-18.endive`.
  - Its `whsec_…` → `STRIPE_WEBHOOK_SECRET` in Vercel **Preview**. Redeploy staging.
- [ ] **D2 (me) Staging as a regular visitor:** a private window signed in to Vercel (to get past the staging wall) but **not** to the site. Don't flip the CMS button (A1): go to the URLs directly.
  - `/register` opens with no login. `/register?option=conference_workshop&audience=member` preselects that ticket.
  - Non-member, test card `4242 4242 4242 4242` → Stripe → success page goes "processing" → confirmed. Emails arrive with `[TEST]`: confirmation, GANZ receipt, and the admin alert to the Preview `ADMIN_ALERT_EMAIL`.
  - Member → "awaiting membership check". Then, as the admin in another browser: approve one, reject (refund) another, charge the difference on a third and pay it. Each sends its email.
  - Cancel on Stripe's page → the cancelled page.
  - A declined card (`4000 0000 0000 0002`) → Stripe shows the error, nothing is created as paid.
  - The honeypot and rate limit: 6 quick submissions from one IP → the 6th is refused.
  - Sales paused in Admin → Tickets → the form and the cards say so and a submit is refused. Unpause.
  - `/admin`, `/admin/attendees`, `/admin/summary/export` as the visitor → login page or 404. Never any data.
  - The admin can still reach everything, including `/register`.
- [ ] **D3 (me) Locally (dev):** `npm run dev` + `stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.expired,charge.refunded`, in a private window not signed in: `/register` → a test payment → success page → the registration in the local admin. `/admin` still asks for the login.
- [ ] **D4 (me):** Everything in D2-D3 passed, CI green on `master`. Anything odd → fix on a branch before E.

### Phase E: go-live on the Zoom call with GANZ
Have open: Vercel, the Stripe live dashboard, the Supabase SQL editor (live project), the prod admin, and the site in a private window.
- [ ] **E1 Pre-flight, 5 min before:** prod has the live key (B4) and the live endpoint is enabled (B3); the sandbox endpoint for prod is disabled (B5); every price and the current tier are right in Admin → Tickets; both caps right (182 / 56); sales **not** paused; the CMS register text and FAQs ready to change; Supabase backups on (P2-28).
- [ ] **E2 Delete the test data** (live SQL editor). Run each block **on its own**: the editor only shows the last statement's result, so a single block would hide the "before" counts. If the editor warns about a destructive operation, confirm it.
  1. Counts before:
     ```sql
     select livemode, status, count(*) from registrations group by 1, 2 order by 1, 2;
     ```
  2. (B7) Check the live test rows first. `public_ref` is 32 hex characters, and the receipt number `GANZ27-xxxxxxxx` only shows its first 8, so match on those. This should list exactly my two registrations:
     ```sql
     select id, public_ref, full_name, status, created_at from registrations
     where livemode and (public_ref like '<first 8 of ref 1>%' or public_ref like '<first 8 of ref 2>%');
     ```
  3. The deletes, in one transaction (if anything errors, run `rollback;` and nothing is deleted). Registrations go first: that cascades to private details, audit log, email log and difference links, and the audit log's link to `stripe_events` (no cascade) has to be gone before those events can be deleted.
     ```sql
     begin;
     delete from registrations where not livemode;
     delete from stripe_events where not livemode;
     -- B7, using the ids from step 2:
     delete from registrations where livemode and id in ('<id 1>', '<id 2>');
     commit;
     ```
  4. Counts after (expect no rows):
     ```sql
     select livemode, status, count(*) from registrations group by 1, 2 order by 1, 2;
     ```
  Then the admin Summary should show 0 coming, and the public cards full places (182 / 56).
- [ ] **E3 Deploy:** PR `master` → `prod`, merge, wait for the Vercel Production deploy to finish (CI green first).
- [ ] **E4 Flip the button in the CMS:** Registrations section: label → "Register now" (or the agreed wording), link → `/register`. Check the navbar, hero and each ticket card now link to the form. Update any CMS text that still says registration opens soon (the FAQ "When do registrations open?", the hero, anything mentioning November).
- [ ] **E5 Smoke checks, live, with GANZ watching:**
  - In a private window (not signed in): the home page → a ticket card → `/register` with that ticket picked. Don't pay (or pay for a real ticket if someone on the call is registering anyway).
  - `/admin` in the private window → login page.
  - The forged-webhook `curl` → 400.
  - Vercel logs: no errors.
- [ ] **E6:** The first real registration arrives → it's in Admin → Attendees, the alert reached GANZ's inbox, and Stripe shows the payment. Celebrate.
- [ ] **E7 Rollback plan, if something is badly wrong:** turn on "Stop sales" in Admin → Tickets (instant, no deploy), set the CMS button back to "Registration opening soon" → `#registrations`, and fix forward. Vercel can also promote the previous Production deployment ("Instant Rollback"), but that one still expects a test key, so prefer stop-sales.

### Phase F: after go-live
- [ ] **F1 (me):** Watch the first day: Vercel logs, `stripe_events` for `needs_review` or `error` rows, `email_log` for `failed` rows (the daily cron retries them), and the Stripe dashboard.
- [ ] **F2 (me):** Delete the sandbox endpoint for prod (disabled in B5) once a week of live payments has gone fine. Keep the staging endpoint (D1) for future staging tests.
- [ ] **F3 (Claude) README:** rewrite for the finished Phase 1 + Phase 2 project: what it is, the stack, local setup (Supabase local stack, `.env.local` / `.env.development.local`, creating the local admin, `stripe listen`), scripts (including `test:db`, `test:email`, `db:types`), CI, deployment (`master` = staging, `prod` = production, env vars per environment), Stripe (restricted key permissions, webhook endpoint and API version, never change account-wide settings), and the post-conference jobs (the retention delete, the Supabase downgrade). No secrets, no personal details.
- [ ] **F4 (Claude) Clean up the planning files:** recommendation: make a gitignored `planning/` folder, move `tempPlan.md` there as `planning/history/<date>-tempPlan.md` (and anything else only useful for reference), `git rm --cached` it so it stops being tracked (the old versions stay in git history), and add `planning/` to `.gitignore`. Anything still needed going forward (the post-conference to-dos, GANZ open items) moves into the README or a short tracked `docs`-style note first. Check `devInfo.md` at the same time: keep it if CLAUDE.md still points at it.
- [ ] **F5 (Claude):** CLAUDE.md pass: remove the "go-live" instructions that are now done, keep the rules that still apply.
- [ ] **F6 (me) Post-conference reminders** (already in My to-dos, copy into the calendar now): the retention delete about 30 days after the conference (`supabase/snippets/delete_private_details.sql`), deleting my own backup dumps, then the Supabase downgrade if GANZ want it.
