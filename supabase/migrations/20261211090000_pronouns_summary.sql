-- Pronouns on the admin Summary page.
--
-- registrations.pronouns stays free text, because it's printed on the name badge as given. The form
-- now offers she/her, he/him and they/them, which it stores exactly as written, plus Other, which
-- stores whatever the person typed. This adds a 'pronouns' category to attendee_summary that sorts the
-- text back into those choices:
--   * one of the three, ignoring case and spaces (so a typed 'She / Her' counts as she/her),
--   * 'other' for anything else typed (admins read it on the attendee's page or in the CSV),
--   * null for no answer.
-- PRONOUN_OPTIONS in src/lib/registration/options.ts mirrors the list. The typed text itself is
-- never returned.
--
-- Everything else is unchanged from 20261210090000. The signature and return type are the same, so
-- `create or replace` swaps the body in place and keeps the existing grants (re-stated below anyway).
create or replace function public.attendee_summary(p_include_test boolean default true)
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
      registration.heard_about,
      case
        when registration.pronouns is null then null
        when lower(regexp_replace(registration.pronouns, '\s', '', 'g')) in ('she/her', 'he/him', 'they/them')
          then lower(regexp_replace(registration.pronouns, '\s', '', 'g'))
        else 'other'
      end as pronouns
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
  select 'pronouns', coming.pronouns, count(*)::integer
    from coming group by coming.pronouns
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
