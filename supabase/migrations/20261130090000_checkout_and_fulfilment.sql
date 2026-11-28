-- P2-15 + P2-17: creating a registration for Stripe Checkout, and applying Stripe's webhook events.
--
-- Everything here is called by server code with the secret key only (service_role). Each
-- fulfilment function records the Stripe event, changes the registration and writes the audit
-- entry in one transaction, so a crash part-way through rolls all of it back and Stripe's retry
-- processes the event again. Status changes follow the same transition table as
-- src/lib/registration/status.ts (TRANSITIONS / resolveTransition); tests/db checks they agree.

-- registrations: test mode and the double-submit guard ----------------------------------------

alter table public.registrations
  -- Whether the registration was made with a live Stripe key. GANZ preview the site on prod with
  -- test cards before go-live, so test registrations live alongside real ones until P2-34 deletes
  -- them (delete from registrations where not livemode).
  add column livemode boolean not null default false,
  -- sha256 of the validated answers plus the policy hash (registrationDedupeKey in checkout.ts).
  -- A second submit of the same answers reuses the open registration and its Checkout Session.
  add column dedupe_key text check (dedupe_key ~ '^[0-9a-f]{64}$');

-- Every new row must say which mode it was made in
alter table public.registrations alter column livemode drop default;

create index registrations_pending_dedupe_idx on public.registrations (dedupe_key) where status = 'pending_payment';

-- The transition table ------------------------------------------------------------------------

-- Every allowed status move and who may make it. Exactly TRANSITIONS in status.ts.
create table public.registration_transitions (
  from_status  public.registration_status not null,
  to_status    public.registration_status not null,
  actor        public.audit_actor not null,
  primary key (from_status, to_status, actor)
);

alter table public.registration_transitions enable row level security;
revoke all on public.registration_transitions from anon, authenticated;

insert into public.registration_transitions (from_status, to_status, actor) values
  ('pending_payment',       'confirmed',             'stripe_webhook'),
  ('pending_payment',       'awaiting_verification', 'stripe_webhook'),
  ('pending_payment',       'abandoned',             'stripe_webhook'),
  ('pending_payment',       'abandoned',             'system'),
  ('confirmed',             'refunded',              'stripe_webhook'),
  ('confirmed',             'cancelled',             'admin'),
  ('awaiting_verification', 'approved',              'admin'),
  ('awaiting_verification', 'rejected',              'admin'),
  ('awaiting_verification', 'refunded',              'stripe_webhook'),
  ('awaiting_verification', 'cancelled',             'admin'),
  ('approved',              'refunded',              'stripe_webhook'),
  ('approved',              'cancelled',             'admin'),
  ('rejected',              'refunded',              'stripe_webhook'),
  ('cancelled',             'refunded',              'stripe_webhook');

-- What to do with a requested move. Mirrors resolveTransition():
--   'apply'        - allowed, make the compare-and-set update
--   'already_done' - the registration is already at p_to or has moved past it (late or duplicate event)
--   'not_allowed'  - anything else; flag it for review
create function public.resolve_registration_transition(
  p_current  public.registration_status,
  p_to       public.registration_status,
  p_actor    public.audit_actor
)
returns text
language sql
stable
set search_path = ''
as $$
  with recursive reachable (status) as (
    select transition.to_status from public.registration_transitions as transition where transition.from_status = p_to
    union
    select transition.to_status
    from public.registration_transitions as transition
    join reachable on transition.from_status = reachable.status
  )
  select case
    when exists (
      select 1 from public.registration_transitions as transition
      where transition.from_status = p_current and transition.to_status = p_to and transition.actor = p_actor
    ) then 'apply'
    when p_current = p_to or exists (select 1 from reachable where reachable.status = p_current) then 'already_done'
    else 'not_allowed'
  end;
$$;

-- create_pending_registration, with the double-submit guard and test mode ----------------------

drop function public.create_pending_registration(
  public.membership_choice, public.ticket_option, public.price_tier, text, text, public.dietary_requirement[],
  text, text, text, text, public.gestalt_connection, public.heard_about, text, text, text, text
);

