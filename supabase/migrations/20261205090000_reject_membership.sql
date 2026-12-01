-- P2-23 (a): when a membership can't be verified and the person neither joins GANZ nor pays the
-- difference within 24 hours, GANZ reject it and the payment is refunded in full.
--
-- The refund itself is made by server code with the secret key before this runs (so a Stripe error
-- leaves the registration untouched). reject_membership then records the decision and the reason.
-- The final 'refunded' status comes from the charge.refunded webhook, as for every refund; until
-- then the admin pages show the registration as "Refund processing".

-- Records that GANZ couldn't verify a membership, after its refund has been sent to Stripe.
--
-- Returns (applied, status):
--   - awaiting_verification: moves to 'rejected', records who decided and when, and audits
--     'membership_rejected' with the reason and the Stripe refund id. (true, 'rejected')
--   - 'refunded' with no decision recorded yet: the refund's webhook got here first, so the decision
--     and reason are recorded without moving the status. (true, 'refunded')
--   - anything else: nothing is written. (false, current status)
--
-- Raises (42501) 'not_admin', or (P0001) 'not_found'.
create function public.reject_membership(p_registration_id uuid, p_reason text default null, p_refund_id text default null)
returns table (applied boolean, status public.registration_status)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user          uuid := auth.uid();
  v_registration  public.registrations;
  v_after         jsonb;
begin
  if v_user is null or not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into v_registration from public.registrations as registration where registration.id = p_registration_id for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  v_after := case when p_refund_id is null then '{}'::jsonb else jsonb_build_object('refund_id', p_refund_id) end;

  if v_registration.status = 'awaiting_verification' then
    if public.resolve_registration_transition(v_registration.status, 'rejected', 'admin') <> 'apply' then
      raise exception 'transition_not_allowed' using errcode = 'P0001';
    end if;

    update public.registrations as registration
    set status = 'rejected', membership_decided_at = now(), membership_decided_by = v_user
    where registration.id = v_registration.id and registration.status = 'awaiting_verification';

    perform public.write_registration_audit(
      v_registration.id, 'admin', 'membership_rejected', 'awaiting_verification', 'rejected',
      jsonb_build_object('status', 'awaiting_verification'),
      v_after || jsonb_build_object('status', 'rejected'),
      p_reason
    );

    return query select true, 'rejected'::public.registration_status;
    return;
  end if;

  if v_registration.status = 'refunded' and v_registration.membership_decided_at is null then
    update public.registrations as registration
    set membership_decided_at = now(), membership_decided_by = v_user
    where registration.id = v_registration.id;

    perform public.write_registration_audit(
      v_registration.id, 'admin', 'membership_rejected', null, null, '{}'::jsonb, v_after, p_reason
    );

    return query select true, 'refunded'::public.registration_status;
    return;
  end if;

  return query select false, v_registration.status;
end;
$$;

revoke execute on function public.reject_membership(uuid, text, text) from public, anon;
grant execute on function public.reject_membership(uuid, text, text) to authenticated;
