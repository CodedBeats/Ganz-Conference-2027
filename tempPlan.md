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
- **Payment methods:** card only (`allowed_payment_method_types: ['card']`, which still includes Apple Pay and Google Pay. API version `2026-11-18.endive` removed `payment_method_types` from Checkout). Every completed session is paid at once, so the three webhook events cover everything. It also doesn't depend on whatever GANZ's account defaults are (for example BECS Direct Debit for the shop).
- **Item 1 (Michelle, 30 Nov):** if a membership check fails, GANZ contact the registrant straight away and give them 24 hours to join GANZ (then approve) or pay the difference to the non-member price (P2-23b). A full refund is the fallback if they do neither (P2-23a). "Pay the full rate" is read as paying the $150 difference; confirm with GANZ when convenient. The difference is the non-member price **at the registration's own tier** (decided 1 Dec).
- **Env names:** one name per Vercel environment (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`): sandbox values in local and Preview, live values only in Production. If I ever keep a copy of the live key locally for reference, it gets `_PROD` on the end, and the code never reads that name.

### Open GANZ items → where they live (all in `src/lib/registration/config.ts`)
- Item 1 → `MEMBERSHIP_CHECK_FAILED_NOTE` (reworded 3 Dec to Michelle's answer: 24 hours to join or pay the difference, otherwise a refund), `MEMBERSHIP_FOLLOWUP_HOURS`.
- Item 3 → `APPROVAL_TURNAROUND` (2 business days, shown on the form and the success page).
- Item 8 → `CHECKOUT_TAX`.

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
####   NEXT - 3 cards/tasks:                                                ####
####   p2-21: Admin - attendee detail page + audit trail                    ####
####   p2-22: Admin - approve membership action                             ####
####   p2-23: Admin - reject membership + refund action                     ####
####                                                                        ####
################################################################################
################################################################################

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.

### Branch split (decided 1 Dec)
4 branches, each merged into `master` before the next one starts:
1. `admin-attendee-detail`: P2-21
2. `admin-approve-membership`: P2-22
3. `admin-membership-difference`: P2-23 (b), charge the difference with a 24h Stripe link
4. `admin-reject-refund`: P2-23 (a), reject with a full refund

Before branch 3: `stripe listen` running locally (I'll ask). Before branch 4: add **Refunds: Write** to the sandbox restricted key (and to the live one at go-live). No new webhook event types are needed.
Emails are still log-only (P2-19), so every "send email X" below means "queue it through the shared status-email hook", which logs it for now.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 1: admin-attendee-detail (P2-21)                              ####
####   *(done, merged in PR #48, 2 Dec)*                                    ####
####                                                                        ####
################################################################################
################################################################################

### p2-21: Admin - attendee detail page + audit trail
Goal: one page with everything needed to check a registration and act on it.

Tasks

Detail page showing all form answers and, for members, the verification fields (name and email used to join; no order number, per Michelle 6 Nov) laid out so they're easy to check against GANZ's membership records

Payment info: amount, status, and the Stripe payment id with a link to that payment in the Stripe dashboard

Status timeline built from registration_audit_log

A reusable server helper that writes audit entries (who, what, when, before and after). P2-22, P2-23 and P2-24 all use it

Space for the action buttons that come next

Notes for the build:
- The "reusable helper" is a SQL function (`write_registration_audit`), not TS. Admins can't write the registration tables, and the audit row has to be in the same transaction as the status change, so every admin action is a `security definer` function that calls it.
- Adds a `reason` column on `registration_audit_log` (for reject now, and cancel in P2-24).
- Dietary/access answers are shown on this page only, never in the list.
- [ ] Still to do by me: apply migration `20261202090000_admin_registration_actions.sql` to the live DB.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 2: admin-approve-membership (P2-22)                           ####
####   *(done, merged in PR #49, 2 Dec)*                                    ####
####                                                                        ####
################################################################################
################################################################################

### p2-22: Admin - approve membership action
Goal: one click to confirm a member registration once GANZ have checked the membership.

Tasks

Approve button on the detail page, with a confirmation step

Server action that checks the user is an admin and that the registration is in awaiting_verification (nothing else can be approved)

Move to approved, write the audit entry, and send the "membership approved" email (template 3 from P2-19)

Safe against double-clicks and stale pages (second approve does nothing and shows the current status)

UI updates immediately and the pending count in the nav drops

Notes for the build:
- The approval email is queued through the shared hook (moved out of `webhook.server.ts` into `statusEmails.server.ts`), and only logged until P2-19.
- *(done 2 Dec, branch `admin-approve-membership`)* `approve_membership` RPC (admin only, only from `awaiting_verification`, returns `applied = false` + the current status for a repeat or stale click, row lock so two at once can't both apply), `approveMembership` action, a confirmation dialog that repeats the membership name/email, and an outcome note. Revalidates the admin layout, so the nav count drops.
- The dialog says emails aren't switched on yet. **P2-19:** reword it in `ApproveMembershipButton.tsx` once the approval email sends.
- [ ] Still to do by me: apply migration `20261203090000_approve_membership.sql` to the live DB.



################################################################################
################################################################################
####                                                                        ####
####   BRANCH 3: admin-membership-difference (P2-23 b)                      ####
####   *(done, merged in PR #51, 3 Dec)*                                    ####
####   BRANCH 4: admin-reject-refund (P2-23 a)                              ####
####   (merge each into master before starting the next)                    ####
####                                                                        ####
################################################################################
################################################################################

Notes for the build (1 Dec):
- (b): a "Charge the difference" button on the detail page creates a second Stripe Checkout Session for the difference. It expires after 24h, Stripe's maximum, which matches Michelle's 24 hours, and that expiry is the deadline shown on the page. GANZ copy the link into their own email until P2-19. Paying it converts the registration to non-member and `confirmed` (new transition `awaiting_verification → confirmed`, Stripe only). New table `membership_difference_payments`, one row per link.
- If the person joins GANZ instead, GANZ just approve (P2-22), and any open difference link is expired first.
- (a): reject → Stripe refund (idempotency key `membership-refund:<id>`) → `rejected`, shown as "Refund processing" → `charge.refunded` → `refunded`.
- *(b done 3 Dec, branch `admin-membership-difference`)*
  - Migration `20261204090000_membership_difference.sql`: the `membership_difference_payments` table, `converted_to_non_member_at`, the transition `awaiting_verification → confirmed` (Stripe only), 3 new audit actions, `membership_difference_quote` / `record_difference_checkout` (admin), `apply_difference_completed` / `apply_difference_expired` (webhook), and `apply_charge_refunded` reworked to handle both charges.
  - Detail page: a "Charge the difference ($X)" button with a confirmation. The open link has a copy button and its deadline, an expired link offers a new one, and earlier links are listed.
  - A late payment (e.g. after an approve) is recorded but flagged for review, never applied. Approve closes an open link first.
  - The return pages say "you haven't paid the difference yet" on cancel, and wait for the conversion on success.
  - Emails: on conversion, `non_member_confirmation` is queued (log only) and the admin new-registration alert is skipped. **P2-19:** an email template that carries the difference link (GANZ copy it by hand for now).
  - Note: the return pages are under `/register`, which is admin-only until P2-34, so during the preview only an admin can come back to them.
  - [ ] Still to do by me: apply migration `20261204090000_membership_difference.sql` to the live DB.
  - [ ] Still to do by me: test it end-to-end in Stripe test mode (steps in the branch summary).
- *(a done 3 Dec, branch `admin-reject-refund`)*
  - Migration `20261205090000_reject_membership.sql`: `reject_membership` (admin, only from `awaiting_verification`; records the decision even if the refund webhook already moved it to `refunded`; audits the reason and refund id).
  - `rejectMembership` order: close any open difference link, then the Stripe refund (idempotency key `membership-refund:<id>`), then the DB. A Stripe error changes nothing and sends no email.
  - "Reject and refund" button: a confirmation with the amount and an optional reason (500 max). It turns solid red once the difference link has expired or passed its deadline.
  - `rejected` with the refund not yet confirmed shows as **"Refund processing"** in the list and on the detail page, until `charge.refunded` moves it to `refunded`.
  - Emails: `membership_not_verified` is queued on reject and `refund_processed` from the webhook (log only until P2-19). **P2-19:** reword the "emails aren't switched on" line in `RejectMembershipButton.tsx`.
  - [ ] Still to do by me: add **Refunds: Write** to the sandbox restricted key (and the live one at go-live).
  - [ ] Still to do by me: apply migration `20261205090000_reject_membership.sql` to the live DB.
  - [ ] Still to do by me: test reject → refund → Refunded in Stripe test mode.

### p2-23: Admin - reject membership + refund action  
Goal: when a membership can't be verified, GANZ can handle it and the money is handled correctly.

Update 30 Nov (Michelle): if a membership check fails, GANZ contact the registrant straight away and give them 24 hours to join GANZ or pay the full rate. So the main path is no longer an automatic refund.

Build (b) first: convert the registration to the non-member price and charge the difference, or let the person join and then approve

Keep (a) full refund as the fallback if they do neither within 24 hours

Reading "pay the full rate" as paying the $150 difference. Confirm this when convenient

Consider a 24-hour deadline shown on the admin detail page, so GANZ can see who is still waiting. Only if it's simple, otherwise leave it to GANZ's own tracking

Tasks

Reject button with a confirmation step and an optional reason

Behaviour per P2-03 item 1: (b) charge the price difference, converting the registration to the non-member price, or (a) full refund through the Stripe refund API if they don't join or pay in time

Refunds are made server-side only with the secret key, using an idempotency key so a retry can't refund twice

Only allowed from awaiting_verification

The final refunded status comes from the charge.refunded webhook (P2-17), with the admin screen showing "refund processing" until then

Audit log entry with the reason. Send the matching email (templates 4 and 5 from P2-19)

If Stripe returns an error, leave the status unchanged, show the error to the admin and send no email

Test both paths in Stripe test mode