-- Creates a pending registration, deciding the tier, the price snapshot and capacity in one
-- transaction. Locking the single settings row serialises every creation, so two people can't both
-- take the last workshop place, and two identical submissions can't both create a registration.
--
-- If a pending registration with the same dedupe key (same answers) and mode still has more than
-- 10 minutes of its Checkout Session left, that one is returned instead (is_existing = true), with
-- its session id if it has one. Mirrors CHECKOUT_REUSE_MIN_MINUTES in config.ts.
--
-- Raises 'tier_changed', 'price_unavailable' or 'sold_out' (SQLSTATE P0001). The Checkout Session
-- must be created with expires_at = the returned checkout_expires_at (35 minutes, which leaves room
-- for Stripe's 30-minute minimum; CHECKOUT_SESSION_MINUTES).
create function public.create_pending_registration(
  p_membership_choice      public.membership_choice,
  p_ticket_option          public.ticket_option,
  p_quoted_tier            public.price_tier,
  p_full_name              text,
  p_email                  text,
  p_dietary                public.dietary_requirement[],
  p_policy_version         text,
  p_policy_text_sha256     text,
  p_dedupe_key             text,
  p_livemode               boolean,
  p_pronouns               text default null,
  p_phone                  text default null,
  p_connection_to_gestalt  public.gestalt_connection default null,
  p_heard_about            public.heard_about default null,
  p_membership_name        text default null,
  p_membership_email       text default null,
  p_dietary_details        text default null,
  p_access_requirements    text default null
)
returns table (
  registration_id             uuid,
  public_ref                  text,
  price_cents                 integer,
  tier                        public.price_tier,
  checkout_expires_at         timestamptz,
  is_existing                 boolean,
  stripe_checkout_session_id  text
)
language plpgsql
volatile
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_settings      public.registration_settings;
  v_price         public.ticket_prices;
  v_places_taken  integer;
  v_registration  public.registrations;
begin
  select * into v_settings from public.registration_settings as settings where settings.id for update;

  -- A repeat of a submission that's still being paid for gets the same registration back
  select * into v_registration
  from public.registrations as registration
  where registration.dedupe_key = p_dedupe_key
    and registration.livemode = p_livemode
    and registration.status = 'pending_payment'
    and registration.checkout_expires_at > now() + interval '10 minutes'
  order by registration.created_at desc
  limit 1;

  if found then
    return query select
      v_registration.id, v_registration.public_ref, v_registration.price_cents, v_registration.tier,
      v_registration.checkout_expires_at, true, v_registration.stripe_checkout_session_id;
    return;
  end if;

  if v_settings.current_tier <> p_quoted_tier then
    raise exception 'tier_changed' using errcode = 'P0001';
  end if;

  select * into v_price
  from public.ticket_prices as price
  where price.ticket_option = p_ticket_option
    and price.audience = public.audience_for(p_membership_choice)
    and price.tier = v_settings.current_tier;

  if not found or not v_price.is_active then
    raise exception 'price_unavailable' using errcode = 'P0001';
  end if;

  if p_ticket_option = 'conference_workshop' then
    select count(*)::integer into v_places_taken
    from public.registrations as registration
    where registration.ticket_option = 'conference_workshop'
      and public.registration_holds_place(registration.status, registration.checkout_expires_at);

    if v_places_taken >= v_settings.workshop_capacity then
      raise exception 'sold_out' using errcode = 'P0001';
    end if;
  end if;

  insert into public.registrations (
    membership_choice, ticket_option, tier, price_cents,
    full_name, pronouns, email, phone, connection_to_gestalt, heard_about,
    membership_name, membership_email,
    policy_version, policy_text_sha256, checkout_expires_at,
    livemode, dedupe_key
  ) values (
    p_membership_choice, p_ticket_option, v_settings.current_tier, v_price.amount_cents,
    p_full_name, p_pronouns, lower(btrim(p_email)), p_phone, p_connection_to_gestalt, p_heard_about,
    p_membership_name, lower(btrim(p_membership_email)),
    p_policy_version, p_policy_text_sha256, now() + interval '35 minutes',
    p_livemode, p_dedupe_key
  )
  returning * into v_registration;

  insert into public.registration_private_details (registration_id, dietary, dietary_details, access_requirements)
  values (v_registration.id, p_dietary, p_dietary_details, p_access_requirements);

  insert into public.registration_audit_log (registration_id, actor, action, to_status, after)
  values (
    v_registration.id, 'system', 'registration_created', 'pending_payment',
    jsonb_build_object(
      'ticket_option', v_registration.ticket_option,
      'tier', v_registration.tier,
      'price_cents', v_registration.price_cents
    )
  );

  return query select
    v_registration.id, v_registration.public_ref, v_registration.price_cents,
    v_registration.tier, v_registration.checkout_expires_at, false, null::text;
end;
$$;

-- Checkout Session failures --------------------------------------------------------------------

-- Abandons a pending registration whose Checkout Session couldn't be created (or was expired
-- straight away because saving its id failed), so it doesn't sit holding a workshop place.
-- Returns false when the registration has already moved on or has a saved session (that one ends
-- through the expired webhook instead).
create function public.abandon_unstarted_checkout(p_registration_id uuid)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
begin
  update public.registrations as registration
  set status = 'abandoned'
  where registration.id = p_registration_id
    and registration.status = 'pending_payment'
    and registration.stripe_checkout_session_id is null;

  if not found then
    return false;
  end if;

  insert into public.registration_audit_log (registration_id, actor, action, from_status, to_status, before, after)
  values (
    p_registration_id, 'system', 'checkout_abandoned', 'pending_payment', 'abandoned',
    jsonb_build_object('status', 'pending_payment'), jsonb_build_object('status', 'abandoned')
  );
  return true;
