# I need this, don't judge :)

## Contents
- [Links](#links)
- [Local dev](#local-dev)
- [Checks and tests](#checks-and-tests)
- [Supabase](#supabase)
- [Stripe](#stripe)
- [Prod](#prod)
- [Docs](#docs)
- [Git stuff](#git-stuff)



## Links
- [Leaflet documentation](https://react-leaflet.js.org/)
- [ERD (old/deprecated)](https://dbdiagram.io/d/GANZ-conference-2027-6aba76e75869425612b7f574)
- [Stripe dashboard](https://dashboard.stripe.com/) (sandbox payments live under `/test/`)

### Local URLs (once `npm run dev` and `npx supabase start` are running)
| What | URL | Notes |
| --- | --- | --- |
| Site | [localhost:3000](http://localhost:3000) | |
| Admin | [localhost:3000/admin](http://localhost:3000/admin) | log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` |
| Attendees | [localhost:3000/admin/attendees](http://localhost:3000/admin/attendees) | click a name for the detail page |
| Summary | [localhost:3000/admin/summary](http://localhost:3000/admin/summary) | counts, CSV download and copy emails |
| Register | [localhost:3000/register](http://localhost:3000/register) | admin-only until go-live (P2-34) |
| Studio | [127.0.0.1:54323](http://127.0.0.1:54323) | local postgres db with supabase |
| Mailpit | [127.0.0.1:54324](http://127.0.0.1:54324) | catches the emails the local stack sends (auth emails) |
| Project URL | `http://127.0.0.1:54321` | |
| REST | `http://127.0.0.1:54321/rest/v1` | |
| GraphQL | `http://127.0.0.1:54321/graphql/v1` | |
| Edge Functions | `http://127.0.0.1:54321/functions/v1` | |



## Local dev
```bash
npm install
npm run dev             # start the dev server (http://localhost:3000)
npm run build           # production build (also type-checks, tests included)
npm run docs            # generate browsable TypeDoc reference from /** */ comments
```

Env files: `.env.local` has everything; `.env.development.local` (only read by `next dev`) points dev at the local Supabase stack, including `SUPABASE_SECRET_KEY`. See `CLAUDE.md` for the full list.


## Checks and tests
### Before a commit / PR (the usual run)
```bash
npx tsc --noEmit        # type-check everything (src + tests), no output = good
npm run lint            # ESLint
npm run test:run        # all Vitest unit tests once
npm run test:db         # DB tests against the local stack (see below)
npm run build           # production build
```

### Lint just part of the codebase
```bash
npx eslint src/lib/registration
npx eslint src/components/admin src/app/admin
```

### Vitest
Best used for testing lib logic.
Everytime a file/function/helper is added in there, write corresponding tests (in possibly a new file) for it.
Unit tests live in `/tests` (jsdom), DB tests in `/tests/db`.

```bash
npm run test                                              # watch mode, reruns on save
npm run test:run                                          # everything in /tests, once
npm run test:run -- tests/registration-pricing.test.ts    # one file
npx vitest run tests/admin-reject-membership.test.ts tests/admin-registration-actions.test.tsx   # a few files
npx vitest run tests/admin-                               # every file whose path matches (e.g. all admin-* tests)
npx vitest run tests/stripe-webhook.test.ts -t "difference"   # only tests whose name matches
npm run test:email                                        # live Resend checks (opt-in, uses real API keys from .env.local)
```

### DB tests (`npm run test:db`)
RLS, grants, the database functions and the generated types, against the **local** stack. Files run one at a time because they share the one local db, and they delete local registrations.
Needs: `npx supabase start`, the `SUPABASE_*_DEV`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` vars in `.env.local`, the local admin (`node --env-file=.env.local scripts/create-admin.mjs --dev`), and fresh types (`npm run db:types`).
```bash
npm run test:db                                                         # all DB tests
npx vitest run tests/db/reject-membership.db.test.ts --mode db          # one DB test file
```



## Supabase
### Start / stop the local stack
open up docker to get the engine running vrrrrrrrrrrrrr
spin up a local stack via docker
`npx supabase start`
strike me down with all your hate
`npx supabase stop`
`npx supabase status` shows the URLs and keys again if you lose them.

### Writing a migration (to the local environment)
1. `npx supabase migration new xyzName`
   - names so far: create_sections, add_images_stats_presenters, reshape_content_tables, images_to_files, file_folders, create_cms_edits, create_ticket_prices, create_registrations, ticket_cards_and_pricing_audit, rate_limits, checkout_and_fulfilment, admin_workshop_capacity, admin_registration_actions, approve_membership, membership_difference, reject_membership, conference_capacity_and_sales_switch, registration_emails, payment_receipt_email, update_attendee_details, attendee_summary
2. fill file with sql stuff to do
3. then apply it, either:
   - `npx supabase migration up` - applies only the new migrations, keeps your data **and your login** (use this most of the time)
   - `npx supabase db reset` - resets the local db schema and data, then `seed.sql` adds in data. **Logs you out and deletes the local admin**, so afterwards run `node --env-file=.env.local scripts/create-admin.mjs --dev`
4. once tables exist, generate TypeScript types from schema so queries are typed
   `npm run db:types` (formats it too; run it after every migration, `test:db` fails if it's stale)
   (maybe don't do this, i can write better types than that mess) - the raw command is `npx supabase gen types typescript --local > src/types/database.ts`



## Stripe
Stripe can't reach the localhost by itself.
Locally, only `stripe listen` passes `checkout.session.completed` (and the other events) on to the webhook.
Without it, payments go through on Stripe's side but the server doesn't hear back.

### Running webhook locally
```bash
stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.expired,charge.refunded
```
It prints a `whsec_...` that goes in `STRIPE_WEBHOOK_SECRET` (each sandbox has its own).

### Other Stripe CLI bits
```bash
stripe config --list                        # which account/sandbox the CLI is on (must match STRIPE_SECRET_KEY)
stripe reauth                               # log in again / pick another account
stripe switch context                       # switch sandbox
stripe trigger checkout.session.completed   # send a fake event (it won't carry our metadata, so it's ignored)
stripe checkout sessions expire cs_test_... # expire a session now, e.g. a "pay the difference" link
```

### Test cards (sandbox)
- `4242 4242 4242 4242` - pays, any future date, any CVC
- [More test cards](https://docs.stripe.com/testing)

### Restricted key permissions
`STRIPE_SECRET_KEY` is a restricted key: Checkout Sessions: Write, PaymentIntents: Read, Refunds: Write.
Change them in the dashboard under Developers → API keys → Restricted keys → Edit (the key value doesn't change).



## Prod
### Vercel (don't judge my notes, I'm an experienced full stack dev with 5+ years exp :)
1. code -   push to master,
2. github - pull request, merge
3. c0de -   pull master, switch production, pull master, push
(`master` is staging, a persistent Vercel preview. `prod` is production, the real domain.)

### Supabase
Push local db (schema) to live supabase environment (schema)
`npx supabase db push`    (this doesn't reset live db schema, instead it applies only whats new)



## Docs
### Comment syntax
For anything in `src/lib`, `src/app/api`, `src/hooks` and `src/types` (that's what `npm run docs` picks up).
```ts
/**
 * Fetches the published keynote presenters, ordered by display order.
 *
 * @remarks
 * Only returns presenters marked as `published` in the CMS - draft entries are excluded.
 *
 * @param limit - Maximum number of presenters to return. Defaults to all.
 * @returns A promise resolving to the list of keynote presenters.
 */
export async function getKeynotePresenters(limit?: number): Promise<KeynotePresenter[]> {
  // ...
}
```


## Git stuff
### Commit format & notes
commitType(topic): small description
commit types: [`feat`, `fix`, `refactor`, `style`, `docs`, `tests`]

### Pull request format
Fixed header vocabulary, flexible per PR - include only the headers relevant to the change, skip the rest:
**Title** *Description*
**Summary** *Description*
**Problem** *Description*
**Fix** *Description*
**New Infrastructure** *Description*
**Tested** *Description*
(A style/refactor PR might only need **Summary** + **Tested**)
(A bug fix might use **Problem** + **Fix** + **Tested**)

### Branches
<!-- fuck i gotta delete some of these -->
- **supabase:** auth, supabase
- **admin:** admin-dashboard, workshop-capacity, ticket-pricing, admin-attendees, admin-attendee-detail, admin-attendee-membership, admin-membership-difference, admin-reject-refund, conference-cap, admin-attendee-tools, admin-summary
- **pages:** design, responsive-design, map, cms, share
- **registration:** registration-updates, registration-model, register-page, register-followups
- **emails:** resend, registration-emails, ganz-receipts
- **stripe:** stripe-webhook, stripe-checkout
- **config:** ticket-pricing (same branch as under admin), metadata, production
- **other:** docs, testing
