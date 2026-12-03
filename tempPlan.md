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
####   WHERE WE ARE (30 Nov)                                                ####
####                                                                        ####
################################################################################
################################################################################

Done and merged into `master` (PRs #41-#45):
- `ticket-pricing` (P2-10, P2-11): Admin Tickets editor saves the 8 prices and the current tier to the DB, and the public ticket cards read prices and places left from the DB.
- `register-page` (P2-12): the `/register` form. It's admin-only, unlinked and noindex until registration opens (P2-34).
- `register-followups`: the member route wording (pending until GANZ confirm, and what happens if the check fails), the registration terms made CMS-editable (new `register` section), and the shared-pool tests for the workshop places.
  - [ ] Still to do by me (if not done yet): run `supabase/snippets/add_register_section.sql` on the live DB.
- `stripe-webhook` (P2-16): signed webhook endpoint, every event recorded once in `stripe_events`.
- `stripe-checkout` (P2-15 + P2-17): `submitRegistration` creates the pending registration (`create_pending_registration`) and redirects to Stripe Checkout (card only, GST-inclusive, Stripe receipt only); the webhook applies paid / expired / refunded through the status machine and the audit log.
- `payment-pages` (P2-18): `/register/success` and `/register/cancelled`, looked up by `public_ref`, with the "processing" refresh while the webhook lands.
- Emails are only logged for now (`onStatusEntered` in `webhook.server.ts`); sending them is P2-19.

### Still waiting on GANZ (each has a default in P2-03)
- Item 1: failed membership check, full refund or charge the difference (form wording is hedged for now).
- Item 3: approval turnaround (default 2 business days).
- Item 13: the Join GANZ link (`JOIN_GANZ_URL` in `config.ts` currently points at the GANZ membership page). Plus the full privacy policy URL (set in the CMS on `/register`), and the accommodation question (item 15).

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
- Note for P2-19 (emails): prod sends through the PROD Resend key, so test registrations email whatever address GANZ type in. Mark the subject with `[TEST]` when `livemode` is false.

Env summary (before go-live, Production uses the sandbox values too; see above):

| Variable | `.env.local` | Vercel Preview | Vercel Production |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | sandbox `rk_test_…` | sandbox `rk_test_…` | live `rk_live_…` (at go-live) |
| `STRIPE_WEBHOOK_SECRET` | from `stripe listen` | from the staging endpoint | from the live endpoint (at go-live) |

### Carry forward to later cards (from the P2-15b / P2-20 round)
- The workshop cap is admin-editable in Admin → Tickets through `save_workshop_capacity` (audit rows go in `pricing_audit_log`). It can't go below the places already taken, and has a sanity max (`WORKSHOP_CAPACITY_MAX` in `config.ts`, mirrored in SQL). It's 56 as of the migration. Earlier "27" / "venue holds 30" references on other cards (P2-15a, P2-05, P2-03, the Waiting on GANZ card) are out of date.
- Test registrations on prod count towards the public places left until go-live deletes them. Known, no code change.
- The attendee list (`/admin/attendees`) never selects `registration_private_details`; the per-attendee detail view (P2-21) is where dietary/access answers get shown.
- The sidebar's awaiting-verification count is loaded in the admin layout, which doesn't re-render on client navigation, so admin actions that change a status (P2-21 approve/reject/cancel) must `revalidatePath("/admin", "layout")`.



################################################################################
################################################################################
####                                                                        ####
####   NEXT - 5 cards, 4 branches (planned 3 Dec)                           ####
####   p2-15c: Overall conference cap (182 paid places) + dynamic bundle    ####
####           cap + stop-all-sales switch                                  ####
####   p2-19:  Confirmation emails (templates + sending)                    ####
####   p2-19b: GANZ receipts (custom receipt alongside the Stripe receipt)  ####
####   p2-24:  Admin - edit attendee name (transfers) + resend emails       ####
####   p2-24b: Admin - copy/export attendee emails for MailChimp            ####
####                                                                        ####
################################################################################
################################################################################

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.
Do not make the branches, isntead just inform what branch to switch to after a PR, then await confirmation that PR has been merged, moved back to master, pulled and switched to new branch. don't need to confirm all that, just ask if ready to move on
The tasks this time are a bit out of order, you can rearange to whatever order works best.
The big part here is obviously email implementation and funtionality. There are other tasks that should be a lot more simple little things to implement that can be bundled with other little things in a PR

### Order and branches (decided 3 Dec)
| # | Branch | Cards | Why this order |
| --- | --- | --- | --- |
| 1 | `conference-cap` | P2-15c + the no-GST wording fix | Blocks go-live (~Mon 7 Dec), self-contained, ships first |
| 2a | `registration-emails` | P2-19 | The biggest one. Ideally live by go-live |
| 2b | `ganz-receipts` | P2-19b | Uses the 2a email layout and send pipeline |
| 3 | `admin-attendee-tools` | P2-24 + P2-24b | Small admin bits; the resend buttons need 2a/2b |

After each branch: commit plan + PR text (text only), then the next branch name and "ready to move on?". Claude doesn't create or switch branches.

Go-live note: if `registration-emails` isn't merged by go-live, P2-34 either waits or launches with Stripe's receipt only. My call to tell GANZ.

Split into 2 conversations? Not needed. If context gets heavy, split after `registration-emails` and carry on from this file.

### Decisions (3 Dec)
- **Email retry (Vercel is on Hobby):** each send retries 3 times on the spot, a once-a-day Vercel Cron (`/api/cron/emails`, `CRON_SECRET`) sweeps anything still failed, and admins can retry a failed send from the attendee page.
- **Receipt:** a separate "Tax receipt" email (not inside the confirmation), sent on every payment (members on payment, not approval), plus its own receipt for a paid difference.
- **Difference link:** emailed automatically when GANZ click "Charge the difference" (new template `membership_difference_requested`, which is template 4 below). On a reject, the "not verified" email says the refund is on its way, and "refund processed" is skipped for that case so they don't get two emails.
- **Alerts to Michelle and Zoë:** `ADMIN_ALERT_EMAIL` becomes a comma-separated list.
- **Held workshop places (the 4):** no code now. They stay unsold, like today.

### My to-dos (from this round)
- [ ] Tell Michelle the 182 cap and the stop-sales switch are being built, and whether it's covered by the quote (not in the quoted scope, same as P2-15b).
- [ ] Vercel: add `CRON_SECRET` (Production + Preview), and set `ADMIN_ALERT_EMAIL` to Michelle's and Zoë's addresses, comma-separated.
- [ ] Once the emails are on prod: check rendering in Gmail, Outlook and Apple Mail, and that nothing lands in spam. Then show GANZ the previews at `/admin/emails`.
- [ ] Ask GANZ: receipt numbering, receipts for refunds, and how the purchase description should read (defaults in `GANZ_RECEIPT_DETAILS`).
- [ ] (Still) run `supabase/snippets/add_register_section.sql` on the live DB.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 1: `conference-cap`  (P2-15c)                                 ####
####   (merge before go-live, ~Mon 7 Dec)                                   ####
####                                                                        ####
################################################################################
################################################################################

### p2-15c: Overall conference cap (182 paid places) + dynamic bundle cap + stop-all-sales switch
Goal: GANZ can cap total conference registrations themselves, and stop all ticket sales quickly if things get out of control.

Request (Michelle, 30 Nov, in her test feedback email; she chased it that night: "Is it doable?")

Cap total conference registrations at 182 paid places (venue 202 minus 20 complimentary)

One shared total across every conference ticket: Conference only and the Conference + Workshop bundle, members and non-members. Bundle buyers count towards the 182

The bundle cap is dynamic: it can't exceed what's left of the overall 182. Her example: if 140 Conference-only tickets have sold, only 42 places are left for bundles. The workshop stays at 56

Asked whether there's a way to stop all ticket sales if things get out of control. She'll be checking ticketing several times a day

Go-live is around Mon 7 Dec, so this needs to be in before then

Update 1 Dec

My reply (drafted) asks Michelle to confirm that reading, and says I can add a stop-sales switch. It doesn't yet say I'll build the 182 cap. Decide that and tell her
- *(3 Dec: building both. Telling her is on my to-do list above.)*

Stop-sales approach: do both. The 182 cap closes sales automatically when the conference fills. A separate admin switch pauses sales manually at any time. The cap alone can't stop sales before 182 sell, which is what Michelle asked for

Tasks (proposed)

New setting for the overall conference capacity (182), editable in Admin > Tickets next to "Places on sale" (same pattern as P2-15b: cannot go below places taken, sanity max)
- *Plan:* `registration_settings.conference_capacity` (default 182) + `save_conference_capacity` RPC (admin only, can't go below places taken, max `CONFERENCE_CAPACITY_MAX` = 500 mirrored in SQL, audited in `pricing_audit_log`). The workshop editor gets generalised into one capacity editor used twice.

Count paid attendees across all four prices plus Conference only. Check how the existing bundle cap counts pending checkouts and do the same here
- *Checked:* the bundle cap counts `registration_holds_place()`: confirmed / awaiting_verification / approved, plus a `pending_payment` until its checkout expiry + 15 min. The overall count uses the same function, for every ticket option.

Effective bundle places left = min(bundle cap setting, overall places left). Conference only is blocked once the overall cap is hit
- *Plan:* `create_pending_registration` raises `conference_sold_out` once the overall cap is hit (before the workshop's own `sold_out` check). `workshop_places_left()` returns the effective bundle places (least of the two), and a new `conference_places_left()` gives the overall figure.

Places-left and sold-out states on the ticket cards and the form follow the effective numbers
- *Plan:* Conference only shows no count while places remain (easy to add if GANZ want one), and shows sold out at 0.

"Stop all ticket sales" switch in admin, enforced on the server when the registration and Checkout Session are created (not just hidden in the UI). Friendly message for visitors. Easy to turn back on
- *Plan:* `registration_settings.sales_paused` + `save_sales_paused` RPC (audited). `create_pending_registration` refuses with `sales_paused` straight after the settings lock, **before** the dedupe reuse, so an open session can't be reused either. Visitor message is `SALES_PAUSED_MESSAGE`. People already at Stripe checkout can still finish (up to 35 min); the admin switch says so.

Vitest tests: 182nd place succeeds and 183rd is blocked, bundle cap shrinks as Conference-only sells, stop-sales blocks everything, cap raised after a sell-out clears the state

Extra (bundled here): `CHECKOUT_TAX.note` still says "Price includes GST." on the Stripe line item. GANZ isn't GST registered, so it gets no-GST wording.

Held places (related)

The workshop is 60 places: 56 on sale plus 4 held (Michelle, Zoë, Tegan and one other person). The 56 is just a fixed number on the site. The 4 are simply unsold, not reserved under names

I assume they won't register on the site for those 4. My reply says so, and offers to add 4 entries for them so access needs show with everyone else's

If those 4 entries are added, they must not use up the 56 (and they'd count towards the 182 conference places only if GANZ want that, since the 20 complimentary tickets are already outside the 182). Decide how they're stored before adding them
- *(3 Dec: no code in this branch. If GANZ want the 4 entries, the storage gets decided first, e.g. a complimentary flag that `registration_holds_place()` skips.)*

Notes

Not in the quoted scope, same as P2-15b. Say whether it's covered by the quote

Test registrations count toward places left until the go-live cleanup (delete from registrations where not livemode;, see P2-33 / CLAUDE.md)

#### Commits / PR for `conference-cap` *(done 3 Dec, all tests passing)*
1. `feat(tickets): added the overall conference cap and the stop-sales switch to the database`: migration `20261206090000` + `src/types/database.ts`
2. `feat(tickets): enforced the conference cap and paused sales on the ticket cards and form`: `pricing.ts`, `queries.server.ts`, `cards.ts`, `quote.ts`, `model.ts`, `schema.ts`, `checkout.server.ts`, `status.ts`, `config.ts`, `Registrations.tsx`, `RegistrationForm.tsx`
3. `feat(admin): added conference places and the stop-sales switch to Admin Tickets`: `actions.ts`, `pricingForm.ts`, `pricingHistory.ts`, `CapacityEditor.tsx` (renamed from `WorkshopPlacesEditor.tsx`), `SalesSwitch.tsx`, `src/app/admin/page.tsx`
4. `fix(checkout): asked Stripe to send its receipt for every live payment`: `checkout.ts`, `difference.ts`
5. `tests(tickets): covered the conference cap, the stop-sales switch and the capacity editor`: the tests
6. `docs(tickets): documented the places caps and the stop-sales switch`: `CLAUDE.md`
- [ ] Before merging `master` → `prod`: run the migration on the live DB (the pages read the new columns and show "To be confirmed" prices until it's there).

→ After the PR merges: switch to **`registration-emails`**.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 2a: `registration-emails`  (P2-19)                            ####
####                                                                        ####
################################################################################
################################################################################

### p2-19: Confirmation emails (templates + sending)
Goal: every status change that matters sends the right email, without ever breaking the webhook.

Update 30 Nov (Michelle)

Sender: registration@ganzconference2027.com.au is fine
- *(Already set: `EMAIL_FROM`.)*

Internal "new registration" alerts (template 6) go to both Michelle and Zoë
- *(Plan: `ADMIN_ALERT_EMAIL` as a comma-separated list.)*

Turnaround text: keep 2 business days on the form and emails
- *(`APPROVAL_TURNAROUND`, already on the form and the success page.)*

Failed membership check (templates 4 and 5): GANZ contact the registrant straight away and give them 24 hours to join GANZ or pay the full rate. Wording needs to reflect that, not an automatic refund. See P2-03 item 1 and P2-23
- *(3 Dec: the 24h contact is the automatic `membership_difference_requested` email when GANZ click "Charge the difference". `membership_not_verified` goes on reject and says the refund is on its way.)*

No GST (GANZ isn't GST registered). GANZ needs its own receipt as well as Stripe's, see new card P2-19b. Stripe's receipt email stays on, so the "decide once" task below is settled

Confirmation email design: I'll show it to GANZ once it's built and deployed. They can review it and ask for edits. Make an example version as soon as it exists
- *(Plan: `/admin/emails`, an admin-only preview of every template with sample data, so GANZ can see them on prod.)*

Tasks

Send helper that logs each email, and where a send failure is recorded and retried rather than failing the webhook
- *Already there:* the `email_log` table (queued/sent/failed, attempts, last_error, unique idempotency key), the closed sets in `emails.ts` (`automaticEmailKey`, `manualEmailKey`), `EMAILS_ON_ENTER` in `status.ts`, and every caller already calls `queueStatusEmails` only when a status really changed. `sendEmail` in `src/lib/email.ts` works but nothing writes the log yet.
- *Plan:* `emailDelivery.server.ts` (secret-key client, since admins can't write `email_log`): insert queued → render → send with 3 quick retries → sent/failed. Never throws. `queueStatusEmails` keeps its signature and runs delivery in `after()`, so the webhook and admin actions reply first. Resend's `Idempotency-Key` header gets sent. Daily cron + admin Retry button (decisions above).

Templates (with plain-text versions and GANZ branding):
- *(Plan: plain HTML strings with an escaping helper, no new dependency. One shared layout based on the webinar receipt example: logo, Campton with a Helvetica fallback, the teal GANZ footer. `[TEST]` in the subject when `livemode` is false. Never any private details.)*

Non-member confirmation and receipt
- *(The receipt is its own email, see P2-19b. This one is the confirmation, worded so it also fits a member who paid the difference.)*

Member payment received, membership pending verification, with the turnaround

Membership approved

Membership couldn't be verified (24 hours to join or pay the full rate, refund as the fallback, per P2-03 item 1)
- *(Split in two: `membership_difference_requested` (new, has the pay link, amount and deadline, sent when GANZ click "Charge the difference") and `membership_not_verified` (on reject: the optional reason and that the refund is on its way).)*

Refund processed
- *(Skipped when the refund came from a membership rejection, since the "not verified" email already covers it.)*

Internal "new registration" alert to Michelle and Zoë

Wire 1, 2 and 6 into the P2-17 fulfilment handler now. 3, 4 and 5 get wired in P2-22 and P2-23
- *(P2-22 and P2-23 are done, so all of them get wired in this branch: approve, charge the difference, reject and the refund webhook already call `queueStatusEmails`.)*

Stripe's own receipt email stays on alongside the GANZ receipt (P2-19b)

Check rendering in Gmail, Outlook and Apple Mail, and that nothing lands in spam
- *(Mine, once it's on prod. See my to-dos.)*

Also in this branch: an "Emails" section on the attendee detail page (each logged email, its status, and a Retry button on failed ones), and the reworded admin copy that still says "Reword when P2-19 starts sending".

#### Commits / PR for `registration-emails` *(done 4 Dec, all tests passing, live Resend check passing)*
1. `feat(emails): added the difference link email and the link it's about to the email log`: migration `20261207090000`, `src/types/database.ts`, `emails.ts`
2. `feat(emails): added the registration email templates`: `src/lib/email.ts`, `config.ts`, `emailTemplates/` (html, layout, templates, previews)
3. `feat(emails): sent status emails after each change, with retries and a daily cron`: `emailDelivery.server.ts`, `statusEmails.server.ts`, `adminActions.ts`, `src/lib/cron.ts`, `src/app/api/cron/emails/route.ts`, `vercel.json`, `src/proxy.ts`
4. `feat(admin): added the Emails section, the email previews and the reworded action copy`: `adminActions.shared.ts`, `attendeeDetail.ts`, `attendeeDetail.server.ts`, `EmailHistory.tsx`, `RetryEmailButton.tsx`, `AttendeeDetailView.tsx`, `[id]/page.tsx`, `src/app/admin/emails/page.tsx`, `AdminSidebar.tsx`, the four reworded button files
5. `tests(emails): covered the templates, delivery, retries and the cron route`: the tests
6. `docs(emails): documented the email sending, retries and new env variables`: `CLAUDE.md`
- [ ] Before merging `master` → `prod`: run the migration on the live DB, add `CRON_SECRET` in Vercel Production (crons don't run on previews), and set `ADMIN_ALERT_EMAIL` per environment (comma-separated, no brackets): the client's inbox(es) in Production, whoever should get staging alerts in Preview.
- [ ] After it's on prod: send yourself a test registration and check Gmail, Outlook and Apple Mail (and spam), then point GANZ at `/admin/emails`.

→ After the PR merges: switch to **`ganz-receipts`**.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 2b: `ganz-receipts`  (P2-19b)                                 ####
####                                                                        ####
################################################################################
################################################################################

### p2-19b: GANZ receipts (custom receipt alongside the Stripe receipt)
Goal: every paid attendee gets a GANZ receipt in addition to Stripe's own receipt, so they can claim it as a tax deduction (if applicable, this shouldn’t be mentioned).

Background (Michelle, 30 Nov)

Treasurer Tegan: GANZ is not GST registered, so no GST is charged (answers P2-03 item 8)

GANZ needs to issue its own receipts, like it does for webinars, as well as the Stripe receipt, because people claim tax deductions

Receipts need: business name, ABN, date of purchase, and what the purchase is

Michelle asked what I need from her. My reply (30 Nov) lists the items below

Needed from GANZ

An example of a current webinar receipt, to match
- *(Got it: `public/design/ganz_example-receipt.html`.)*

GANZ's name as it should appear, and the ABN
- *(From the example: Gestalt Australia & New Zealand, ABN 38 322 108 159.)*

Contact details and logo
- *(From the example: PO Box 398, Fairfield VIC 3078, contact@ganz.org.au. Logos in `public/design/logo/`.)*

Wording about GST (for example, GANZ isn't registered for GST so none is charged)
- *(Default: "GANZ is not registered for GST, so no GST has been charged.")*

How the purchase description should read (for example, "GANZ Conference 2027, Conference + Workshop, Early Bird, Member")
- *(Default: that example's shape.)*

Whether receipts should be numbered, and how
- *(Default: the registration's reference (`public_ref`), with a suffix for a difference payment.)*

Whether receipts send automatically with the confirmation email or only on request
- *(Decided 3 Dec: automatically, as a separate email on every payment.)*

What happens with receipts for refunds
- *(Default: no credit note. The "refund processed" email states the amount and date.)*

All of these defaults live in `GANZ_RECEIPT_DETAILS` (`config.ts`).

Taken from the registration

Date of purchase, amount paid (AUD, cents), attendee name, ticket option and tier, member or non-member, Stripe payment reference

Tasks

Receipt template (HTML in the email, or a PDF attachment, decide once GANZ have seen an example)
- *(HTML email, styled on their webinar receipt: "Tax Receipt", date, received from / by, an order table, the GST line, the GANZ footer.)*

Receipt number scheme if wanted

Send with the P2-19 confirmation email (non-members) and decide when members get theirs (on payment, or on approval)
- *(Decided: on payment for everyone. A paid difference gets its own receipt for that amount.)*

Admin can resend a receipt from the attendee detail page (links to P2-24)
- *(Built in `admin-attendee-tools`.)*

Refund / credit note handling once GANZ answer

Stripe's own receipt stays on (decided, so P2-19's "decide once" is settled)
#### Example email recepit
The exact email receipt that ganz uses was recreated at @public\design\ganz_example-receipt.html
the font is missing but for the most part this is correct. obviously the format and structure can change to fit the registration information for this custom email receipt, but work off this.

#### Commits / PR for `ganz-receipts` *(done 4 Dec, all tests passing, live Resend check passing)*
1. `feat(receipts): added the receipt email and worked out each payment's receipt`: migration `20261208090000`, `src/types/database.ts`, `emails.ts`, `config.ts`, `money.ts`, `receipt.ts`
2. `feat(receipts): added the tax receipt template`: `emailTemplates/layout.ts`, `emailTemplates/templates.ts`, `emailTemplates/previews.ts`
3. `feat(receipts): sent a receipt with every payment, and one for a paid difference`: `status.ts`, `emailDelivery.server.ts`, `statusEmails.server.ts`, `webhook.server.ts`
4. `feat(admin): showed the receipt numbers and previewed both receipts`: `attendeeDetail.ts`, `PaymentPanel.tsx`, `src/app/admin/emails/page.tsx`
5. `tests(receipts): covered the receipts, their numbers and when they're sent`: the tests
6. `docs(receipts): documented GANZ's receipts`: `CLAUDE.md`
- [ ] Before merging `master` → `prod`: run the migration on the live DB.
- [ ] Show GANZ both receipts at `/admin/emails`, and ask about numbering, refunds and the description wording (`GANZ_RECEIPT_DETAILS`).

→ After the PR merges: switch to **`admin-attendee-tools`**.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 3: `admin-attendee-tools`  (P2-24 + P2-24b)                   ####
####                                                                        ####
################################################################################
################################################################################

### p2-24: Admin - edit attendee name (transfers) + resend emails 
Goal: handle the written-request ticket transfers the refund policy allows, without a developer.

Update 1 Dec (Michelle, 30 Nov evening): GANZ will keep the record of transfer requests on their side, so the website doesn't need to store the request. The audit log entry (old name, new name, who, when) is enough.

Tasks

Edit the attendee's name (and email if needed) on the detail page, with validation
- *(Plan: `update_attendee_details` security definer RPC + an "Edit attendee" dialog. Reuses the form's name/email rules. Leaves the membership name/email (used for the GANZ check) alone. Not for unpaid registrations.)*

Audit log entry recording the old and new values and who changed them
- *(Already exists: the `attendee_details_corrected` audit action, and the timeline already shows name/email changes.)*

"Resend confirmation email" button that re-sends the right template for the current status
- *(Plus "Resend receipt" from P2-19b. Both logged as manual sends.)*

Only admins, checked on the server

Make clear in the UI that this edits the attendee, not the payment record

### p2-24b: Admin - copy/export attendee emails for MailChimp (likely wanted)
Goal: let GANZ get attendee emails out of the admin dashboard to import into their MailChimp lists.

Update 1 Dec (Michelle, 30 Nov evening): she's excited to set up the MailChimp lists herself. She plans two: conference only, and conference + workshop, to send updates and info. She'll need the email addresses split that way. My reply says the website only sends the registration emails, and I offered to pull the emails for her.

Tasks

"Copy emails" or CSV export on the attendee list that respects the current filters (ticket option filter gives her the two lists)
- *(Plan: both. A "Download CSV" route (`/admin/attendees/export`) and a "Copy emails" button, using the same filters as the list.)*

Admin only, checked on the server. No exports in client code

Probably only needed after registrations close, so this is low priority and can come after go-live. A manual export from me is the fallback

No MailChimp integration unless it turns out to be trivial
- *(No integration.)*

#### Commits / PR for `admin-attendee-tools` *(done 4 Dec, all tests passing)*
1. `feat(admin): added editing an attendee's name and email for transfers`: migration `20261209090000`, `src/types/database.ts`, `schema.ts`, `adminActions.shared.ts`, `adminActions.ts`, `EditAttendeeButton.tsx`, `FormAnswers.tsx`
2. `feat(admin): added resending the status email and the receipts`: `emailDelivery.server.ts`, `ResendEmailButtons.tsx`, `EmailHistory.tsx`, `AttendeeDetailView.tsx`, `[id]/page.tsx`
3. `feat(admin): added the CSV export and copy emails to the attendee list`: `attendeeExport.ts`, `attendees.server.ts`, `src/app/admin/attendees/export/route.ts`, `AttendeeExport.tsx`, `src/app/admin/attendees/page.tsx`
4. `tests(admin): covered editing attendees, resending emails and the export`: the tests
5. `docs(admin): documented editing attendees, resending and the export`: `CLAUDE.md`
- [ ] Before merging `master` → `prod`: run the migration on the live DB.

→ That's the last branch of this round.
