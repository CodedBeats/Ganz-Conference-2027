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



################################################################################
################################################################################
####                                                                        ####
####   NEXT - d3-p2-24d: Admin - attendee summary cards (grouped counts) + move the CSV export there                                  ####
####                                                                        ####
################################################################################
################################################################################

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.
Do not make the branches, isntead just inform what branch to switch to after a PR, then await confirmation that PR has been merged, moved back to master, pulled and switched to new branch. don't need to confirm all that, just ask if ready to move on
The tasks this time are a bit out of order, you can rearange to whatever order works best.
The big part here is obviously email implementation and funtionality. There are other tasks that should be a lot more simple little things to implement that can be bundled with other little things in a PR

### d3-p2-24d: Admin - attendee summary cards (grouped counts) + move the CSV export there
*(done 7 Dec on branch `admin-summary`, one PR into `master`.)*
- Decided 7 Dec: the page is **Summary** (`/admin/summary`, sidebar between Attendees and Emails, sections Numbers and Export). It counts only people **coming** (confirmed, awaiting membership check, approved), so not refunded, rejected or cancelled. Test registrations are **included by default**, with a toggle (`?test=exclude`) that the exports follow too. The export is **buttons per list** (Everyone / Conference only / Conference + Workshop, each with Download CSV + Copy emails), both moved off the attendee list.
- My defaults: the Summary export uses the same "coming" rule, sorted by name (register and badges). Membership is shown as Member / Joining GANZ / Non-member.
- No test filter existed on the list, despite what the card says. `includeTest` / `?test=exclude` and a `coming` status filter are now part of the attendee query (the list's status dropdown gets "Coming", but no test control).
- Counts: the `attendee_summary` RPC (migration `20261210090000`, admin only). Cards are in `src/lib/registration/summary.ts`.
- **For the admin how-to (P2-29):** "Summary" in the menu shows how many people are coming, broken down by ticket, price tier, membership, how they heard, connection to Gestalt and dietary choices (dietary can add up to more than the total, since people can pick several). Typed-in dietary details and access requirements aren't counted; they're on each attendee's page. Below that, Export has Download CSV (opens in Excel: name, email, ticket, member / non-member, tier, status, amount paid, registered date, test) and Copy emails (one per line, paste into MailChimp) for everyone, Conference only and Conference + Workshop. Use "Real registrations only" to leave the test ones out. The attendee list no longer has these buttons.

Update 7 Dec: Michelle (6 Dec) is happy for the "all attendee details in one list" request not to be built, and Tegan's receipt answers need no changes. I already had part of this started, so I'm finishing a simple version: cards of sensibly grouped data on a page of its own. I'm also moving the CSV export onto this page. My 7 Dec reply tells them, and says I can build the fuller table (P2-24c) after launch if they want it.

Goal: GANZ can see the main numbers at a glance, and the CSV export lives with them.

Background: Michelle asked for "how did you find out about this" stats and other registration data in one place (5 Dec).

Tasks

New admin page (name and menu link to decide), admin only and checked on the server. The attendee list stays as light as it is now

Simple cards, grouped sensibly. Keep it small, and my call on the exact groups: how they heard, connection to Gestalt, ticket option / price tier / member vs non-member, and dietary options (each person can pick several, so those counts won't add up to the attendee count, and the card should say so)

Count with a grouped database query (admin only, RLS / is_admin() like the other RPCs), not by counting loaded rows

Only attendees who paid, and test registrations only when the test filter is on, the same rule the list uses

Move the CSV export onto this page ("Download CSV", and decide whether "Copy emails" moves with it). Today both follow the attendee list's current filters (the ticket filter gives Michelle her two MailChimp lists), so the new page needs its own ticket filter, or buttons per list, so that still works

Remove the export buttons from the attendee list once they're on the new page

Free-text answers (access requirements, dietary details) are not counted here

Vitest tests: counts per option, multi-select dietary, filters, deleted private answers, non-admins refused, the export from its new page

Update the docs (CLAUDE.md, devInfo.md) and the admin how-to (P2-29) for the new page and the moved export

#### recent comment
7 Dec: Zoë (6 Dec) explained why they wanted the summarised list: to make the register and the name badges for attendees, an easy-to-read exportable list so they don't go through each registration by hand. The existing CSV export (moving here) already has Name, Email, Ticket, Member / non-member, Price tier, Status, Amount paid, Registered and Test, so names are covered. Pronouns, role and the other form answers are not in it. My 7 Dec reply says that and asks if she wants anything else on it for the badges, such as pronouns. If so, that is the optional answer columns in P2-24e (cheap, and the CSV is the right place for it).