end;
$$;

-- Stripe events ---------------------------------------------------------------------------------

-- Claims an event for processing inside the caller's transaction. Returns false when it was
-- already handled (any outcome but 'error'), so the caller does nothing. A new event is inserted
-- as 'error' and must be finished with finish_stripe_event before the transaction commits; a
-- previous 'error' is retried, with attempts + 1. Concurrent deliveries of one event queue on the
-- row lock, and the later one then sees the finished outcome.
create function public.claim_stripe_event(
  p_event_id    text,
  p_type        text,
  p_created     timestamptz,
  p_livemode    boolean,
  p_object_id   text
)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_claimed text;
begin
  insert into public.stripe_events as event (id, type, stripe_created_at, livemode, outcome, object_id)
  values (p_event_id, p_type, p_created, p_livemode, 'error', p_object_id)
  on conflict (id) do update
    set attempts = event.attempts + 1, object_id = excluded.object_id, processed_at = null
    where event.outcome = 'error'
  returning event.id into v_claimed;

  return v_claimed is not null;
end;
$$;

-- Records an event's final outcome, and returns the row each fulfilment function answers with.
create function public.finish_stripe_event(
  p_event_id         text,
  p_outcome          public.stripe_event_outcome,
  p_detail           text,
  p_registration_id  uuid,
  p_entered_status   public.registration_status
)
returns table (result text, review_detail text, entered_status public.registration_status)
language plpgsql
volatile
set search_path = ''
as $$
begin
  update public.stripe_events as event
  set outcome = p_outcome, detail = p_detail, registration_id = p_registration_id, processed_at = now()
  where event.id = p_event_id;

  return query select p_outcome::text, p_detail, p_entered_status;
end;
$$;

-- The answer for an event that was already handled
create function public.duplicate_stripe_event()
returns table (result text, review_detail text, entered_status public.registration_status)
language sql
immutable
set search_path = ''
as $$
  select 'duplicate'::text, null::text, null::public.registration_status;
$$;

