-- P2-15c: an overall conference cap and a stop-sales switch (Michelle, 30 Nov).
--
-- The venue holds 202, minus 20 complimentary tickets: 182 places shared by every conference ticket
-- (Conference only and Conference + Workshop, members and non-members). The workshop keeps its own
-- cap (56), but the bundle can never sell more than what's left of the 182, so the bundle's places
-- left are the smaller of the two.
--
-- sales_paused lets GANZ stop all ticket sales at any time and turn them back on.
--
-- Neither column is in the column grants (authenticated can't update them directly);
-- save_conference_capacity and save_sales_paused below are the only way to change them, so every
-- change is checked and recorded in pricing_audit_log, like save_workshop_capacity.

alter table public.registration_settings
  add column conference_capacity integer not null default 182 check (conference_capacity >= 0),
  add column sales_paused boolean not null default false;

comment on column public.registration_settings.conference_capacity is
  'Total places across every conference ticket (both options, all four prices each). Changed only through save_conference_capacity().';
comment on column public.registration_settings.sales_paused is
  'True stops every new registration (create_pending_registration refuses with sales_paused). Changed only through save_sales_paused().';

-- Places left -------------------------------------------------------------------------------------

-- Places left across every conference ticket, for the public ticket cards and the form.
-- Security definer so anon gets the count without being able to read any registration.
create function public.conference_places_left()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(
    settings.conference_capacity - (
      select count(*)::integer
      from public.registrations as registration
      where public.registration_holds_place(registration.status, registration.checkout_expires_at)
    ),
    0
  )
  from public.registration_settings as settings;
$$;

-- Places left on conference + workshop: its own cap, but never more than what's left overall
-- (Michelle's example: 140 Conference only sold leaves 42 for the bundle).
create or replace function public.workshop_places_left()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select least(
    greatest(
      settings.workshop_capacity - (
        select count(*)::integer
        from public.registrations as registration
        where registration.ticket_option = 'conference_workshop'
          and public.registration_holds_place(registration.status, registration.checkout_expires_at)
      ),
      0
    ),
    public.conference_places_left()
  )
  from public.registration_settings as settings;
$$;

-- Places taken overall and on conference + workshop, for the pages: the public figures and the
-- admin editors are both worked out from these and the caps (placesLeft() in
-- src/lib/registration/pricing.ts mirrors the two functions above). Counts only, never rows.
create function public.places_taken()
returns table (conference integer, workshop integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    count(*)::integer,
    (count(*) filter (where registration.ticket_option = 'conference_workshop'))::integer
  from public.registrations as registration
  where public.registration_holds_place(registration.status, registration.checkout_expires_at);
$$;

revoke execute on function public.conference_places_left() from public;
grant execute on function public.conference_places_left() to anon, authenticated, service_role;
revoke execute on function public.places_taken() from public;
grant execute on function public.places_taken() to anon, authenticated, service_role;

-- create_pending_registration, with the overall cap and the stop-sales switch --------------------

-- Same signature as 20261130090000, so the grants carry over. Two changes:
-- 1. sales_paused is checked straight after the settings lock, before the dedupe reuse, so a paused
--    sale can't hand back an existing Checkout Session either.
-- 2. Every ticket counts towards conference_capacity ('conference_sold_out'); the bundle then also
--    has to fit its own workshop_capacity ('sold_out').
--
-- Raises 'sales_paused', 'tier_changed', 'price_unavailable', 'conference_sold_out' or 'sold_out'
-- (SQLSTATE P0001). Mirrors PENDING_REGISTRATION_ERRORS in src/lib/registration/model.ts.
create or replace function public.create_pending_registration(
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
  v_settings           public.registration_settings;
  v_price              public.ticket_prices;
  v_conference_taken   integer;
  v_workshop_taken     integer;
  v_registration       public.registrations;
begin
  select * into v_settings from public.registration_settings as settings where settings.id for update;

  if v_settings.sales_paused then
    raise exception 'sales_paused' using errcode = 'P0001';
  end if;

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

  select
    count(*)::integer,
    (count(*) filter (where registration.ticket_option = 'conference_workshop'))::integer
  into v_conference_taken, v_workshop_taken
  from public.registrations as registration
  where public.registration_holds_place(registration.status, registration.checkout_expires_at);

  if v_conference_taken >= v_settings.conference_capacity then
    raise exception 'conference_sold_out' using errcode = 'P0001';
  end if;

  if p_ticket_option = 'conference_workshop' and v_workshop_taken >= v_settings.workshop_capacity then
    raise exception 'sold_out' using errcode = 'P0001';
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

-- Admin saves ---------------------------------------------------------------------------------

-- Saves the "Conference places" control in Admin -> Tickets. Returns the number of changes
-- (0 when the cap is already p_capacity, which writes nothing).
--
-- Same shape as save_workshop_capacity: locks the settings row so the count can't change between
-- the check and the update, and refuses a cap below the places already taken (every ticket that
-- registration_holds_place()). 500 is a sanity limit against typos, mirrored by
-- CONFERENCE_CAPACITY_MAX in src/lib/registration/config.ts.
--
-- Raises (42501) 'not_admin', or (22023) 'invalid_capacity' / 'capacity_below_taken'.
create function public.save_conference_capacity(p_capacity integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_settings      public.registration_settings;
  v_places_taken  integer;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if p_capacity is null or p_capacity < 0 or p_capacity > 500 then
    raise exception 'invalid_capacity' using errcode = '22023';
  end if;

  select * into v_settings from public.registration_settings as settings where settings.id for update;

  if v_settings.conference_capacity = p_capacity then
    return 0;
  end if;

  select count(*)::integer into v_places_taken
  from public.registrations as registration
  where public.registration_holds_place(registration.status, registration.checkout_expires_at);

  if p_capacity < v_places_taken then
    raise exception 'capacity_below_taken' using errcode = '22023';
  end if;

  update public.registration_settings as settings set conference_capacity = p_capacity where settings.id;

  insert into public.pricing_audit_log (ticket_price_id, before, after, changed_by)
  values (
    null,
    jsonb_build_object('conference_capacity', v_settings.conference_capacity),
    jsonb_build_object('conference_capacity', p_capacity),
    v_user
  );

  return 1;
end;
$$;

-- Pauses or resumes every ticket sale. Returns the number of changes (0 when it's already set).
-- Locks the settings row, so a registration being created right now either finishes before the
-- pause or is refused by it.
--
-- Raises (42501) 'not_admin', or (22023) 'invalid_setting' for a null.
create function public.save_sales_paused(p_paused boolean)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_settings  public.registration_settings;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if p_paused is null then
    raise exception 'invalid_setting' using errcode = '22023';
  end if;

  select * into v_settings from public.registration_settings as settings where settings.id for update;

  if v_settings.sales_paused = p_paused then
    return 0;
  end if;

  update public.registration_settings as settings set sales_paused = p_paused where settings.id;

  insert into public.pricing_audit_log (ticket_price_id, before, after, changed_by)
  values (
    null,
    jsonb_build_object('sales_paused', v_settings.sales_paused),
    jsonb_build_object('sales_paused', p_paused),
    v_user
  );

  return 1;
end;
$$;

revoke execute on function public.save_conference_capacity(integer) from public, anon;
grant execute on function public.save_conference_capacity(integer) to authenticated;
revoke execute on function public.save_sales_paused(boolean) from public, anon;
grant execute on function public.save_sales_paused(boolean) to authenticated;
