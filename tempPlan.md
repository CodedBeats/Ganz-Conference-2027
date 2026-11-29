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
- **Env names:** one name per Vercel environment (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`): sandbox values in local and Preview, live values only in Production. If I ever keep a copy of the live key locally for reference, it gets `_PROD` on the end, and the code never reads that name.

### Open GANZ items → where they live (all in `src/lib/registration/config.ts`)
- Item 1 → `MEMBERSHIP_CHECK_FAILED_NOTE` (hedged wording, already in place).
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
- **At go-live (P2-34):** swap Vercel Production to the live restricted key, add the same endpoint in the live account and use its secret, set `ALLOW_TEST_PAYMENTS_IN_PRODUCTION = false`, remove the admin-only gate on `/register` (`requireAdmin` on the page, the admin check in `submitRegistration`, `/register` in `PROTECTED_PATH_PREFIXES`), and delete the test data (`delete from registrations where not livemode;`, which cascades to private details, audit and email log; plus `delete from stripe_events where not livemode;`).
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
####   NEXT - 2 cards/tasks:                                                ####
####   p2-15b Release extra workshop places (admin control or by request)   ####
####   p2-20  Admin - attendee list                                         ####
####                                                                        ####
################################################################################
################################################################################

As we go through each task/before we go through them, edit this plan obviously and show it in the plan with recommendations of where to switch branch, what to call the branches, and of course commits and PRs before those branch switches.

Order: P2-15b first (small, Michelle is waiting), then P2-20. Each on its own branch, merged into `master` before the next starts.

### Decisions for this round (30 Nov)
- **Cap limits:** the admin control can't set the cap below the places already taken (same counting rule as checkout: paid plus open checkouts), and has a generous sanity max (200, `WORKSHOP_CAPACITY_MAX`), not a hard 60, since Michelle hasn't said 60 is a hard ceiling.
- **Attendee list route:** `/admin/attendees` replaces the `/admin/registrations` placeholder (which redirects there). The page has intro text explaining these are people who registered through the registration form (what the statuses mean, the membership check, TEST rows, private details not shown here).
- **Default view:** paid only (hides "Awaiting payment" and "Abandoned"); the status filter has "All, including unpaid" and each single status.
- **Test registrations:** a "TEST" badge only, no extra filter.

################################
#### BRANCH 1: `workshop-capacity` (P2-15b)
################################

## p2-15b: Release extra workshop places (admin control or by request)
Goal: GANZ can raise the Conference + Workshop cap themselves, without it being a big job. The cap is now changing from 27 to 56.

Latest (updated 26 Nov)

24 Nov, Michelle: community feedback is that 30 tickets is too low for the workshop, and people are anxious about missing out or feel the low number could be excluding. She asked to change the Conference + Workshop (bundle) limit from 27 to 57, which would be 60 places in total with 3 held for Michelle, Zoë and Tegan.

25 Nov, my reply: yes, 27 to 57 is a very easy change. I also told her I'm working on an update that gives GANZ control over the number of tickets themselves, live in the next day or two. That is option A below.

25 Nov, Michelle: another person now needs a place held, so set it to 56 instead of 57 (60 total, 4 held). She's looking forward to the ticketing updates and didn't raise any concern about the admin control.

Tasks

Change the cap setting from 27 to 56. It is shared across the four Conference + Workshop prices (members and non-members, Early Bird and Full). Conference only still has no limit *(migration `20261201090000_admin_workshop_capacity.sql` sets it; live gets it on `npx supabase db push`)*

Admin dashboard control so GANZ can change the cap themselves. The cap is already a database setting (P2-15a), so this is mostly a screen to change it *(`save_workshop_capacity` RPC + `WorkshopPlacesEditor` in Admin → Tickets)*

Check the places-left count on the ticket cards (P2-11) and the form (P2-12) updates to match, and the sold-out state clears when the cap is raised *(already true by construction: the cards, the form and checkout all read `workshop_capacity` live via `getPricing()` / `workshop_places_left()`, the home and `/register` pages are dynamic, and the save revalidates. Covered by tests.)*

Vitest tests: the 56th place succeeds and the 57th is blocked, and raising the cap after a sell-out makes a new place available and clears the sold-out state

Questions from my 16 Nov reply, status

How many places per release? Not answered as repeat batches. Michelle has instead asked for a single raise to 56

Overall maximum (venue)? The earlier venue figure of 30 no longer applies. Her 24 Nov email treats 60 as the total (56 on sale + 4 held). She hasn't said whether 60 is a hard ceiling *(not enforced; sanity max 200, see decisions)*

Extra places only for Conference + Workshop? Not answered. Her requests so far are all about the Workshop / bundle option

"Sold out" message enough, or let people register interest? Not answered. A waitlist isn't part of the current scope

Options offered on 16 Nov

A: admin dashboard control so GANZ release more places themselves (what I've now told Michelle I'm building)

B: GANZ send me a request and I change it myself

Notes

This control isn't in the quoted scope. I've told Michelle I'm building it and she responded positively, but there's no explicit written scope agreement yet. Worth confirming with Michelle and Zoë that it's fine

Earlier references to "27" and "venue holds 30" on other cards (P2-15a, P2-05, P2-03, the Waiting on GANZ card) are now out of date

### Commits / PR for `workshop-capacity`
1. `feat(registration): added the admin workshop cap function and raised the cap to 56` - migration, `src/types/database.ts`
2. `feat(admin): added the workshop places control to Admin -> Tickets` - `config.ts`, `pricingForm.ts`, `actions.ts`, `pricingHistory.ts`, `status.ts`, `WorkshopPlacesEditor.tsx`, `TicketsEditor.tsx`, `src/app/admin/page.tsx`
3. `tests(registration): covered the 56-place cap, raising it after a sell-out and the admin control`
4. `docs(registration): noted the admin-editable workshop cap` - `CLAUDE.md`, `tempPlan.md`

After merging: PR `master` → `prod`, `npx supabase db push` on live, and tell Michelle it's 56 and editable.

################################################################################
####   SWITCH BRANCH HERE (merge `workshop-capacity` first)                 ####
################################################################################

################################
#### BRANCH 2: `admin-attendees` (P2-20)
################################

## p2-20: Admin - attendee list
Goal: GANZ can see everyone who has registered and what state they're in.

Tasks

New /admin/attendees page behind the existing admin login *(done: `requireAdmin`, replaces the `/admin/registrations` placeholder, with intro text and a "what the statuses mean" explainer)*

Table columns: name, email, ticket option, member / non-member, tier, amount paid, status, date registered *(done, plus refunds and a TEST badge)*

Filters (status, ticket option, member / non-member), search by name or email, sorting, pagination *(done, all in the URL; default view is everyone who paid)*

Highlight "awaiting verification" and show a count of them in the admin navigation, so pending checks are obvious *(done: gold rows, a sidebar badge, and a callout on the page)*

Reads go through the admin RLS policy, not a secret-key client in the browser *(policy "Admins can read registrations" already exists; the page uses the cookie client)*

Empty state, loading state, and a layout that works on a laptop and phone *(done: three empty states, skeleton on load and on each filter change, table on laptop and cards on phone)*

### Commits / PR for `admin-attendees`
1. `feat(admin): added the attendee list query, filters and search` - `attendees.ts`, `attendees.server.ts`
2. `feat(admin): added the attendees page with filters, sorting and pagination` - `src/app/admin/attendees/*`, `src/components/admin/attendees/*`, `src/app/admin/registrations/page.tsx`
3. `feat(admin): showed the awaiting membership check count in the admin navigation` - `AdminSidebar.tsx`, `src/app/admin/layout.tsx`
4. `tests(admin): covered the attendee list parsing, table states and admin-only reads`
5. `docs(admin): noted how the attendee list reads registrations` - `CLAUDE.md`, `tempPlan.md`
