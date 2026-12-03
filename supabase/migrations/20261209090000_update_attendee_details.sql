-- P2-24: GANZ change who a ticket is for (a transfer the refund policy allows on written request),
-- or correct a name or email, without a developer.
--
-- GANZ keep the written request themselves (Michelle, 30 Nov); the site only records the change in
-- the audit log (old and new values, who, when, and an optional note). Only the attendee's name and
-- email change: never the payment, the price, or the membership name and email GANZ checked.

-- Changes a registration's attendee name and email.
--
-- Returns (applied, status). Nothing changed (the same name and email after trimming, and the email
-- lower-cased like the form does) comes back as (false, status) with nothing written.
--
-- Raises (42501) 'not_admin', (P0001) 'not_found', (P0001) 'not_paid' for a registration that was
-- never paid (pending or abandoned: nothing to transfer), or (22023) 'invalid_details' for a blank
-- name or email. The table's own checks still apply (lengths, email shape: 23514).
create function public.update_attendee_details(
  p_registration_id  uuid,
  p_full_name        text,
  p_email            text,
  p_reason           text default null
)
returns table (applied boolean, status public.registration_status)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_registration  public.registrations;
  v_name          text := btrim(p_full_name);
  v_email         text := lower(btrim(p_email));
  v_before        jsonb := '{}'::jsonb;
  v_after         jsonb := '{}'::jsonb;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if coalesce(v_name, '') = '' or coalesce(v_email, '') = '' then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if v_registration.status in ('pending_payment', 'abandoned') then
    raise exception 'not_paid' using errcode = 'P0001';
  end if;

  -- Only the fields that changed go in the audit snapshots (like auditSnapshot in audit.ts)
  if v_registration.full_name is distinct from v_name then
    v_before := v_before || jsonb_build_object('full_name', v_registration.full_name);
    v_after := v_after || jsonb_build_object('full_name', v_name);
  end if;
  if v_registration.email is distinct from v_email then
    v_before := v_before || jsonb_build_object('email', v_registration.email);
    v_after := v_after || jsonb_build_object('email', v_email);
  end if;

  if v_after = '{}'::jsonb then
    return query select false, v_registration.status;
    return;
  end if;

  update public.registrations as registration
  set full_name = v_name, email = v_email
  where registration.id = v_registration.id;

  perform public.write_registration_audit(
    v_registration.id, 'admin', 'attendee_details_corrected', null, null, v_before, v_after, p_reason
  );

  return query select true, v_registration.status;
end;
$$;

revoke execute on function public.update_attendee_details(uuid, text, text, text) from public, anon;
grant execute on function public.update_attendee_details(uuid, text, text, text) to authenticated;
