-- P2-23 (b): when GANZ can't confirm a membership, the person has 24 hours to join GANZ (then GANZ
-- approve) or pay the difference to the non-member price (Michelle, 30 Nov).
--
-- Stripe can't add to a payment that's already been taken, so the difference is a second Checkout
-- Session, made from the admin page and recorded here. Each link lives up to 24 hours (Stripe's
-- maximum), and its expiry is the deadline GANZ see. Paying it converts the registration to the
-- non-member price and confirms it. The difference is the non-member price at the registration's
-- own tier (decided 1 Dec), from the current ticket_prices row, minus what they paid.
--
-- As everywhere else: admin functions are security definer and check is_admin(); the webhook
-- functions are for the secret key only; every change writes its audit entry in the same
-- transaction; and money that Stripe took is always recorded, even when it can't be applied.

-- Closed sets ---------------------------------------------------------------------------------

-- Mirrored by DIFFERENCE_PAYMENT_STATUSES in src/lib/registration/difference.ts
create type public.difference_payment_status as enum ('open', 'paid', 'expired');

-- Mirrored by AUDIT_ACTIONS in src/lib/registration/audit.ts
alter type public.audit_action add value 'difference_requested';
alter type public.audit_action add value 'difference_link_expired';
alter type public.audit_action add value 'converted_to_non_member';

-- registrations: converted members ------------------------------------------------------------

alter table public.registrations
  -- Set when a member paid the difference and became a non-member registration
  add column converted_to_non_member_at timestamptz;

-- A converted registration keeps the membership name and email GANZ checked, as a record of why it
-- was converted. Everyone else is as before: members carry them, non-members never do.
alter table public.registrations drop constraint registrations_membership_fields;
alter table public.registrations add constraint registrations_membership_fields check (
  case when membership_choice = 'non_member'
    then (membership_name is null and membership_email is null) or converted_to_non_member_at is not null
    else membership_name is not null and membership_email is not null and converted_to_non_member_at is null
  end
);

-- Paying the difference confirms a member's registration as a non-member (only Stripe can do this).
-- Mirrored in TRANSITIONS (status.ts).
insert into public.registration_transitions (from_status, to_status, actor)
values ('awaiting_verification', 'confirmed', 'stripe_webhook');

-- membership_difference_payments ----------------------------------------------------------------

-- One row per difference link. A link that expired stays as history, and a new one can be made.
create table public.membership_difference_payments (
  id                     uuid primary key default gen_random_uuid(),
  registration_id        uuid not null references public.registrations (id) on delete cascade,
  checkout_session_id    text not null unique check (checkout_session_id ~ '^cs_'),
  -- Stripe's hosted payment page for the link, for GANZ to copy into their email
  checkout_url           text not null check (checkout_url ~ '^https://'),
  amount_cents           integer not null check (amount_cents > 0),
  -- The non-member price the registration converts to once this is paid
  full_price_cents       integer not null check (full_price_cents > amount_cents),
  expires_at             timestamptz not null,
  status                 public.difference_payment_status not null default 'open',
  payment_intent_id      text unique,
  paid_at                timestamptz,
  -- Stripe's running total of refunds on this link's charge
  refunded_amount_cents  integer not null default 0 check (refunded_amount_cents >= 0 and refunded_amount_cents <= amount_cents),
  livemode               boolean not null,
  -- The admin who made the link (no foreign key, like the audit log)
  created_by             uuid not null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint membership_difference_payments_paid check (
    (status = 'paid') = (payment_intent_id is not null) and (payment_intent_id is null) = (paid_at is null)
  ),
  constraint membership_difference_payments_refund check (refunded_amount_cents = 0 or status = 'paid')
);

-- At most one link a person can still pay at a time
create unique index membership_difference_payments_one_open_idx
  on public.membership_difference_payments (registration_id) where status = 'open';

create trigger membership_difference_payments_set_updated_at
  before update on public.membership_difference_payments
  for each row execute function public.set_updated_at();

alter table public.membership_difference_payments enable row level security;
revoke all on public.membership_difference_payments from anon;
revoke insert, update, delete, truncate on public.membership_difference_payments from authenticated;

create policy "Admins can read membership difference payments"
  on public.membership_difference_payments for select
  to authenticated
  using (public.is_admin());

-- Admin: the difference ------------------------------------------------------------------------

