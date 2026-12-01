-- P2-22: GANZ approve a member's registration once they've checked the membership.
--
-- approve_membership is the only way to approve. Like every admin action it's security definer,
-- checks is_admin() itself, changes the registration with a compare-and-set on its status and
-- writes the audit entry (write_registration_audit) in the same transaction.

-- Approves a registration that is awaiting a membership check.
--
-- Returns (applied, status). A registration that isn't awaiting the check any more (already
-- approved, or moved on some other way) comes back as (false, its current status) and nothing is
-- written, so a double-click or a stale page is harmless and the caller can show the real status.
-- The row lock makes two approvals at once queue: the second one sees 'approved' and does nothing.
--
-- Raises (42501) 'not_admin', or (P0001) 'not_found' for an id that doesn't exist.
create function public.approve_membership(p_registration_id uuid)
returns table (applied boolean, status public.registration_status)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_registration  public.registrations;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if v_registration.status <> 'awaiting_verification' then
    return query select false, v_registration.status;
    return;
  end if;

  -- The transition table is the source of truth (TRANSITIONS in status.ts); this can only fail if
  -- the two have drifted, which tests/db checks
  if public.resolve_registration_transition(v_registration.status, 'approved', 'admin') <> 'apply' then
    raise exception 'transition_not_allowed' using errcode = 'P0001';
  end if;

  update public.registrations as registration
  set status = 'approved', membership_decided_at = now(), membership_decided_by = v_user
  where registration.id = v_registration.id and registration.status = 'awaiting_verification';

  perform public.write_registration_audit(
    v_registration.id, 'admin', 'membership_approved', 'awaiting_verification', 'approved',
    jsonb_build_object('status', 'awaiting_verification'), jsonb_build_object('status', 'approved')
  );

  return query select true, 'approved'::public.registration_status;
end;
$$;

revoke execute on function public.approve_membership(uuid) from public, anon;
grant execute on function public.approve_membership(uuid) to authenticated;
