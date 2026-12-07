-- P2-24d: the numbers on the admin Summary page (/admin/summary), counted in the database rather
-- than by loading every row.
--
-- Counts only the people who are coming: confirmed, awaiting_verification and approved (the paid
-- statuses registration_holds_place() counts; COMING_STATUSES in src/lib/registration/attendees.ts
-- mirrors this list). Unpaid, refunded, rejected and cancelled registrations are left out.
--
-- Returns one row per (category, value) with how many attendees have it. A null value means no
-- answer: an optional question left blank, or (for dietary) no private details on record, i.e.
-- deleted after the conference. Dietary is multi-select, so its counts can add up to more than the
-- attendee total. The free-text answers (dietary_details, access_requirements) are never read.
--
-- Raises (42501) 'not_admin' for anyone but the admin.
create function public.attendee_summary(p_include_test boolean default true)
returns table (category text, value text, attendees integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  return query
  with coming as (
    select
      registration.id,
      registration.ticket_option,
      registration.tier,
      registration.membership_choice,
      registration.connection_to_gestalt,
      registration.heard_about
    from public.registrations as registration
    where registration.status in ('confirmed', 'awaiting_verification', 'approved')
      and (p_include_test or registration.livemode)
  )
  select 'ticket_option', coming.ticket_option::text, count(*)::integer
    from coming group by coming.ticket_option
  union all
  select 'tier', coming.tier::text, count(*)::integer
    from coming group by coming.tier
  union all
  select 'membership_choice', coming.membership_choice::text, count(*)::integer
    from coming group by coming.membership_choice
  union all
  select 'connection_to_gestalt', coming.connection_to_gestalt::text, count(*)::integer
    from coming group by coming.connection_to_gestalt
  union all
  select 'heard_about', coming.heard_about::text, count(*)::integer
    from coming group by coming.heard_about
  union all
  select 'dietary', choice.dietary::text, count(distinct coming.id)::integer
    from coming
    left join public.registration_private_details as details on details.registration_id = coming.id
    left join lateral unnest(details.dietary) as choice (dietary) on true
    group by choice.dietary;
end;
$$;

revoke execute on function public.attendee_summary(boolean) from public, anon;
grant execute on function public.attendee_summary(boolean) to authenticated;