-- What the difference would be for one registration, and how many links it has had.
-- The non-member price is the current ticket_prices row for the same ticket and the registration's
-- own tier. It's used whether or not that price is on sale right now (is_active), since the
-- person's tier was fixed when they registered.
--
-- Raises (42501) 'not_admin', (P0001) 'not_found', 'not_awaiting_verification', 'price_unavailable'
-- or 'no_difference'.
create function public.membership_difference_quote(p_registration_id uuid)
returns table (amount_cents integer, full_price_cents integer, previous_links integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_registration  public.registrations;
  v_full_price    integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if v_registration.status <> 'awaiting_verification' then
    raise exception 'not_awaiting_verification' using errcode = 'P0001';
  end if;

  select price.amount_cents into v_full_price
  from public.ticket_prices as price
  where price.ticket_option = v_registration.ticket_option
    and price.audience = 'non_member'
    and price.tier = v_registration.tier;

  if v_full_price is null then
    raise exception 'price_unavailable' using errcode = 'P0001';
  end if;

  if v_full_price <= v_registration.price_cents then
    raise exception 'no_difference' using errcode = 'P0001';
  end if;

  return query select
    v_full_price - v_registration.price_cents,
    v_full_price,
    (select count(*)::integer from public.membership_difference_payments as link where link.registration_id = v_registration.id);
end;
$$;

-- Records a difference link once its Checkout Session exists. Re-checks everything under the row
-- lock: the registration is still awaiting the check, the amount still matches the quote, the mode
-- matches, and no other link is open. Returns the new row's id.
--
-- Raises (42501) 'not_admin', or (P0001) 'not_found', 'not_awaiting_verification',
-- 'amount_changed', 'livemode_mismatch' or 'link_already_open'.
create function public.record_difference_checkout(
  p_registration_id  uuid,
  p_session_id       text,
  p_checkout_url     text,
  p_amount_cents     integer,
  p_expires_at       timestamptz,
  p_livemode         boolean
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_registration  public.registrations;
  v_quote         record;
  v_link_id       uuid;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if v_registration.status <> 'awaiting_verification' then
    raise exception 'not_awaiting_verification' using errcode = 'P0001';
  end if;

  select * into v_quote from public.membership_difference_quote(p_registration_id);

  if v_quote.amount_cents <> p_amount_cents then
    raise exception 'amount_changed' using errcode = 'P0001';
  end if;

  if v_registration.livemode <> p_livemode then
    raise exception 'livemode_mismatch' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.membership_difference_payments as link
    where link.registration_id = p_registration_id and link.status = 'open'
  ) then
    raise exception 'link_already_open' using errcode = 'P0001';
  end if;

  insert into public.membership_difference_payments (
    registration_id, checkout_session_id, checkout_url, amount_cents, full_price_cents, expires_at, livemode, created_by
  ) values (
    p_registration_id, p_session_id, p_checkout_url, p_amount_cents, v_quote.full_price_cents, p_expires_at, p_livemode, v_user
  )
  returning id into v_link_id;

  perform public.write_registration_audit(
    p_registration_id, 'admin', 'difference_requested', null, null,
    '{}'::jsonb,
    jsonb_build_object('difference_cents', p_amount_cents, 'link_expires_at', p_expires_at)
  );

  return v_link_id;
end;
$$;

-- Webhook: the difference link ------------------------------------------------------------------

-- checkout.session.completed for a difference link: the person paid the difference.
--
-- The money is always recorded (the link goes to 'paid', the registration's amount paid goes up),
-- so a later refund of it can be matched. The registration is only converted while it's still
-- awaiting the membership check; anything else (approved, cancelled or refunded in the meantime) is
-- flagged 'needs_review' and left for GANZ, never applied silently.
create function public.apply_difference_completed(
  p_event_id         text,
  p_event_created    timestamptz,
  p_livemode         boolean,
  p_registration_id  uuid,
  p_session_id       text,
  p_payment_intent   text,
  p_amount_total     integer,
  p_currency         text,
  p_payment_status   text
)
returns table (result text, review_detail text, entered_status public.registration_status)
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_link          public.membership_difference_payments;
  v_registration  public.registrations;
begin
  if not public.claim_stripe_event(p_event_id, 'checkout.session.completed', p_event_created, p_livemode, p_session_id) then
    return query select * from public.duplicate_stripe_event();
    return;
  end if;

  select * into v_link from public.membership_difference_payments as link where link.checkout_session_id = p_session_id for update;

  if not found or v_link.registration_id <> p_registration_id then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'session_mismatch', null, null);
    return;
  end if;

  select * into v_registration from public.registrations as registration where registration.id = v_link.registration_id for update;

  if v_registration.livemode <> p_livemode or v_link.livemode <> p_livemode then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'livemode_mismatch', v_registration.id, null);
    return;
  end if;

  if p_payment_status is distinct from 'paid' or coalesce(p_payment_intent, '') = '' then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'payment_not_paid', v_registration.id, null);
    return;
  end if;

  if lower(p_currency) is distinct from lower(v_registration.currency) then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'currency_mismatch', v_registration.id, null);
    return;
  end if;

  if p_amount_total is distinct from v_link.amount_cents then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'amount_mismatch', v_registration.id, null);
    return;
  end if;

  -- The same payment reported again under another event id
  if v_link.status = 'paid' then
    if v_link.payment_intent_id = p_payment_intent then
      return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
    else
      return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'session_mismatch', v_registration.id, null);
    end if;
    return;
  end if;

  -- Record the money first, whatever happens to the registration
  update public.membership_difference_payments as link
  set status = 'paid', payment_intent_id = p_payment_intent, paid_at = now()
  where link.id = v_link.id;

  if v_registration.status <> 'awaiting_verification'
     or public.resolve_registration_transition(v_registration.status, 'confirmed', 'stripe_webhook') <> 'apply' then
    update public.registrations as registration
    set amount_paid_cents = registration.amount_paid_cents + v_link.amount_cents
    where registration.id = v_registration.id;

    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'transition_not_allowed', v_registration.id, null);
    return;
  end if;

  update public.registrations as registration
  set membership_choice = 'non_member',
      price_cents = v_link.full_price_cents,
      amount_paid_cents = registration.amount_paid_cents + v_link.amount_cents,
      status = 'confirmed',
      converted_to_non_member_at = now()
  where registration.id = v_registration.id and registration.status = 'awaiting_verification';

  perform public.write_registration_audit(
    v_registration.id, 'stripe_webhook', 'converted_to_non_member', 'awaiting_verification', 'confirmed',
    jsonb_build_object(
      'status', 'awaiting_verification',
      'membership_choice', v_registration.membership_choice,
      'price_cents', v_registration.price_cents,
      'amount_paid_cents', v_registration.amount_paid_cents
    ),
    jsonb_build_object(
      'status', 'confirmed',
      'membership_choice', 'non_member',
      'price_cents', v_link.full_price_cents,
      'amount_paid_cents', v_registration.amount_paid_cents + v_link.amount_cents
    ),
    null,
    p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, 'confirmed');
