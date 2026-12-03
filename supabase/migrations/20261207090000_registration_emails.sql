-- P2-19: registration emails.
--
-- The email_log table and its enums already exist (20261111090000); nothing wrote to them until
-- now. Two additions:
--
-- 1. 'membership_difference_requested': when GANZ can't confirm a membership and make a "pay the
--    difference" link (P2-23b), the link is emailed to the person with their 24-hour deadline.
--    'membership_not_verified' stays the email for a rejection (with the refund on its way).
--
-- 2. difference_payment_id: which difference link an email was about, so a retry renders the same
--    link and each new link gets its own email (its idempotency key includes the link id).

alter type public.email_template add value 'membership_difference_requested';

alter table public.email_log
  add column difference_payment_id uuid references public.membership_difference_payments (id) on delete cascade;

comment on column public.email_log.difference_payment_id is
  'The difference link (membership_difference_payments) this email is about, when it is about one.';