-- checkout.session.completed: payment received.
-- Checks the registration exists, the mode, the payment status, the session, the currency and the
-- amount against the price snapshot; any mismatch is flagged 'needs_review' and changes nothing.
-- Then pending_payment moves to confirmed (non-members) or awaiting_verification (members).
create function public.apply_checkout_completed(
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
  v_registration  public.registrations;
  v_to            public.registration_status;
  v_resolution    text;
begin
  if not public.claim_stripe_event(p_event_id, 'checkout.session.completed', p_event_created, p_livemode, p_session_id) then
    return query select * from public.duplicate_stripe_event();
    return;
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'unknown_registration', null, null);
    return;
  end if;

  if v_registration.livemode <> p_livemode then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'livemode_mismatch', v_registration.id, null);
    return;
  end if;

  -- A paid Checkout Session always has a payment intent; '' is how the caller sends a missing one
  if p_payment_status is distinct from 'paid' or coalesce(p_payment_intent, '') = '' then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'payment_not_paid', v_registration.id, null);
    return;
  end if;

  if v_registration.stripe_checkout_session_id is not null and v_registration.stripe_checkout_session_id <> p_session_id then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'session_mismatch', v_registration.id, null);
    return;
  end if;

  if lower(p_currency) is distinct from lower(v_registration.currency) then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'currency_mismatch', v_registration.id, null);
    return;
  end if;

  if p_amount_total is distinct from v_registration.price_cents then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'amount_mismatch', v_registration.id, null);
    return;
  end if;

  v_to := case v_registration.audience when 'non_member' then 'confirmed' else 'awaiting_verification' end;
  v_resolution := public.resolve_registration_transition(v_registration.status, v_to, 'stripe_webhook');

  if v_resolution = 'already_done' then
    return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
    return;
  end if;

  if v_resolution = 'not_allowed' then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'transition_not_allowed', v_registration.id, null);
    return;
  end if;

  update public.registrations as registration
  set status = v_to,
      paid_at = now(),
      stripe_payment_intent_id = p_payment_intent,
      amount_paid_cents = p_amount_total,
      stripe_checkout_session_id = coalesce(registration.stripe_checkout_session_id, p_session_id)
  where registration.id = v_registration.id and registration.status = v_registration.status;

  insert into public.registration_audit_log (registration_id, actor, action, from_status, to_status, before, after, stripe_event_id)
  values (
    v_registration.id, 'stripe_webhook', 'payment_received', v_registration.status, v_to,
    jsonb_build_object('status', v_registration.status), jsonb_build_object('status', v_to), p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, v_to);
end;
$$;

-- checkout.session.expired: the person never paid, so the registration is abandoned and its
-- workshop place released straight away.
create function public.apply_checkout_expired(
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
  v_registration  public.registrations;
  v_resolution    text;
begin
  if not public.claim_stripe_event(p_event_id, 'checkout.session.expired', p_event_created, p_livemode, p_session_id) then
    return query select * from public.duplicate_stripe_event();
    return;
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'unknown_registration', null, null);
    return;
  end if;

  if v_registration.livemode <> p_livemode then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'livemode_mismatch', v_registration.id, null);
    return;
  end if;

  if v_registration.stripe_checkout_session_id is not null and v_registration.stripe_checkout_session_id <> p_session_id then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'session_mismatch', v_registration.id, null);
    return;
  end if;

  v_resolution := public.resolve_registration_transition(v_registration.status, 'abandoned', 'stripe_webhook');

  if v_resolution = 'already_done' then
    return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
    return;
  end if;

  if v_resolution = 'not_allowed' then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'transition_not_allowed', v_registration.id, null);
    return;
  end if;

  update public.registrations as registration
  set status = 'abandoned'
  where registration.id = v_registration.id and registration.status = v_registration.status;

  insert into public.registration_audit_log (registration_id, actor, action, from_status, to_status, before, after, stripe_event_id)
  values (
    v_registration.id, 'stripe_webhook', 'checkout_abandoned', v_registration.status, 'abandoned',
    jsonb_build_object('status', v_registration.status), jsonb_build_object('status', 'abandoned'), p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, 'abandoned');
end;
$$;