end;
$$;

-- checkout.session.expired for a difference link: the 24 hours are up (or GANZ approved or
-- rejected, which expires the link first). The registration's status doesn't change.
create function public.apply_difference_expired(
  p_event_id         text,
  p_event_created    timestamptz,
  p_livemode         boolean,
  p_registration_id  uuid,
  p_session_id       text
)
returns table (result text, review_detail text, entered_status public.registration_status)
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_link public.membership_difference_payments;
begin
  if not public.claim_stripe_event(p_event_id, 'checkout.session.expired', p_event_created, p_livemode, p_session_id) then
    return query select * from public.duplicate_stripe_event();
    return;
  end if;

  select * into v_link from public.membership_difference_payments as link where link.checkout_session_id = p_session_id for update;

  if not found or v_link.registration_id <> p_registration_id then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'session_mismatch', null, null);
    return;
  end if;

  if v_link.livemode <> p_livemode then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'livemode_mismatch', v_link.registration_id, null);
    return;
  end if;

  if v_link.status <> 'open' then
    return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_link.registration_id, null);
    return;
  end if;

  update public.membership_difference_payments as link set status = 'expired' where link.id = v_link.id;

  perform public.write_registration_audit(
    v_link.registration_id, 'stripe_webhook', 'difference_link_expired', null, null,
    '{}'::jsonb, jsonb_build_object('difference_cents', v_link.amount_cents), null, p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_link.registration_id, null);
end;
$$;

-- Webhook: refunds across both charges -----------------------------------------------------------

-- charge.refunded, now for either of a registration's charges: the original payment or a paid
-- difference link. Replaces the P2-17 version; a registration without a difference payment is
-- handled exactly as before.
--
-- Stripe sends each charge's running total, so each charge keeps its own highest amount seen:
-- a difference link's on its row, the original's as what's left of the registration's total.
-- registrations.refunded_amount_cents stays the total across both, and a full refund (total equals
-- everything paid) moves the registration to 'refunded'. A partial one is recorded and flagged.
create or replace function public.apply_charge_refunded(
  p_event_id         text,
  p_event_created    timestamptz,
  p_livemode         boolean,
  p_charge_id        text,
  p_payment_intent   text,
  p_amount_refunded  integer,
  p_currency         text
)
returns table (result text, review_detail text, entered_status public.registration_status)
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_registration     public.registrations;
  v_link             public.membership_difference_payments;
  v_is_link_charge   boolean := false;
  v_links_paid       integer;
  v_links_refunded   integer;
  v_charge_paid      integer;
  v_charge_previous  integer;
  v_charge_refunded  integer;
  v_refunded         integer;
  v_resolution       text;
