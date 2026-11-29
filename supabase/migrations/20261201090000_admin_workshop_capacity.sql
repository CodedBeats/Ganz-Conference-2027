-- P2-15b: GANZ set the Conference + Workshop cap themselves in Admin -> Tickets.
--
-- Until now workshop_capacity could only change through a migration. It stays out of the column
-- grants (authenticated can't update it directly); save_workshop_capacity below is the only way to
-- change it, so every change is checked and recorded in pricing_audit_log.

-- 56 places (Michelle, 25 Nov): 60 in total, minus 4 held for the organisers.
update public.registration_settings as settings set workshop_capacity = 56 where settings.id;

comment on column public.registration_settings.workshop_capacity is
  'Total places on conference + workshop across all four of its prices. Changed only through save_workshop_capacity().';

-- Saves the "Conference + Workshop places" control in Admin -> Tickets. Returns the number of
-- changes (0 when the cap is already p_capacity, which writes nothing).
--
-- Locks the settings row like create_pending_registration does, so the places-taken count can't
-- change between the check and the update. The cap can't go below the places already taken (the
-- same registration_holds_place() rule checkout uses), so it can never leave more people holding
-- places than the cap allows. 200 is a sanity limit against typos, mirrored by
-- WORKSHOP_CAPACITY_MAX in src/lib/registration/config.ts.
--
-- Security definer so the update and its audit row can't be separated; it checks is_admin() itself.
-- Raises (42501) 'not_admin', or (22023) 'invalid_capacity' / 'capacity_below_taken'.
create function public.save_workshop_capacity(p_capacity integer)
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

  if p_capacity is null or p_capacity < 0 or p_capacity > 200 then
    raise exception 'invalid_capacity' using errcode = '22023';
  end if;

  select * into v_settings from public.registration_settings as settings where settings.id for update;

  if v_settings.workshop_capacity = p_capacity then
    return 0;
  end if;

  select count(*)::integer into v_places_taken
  from public.registrations as registration
  where registration.ticket_option = 'conference_workshop'
    and public.registration_holds_place(registration.status, registration.checkout_expires_at);

  if p_capacity < v_places_taken then
    raise exception 'capacity_below_taken' using errcode = '22023';
  end if;

  update public.registration_settings as settings set workshop_capacity = p_capacity where settings.id;

  insert into public.pricing_audit_log (ticket_price_id, before, after, changed_by)
  values (
    null,
    jsonb_build_object('workshop_capacity', v_settings.workshop_capacity),
    jsonb_build_object('workshop_capacity', p_capacity),
    v_user
  );

  return 1;
end;
$$;

revoke execute on function public.save_workshop_capacity(integer) from public, anon;
grant execute on function public.save_workshop_capacity(integer) to authenticated;
