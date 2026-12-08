-- Retention step (P2-25): deletes every attendee's dietary and access answers after the conference.
--
-- When: about 30 days after the conference ends, once GANZ confirm they no longer need them (and
-- that their privacy policy says they're deleted after the event). Before running, export anything
-- GANZ want to keep in aggregate: the Summary page's dietary card counts these rows, and shows
-- "deleted" for each once they're gone.
--
-- What it touches: only `registration_private_details`. Registrations, payments, receipts, the audit
-- log and the email log all stay. Those answers were never copied anywhere else: not into the audit
-- log (`auditSnapshot`), the emails, the CSV export or Stripe.
--
-- Run once in the Supabase SQL editor (live project). It's one transaction, and running it again
-- just deletes nothing. The `select` at the end should say 0.

begin;

delete from public.registration_private_details;

commit;

select count(*) as private_details_left from public.registration_private_details;