begin
  if not public.claim_stripe_event(p_event_id, 'charge.refunded', p_event_created, p_livemode, p_charge_id) then
    return query select * from public.duplicate_stripe_event();
    return;
  end if;

  select * into v_registration
  from public.registrations as registration
  where registration.stripe_payment_intent_id = p_payment_intent
  for update;

  if not found then
    select * into v_link
    from public.membership_difference_payments as link
    where link.payment_intent_id = p_payment_intent
    for update;

    if found then
      v_is_link_charge := true;
      select * into v_registration from public.registrations as registration where registration.id = v_link.registration_id for update;
    end if;
  end if;

  if v_registration.id is null then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'unknown_registration', null, null);
    return;
  end if;

  if v_registration.livemode <> p_livemode then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'livemode_mismatch', v_registration.id, null);
    return;
  end if;

  if lower(p_currency) is distinct from lower(v_registration.currency) then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'currency_mismatch', v_registration.id, null);
    return;
  end if;

  select coalesce(sum(link.amount_cents) filter (where link.status = 'paid'), 0)::integer,
         coalesce(sum(link.refunded_amount_cents), 0)::integer
  into v_links_paid, v_links_refunded
  from public.membership_difference_payments as link
  where link.registration_id = v_registration.id;

  if v_is_link_charge then
    v_charge_paid := v_link.amount_cents;
    v_charge_previous := v_link.refunded_amount_cents;
  else
    v_charge_paid := v_registration.amount_paid_cents - v_links_paid;
    v_charge_previous := v_registration.refunded_amount_cents - v_links_refunded;
  end if;

  if p_amount_refunded is null or p_amount_refunded <= 0 or p_amount_refunded > v_charge_paid then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'amount_mismatch', v_registration.id, null);
    return;
  end if;

  v_charge_refunded := greatest(v_charge_previous, p_amount_refunded);
  v_refunded := v_registration.refunded_amount_cents - v_charge_previous + v_charge_refunded;

  if v_is_link_charge and v_charge_refunded <> v_link.refunded_amount_cents then
    update public.membership_difference_payments as link
    set refunded_amount_cents = v_charge_refunded
    where link.id = v_link.id;
  end if;

  -- Partial refund: record the amount, keep the status
  if v_refunded < v_registration.amount_paid_cents then
    if v_refunded = v_registration.refunded_amount_cents then
      return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
      return;
    end if;

    update public.registrations as registration
    set refunded_amount_cents = v_refunded, refunded_at = coalesce(registration.refunded_at, now())
    where registration.id = v_registration.id;

    perform public.write_registration_audit(
      v_registration.id, 'stripe_webhook', 'partial_refund_recorded', v_registration.status, v_registration.status,
      jsonb_build_object('refunded_amount_cents', v_registration.refunded_amount_cents),
      jsonb_build_object('refunded_amount_cents', v_refunded),
      null,
      p_event_id
    );

    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'partial_refund', v_registration.id, null);
    return;
  end if;

  -- Full refund
  v_resolution := public.resolve_registration_transition(v_registration.status, 'refunded', 'stripe_webhook');

  if v_resolution = 'already_done' then
    return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
    return;
  end if;

  if v_resolution = 'not_allowed' then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'transition_not_allowed', v_registration.id, null);
    return;
  end if;

  update public.registrations as registration
  set status = 'refunded', refunded_amount_cents = v_refunded, refunded_at = coalesce(registration.refunded_at, now())
  where registration.id = v_registration.id and registration.status = v_registration.status;

  perform public.write_registration_audit(
    v_registration.id, 'stripe_webhook', 'refund_recorded', v_registration.status, 'refunded',
    jsonb_build_object('status', v_registration.status, 'refunded_amount_cents', v_registration.refunded_amount_cents),
    jsonb_build_object('status', 'refunded', 'refunded_amount_cents', v_refunded),
    null,
    p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, 'refunded');
end;
$$;

-- Grants --------------------------------------------------------------------------------------

revoke execute on function public.membership_difference_quote(uuid) from public, anon;
revoke execute on function public.record_difference_checkout(uuid, text, text, integer, timestamptz, boolean) from public, anon;
grant execute on function public.membership_difference_quote(uuid) to authenticated;
grant execute on function public.record_difference_checkout(uuid, text, text, integer, timestamptz, boolean) to authenticated;

revoke execute on function public.apply_difference_completed(text, timestamptz, boolean, uuid, text, text, integer, text, text) from public, anon, authenticated;
revoke execute on function public.apply_difference_expired(text, timestamptz, boolean, uuid, text) from public, anon, authenticated;
grant execute on function public.apply_difference_completed(text, timestamptz, boolean, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.apply_difference_expired(text, timestamptz, boolean, uuid, text) to service_role;