-- charge.refunded: records how much has been refunded (Stripe sends the running total).
-- A full refund moves the registration to 'refunded'. A partial refund keeps the status and is
-- flagged for review, since it's a GANZ decision (P2-03 item 1). Out-of-order events keep the
-- highest amount seen. Covers refunds made from the Stripe dashboard as well as from the admin.
-- The caller has already matched the payment intent to a registration (see webhook.server.ts).
create function public.apply_charge_refunded(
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
  v_registration  public.registrations;
  v_refunded      integer;
  v_resolution    text;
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

  if p_amount_refunded is null or p_amount_refunded <= 0 or p_amount_refunded > v_registration.amount_paid_cents then
    return query select * from public.finish_stripe_event(p_event_id, 'needs_review', 'amount_mismatch', v_registration.id, null);
    return;
  end if;

  v_refunded := greatest(v_registration.refunded_amount_cents, p_amount_refunded);

  -- Partial refund: record the amount, keep the status
  if v_refunded < v_registration.amount_paid_cents then
    if v_refunded = v_registration.refunded_amount_cents then
      return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, null);
      return;
    end if;

    update public.registrations as registration
    set refunded_amount_cents = v_refunded, refunded_at = coalesce(registration.refunded_at, now())
    where registration.id = v_registration.id;

    insert into public.registration_audit_log (registration_id, actor, action, from_status, to_status, before, after, stripe_event_id)
    values (
      v_registration.id, 'stripe_webhook', 'partial_refund_recorded', v_registration.status, v_registration.status,
      jsonb_build_object('refunded_amount_cents', v_registration.refunded_amount_cents),
      jsonb_build_object('refunded_amount_cents', v_refunded),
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

  insert into public.registration_audit_log (registration_id, actor, action, from_status, to_status, before, after, stripe_event_id)
  values (
    v_registration.id, 'stripe_webhook', 'refund_recorded', v_registration.status, 'refunded',
    jsonb_build_object('status', v_registration.status, 'refunded_amount_cents', v_registration.refunded_amount_cents),
    jsonb_build_object('status', 'refunded', 'refunded_amount_cents', v_refunded),
    p_event_id
  );

  return query select * from public.finish_stripe_event(p_event_id, 'processed', null, v_registration.id, 'refunded');
end;
$$;

-- Grants --------------------------------------------------------------------------------------

-- New functions are executable by everyone by default; these are for the secret key only
revoke execute on function public.resolve_registration_transition(public.registration_status, public.registration_status, public.audit_actor) from public, anon, authenticated;
revoke execute on function public.create_pending_registration(
  public.membership_choice, public.ticket_option, public.price_tier, text, text, public.dietary_requirement[],
  text, text, text, boolean, text, text, public.gestalt_connection, public.heard_about, text, text, text, text
) from public, anon, authenticated;
revoke execute on function public.abandon_unstarted_checkout(uuid) from public, anon, authenticated;
revoke execute on function public.claim_stripe_event(text, text, timestamptz, boolean, text) from public, anon, authenticated;
revoke execute on function public.finish_stripe_event(text, public.stripe_event_outcome, text, uuid, public.registration_status) from public, anon, authenticated;
revoke execute on function public.duplicate_stripe_event() from public, anon, authenticated;
revoke execute on function public.apply_checkout_completed(text, timestamptz, boolean, uuid, text, text, integer, text, text) from public, anon, authenticated;
revoke execute on function public.apply_checkout_expired(text, timestamptz, boolean, uuid, text) from public, anon, authenticated;
revoke execute on function public.apply_charge_refunded(text, timestamptz, boolean, text, text, integer, text) from public, anon, authenticated;

grant execute on function public.resolve_registration_transition(public.registration_status, public.registration_status, public.audit_actor) to service_role;
grant execute on function public.create_pending_registration(
  public.membership_choice, public.ticket_option, public.price_tier, text, text, public.dietary_requirement[],
  text, text, text, boolean, text, text, public.gestalt_connection, public.heard_about, text, text, text, text
) to service_role;
grant execute on function public.abandon_unstarted_checkout(uuid) to service_role;
grant execute on function public.claim_stripe_event(text, text, timestamptz, boolean, text) to service_role;
grant execute on function public.finish_stripe_event(text, public.stripe_event_outcome, text, uuid, public.registration_status) to service_role;
grant execute on function public.duplicate_stripe_event() to service_role;
grant execute on function public.apply_checkout_completed(text, timestamptz, boolean, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.apply_checkout_expired(text, timestamptz, boolean, uuid, text) to service_role;
grant execute on function public.apply_charge_refunded(text, timestamptz, boolean, text, text, integer, text) to service_role;
