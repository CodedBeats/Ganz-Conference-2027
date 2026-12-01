# I need this, don't judge :)

## Links
- [Leaflet Documentation] (https://react-leaflet.js.org/)

## Local Dev
```bash
npm install
npm run dev             # start the dev server
npm run build           # production build
npm run lint            # lint the codebase
npm run docs            # generate browsable TypeDoc reference from /** */ comments
npm run test            # run Vitest unit tests in watch mode
npm run test:run        # Run Vitest unit tests once
npm run test:email      # live Resend checks (opt-in, uses real API keys from .env.local)
```


## Supabase
open up docker to get the engine running vrrrrrrrrrrrrr
spin up a local stack via docker
`npx supabase start`
strike me down with all your hate
`npx supabase stop`

### Dev tools
Studio:   `http://127.0.0.1:54323`  (local postgress db with supabase)
Mailpit:  `http://127.0.0.1:54324`  ()

### APIs
Project URL:     `http://127.0.0.1:54321`
REST:            `http://127.0.0.1:54321/rest/v1`
GraphQL:         `http://127.0.0.1:54321/graphql/v1`
Edge Functions:  `http://127.0.0.1:54321/functions/v1`

### Writing a migration (to the local environemtn)
`npx supabase migration new xyzName` (names so far: create_sections, add_images_stats_presenters, reshape_content_tables, images_to_files, file_folders)
fill file with sql stuff to do
then apply it with
`npx supabase db reset` (this resets the local db schema and data, then `seed.sql` adds in daata)
once tables exist, generate TypeScript types from schema so queries are typed 
`npx supabase gen types typescript --local > src/types/database.ts` (maybe don't do this, i can write better types than that mess)

### ERD (old/deprecated)
https://dbdiagram.io/d/GANZ-conference-2027-6aba76e75869425612b7f574 



## Stripe
Stripe can't reach the localhost by itself.
Locally, only `stripe listen` passes `checkout.session.completed` on to the webhook.
Without it, payments go through on Stripe's side but the server doesn't hear back.

### Running webhook locally
`stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.expired,charge.refunded`




## Prod
### Vercel (don't judge my notes, I'm an experienced full stack dev with 5+ years exp :)
1. code -   push to master, 
2. github - pull request, merge
2. c0de -   pull master, switch production, pull master, push

### Supabase
Push local db (schema) to live supabase environment (schema)
`npx supabase db push`    (this doesn't reset live db schema, instead it applies only whats new)



## Docs
### Comment sytax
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

## Testing
### ViteTest
Best used for testing lib logic.
Everytime a file/function/helper is added in there, write corresponding tests (in possibly a new file) for it

`npm run test`
Runs all tests in `/tests`

`npm run test:run -- tests/pricing.test.ts`
Run sinlge test


### Playwright
Best used for testing all UI/UX and e2e tests
`npx playwright test`
Runs the end-to-end tests.

`npx playwright test tests/foo.spec.ts`
Run sinlge test

`npx playwright test --ui`
Starts the interactive UI mode.

`npx playwright test --project=chromium`
Runs the tests only on Desktop Chrome.

`npx playwright test example`
Runs the tests in a specific file.

`npx playwright test --debug`
Runs the tests in debug mode.

`npx playwright codegen`
Auto generate tests with Codegen.


## GIT stuff
### Branches 
<!-- fuck i gotta delete some of these -->
<!-- supabase -->
- auth
- supabase
<!-- admin -->
- admin-dashboard
- admin-membership-difference
- workshop-capacity
- ticket-pricing
- admin-attendees
- admin-attendee-detail
- admin-attendee-membership
<!-- pages -->
- design
- responsive-design
- map
- cms
- share
<!-- registration -->
- registration-updates
- registration-model
- register-page
- register-followups
<!-- emails -->
- resend
<!-- stripe -->
- stripe-webhook
- stripe-checkout
<!-- config -->
- ticket-pricing
- metadata
- production
<!-- other -->
- docs
- testing

### Commit format & Notes
commitType(topic): small description
commit types: [`feat`, `fix`, `refactor`, `style`, `docs`, `tests`]

### Pull Request Format
Fixed header vocabulary, flexible per PR - include only the headers relevant to the change, skip the rest:
**Title** *Description*
**Summary** *Description*
**Problem** *Description*
**Fix** *Description*
**New Infrastructure** *Description*
**Tested** *Description* 
(A style/refactor PR might only need **Summary** + **Tested**) 
(A bug fix might use **Problem** + **Fix** + **Tested**)
