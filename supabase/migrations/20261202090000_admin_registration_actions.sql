-- P2-21: the groundwork for admin actions on a registration (approve, reject, cancel, correct).
--
-- Admins can't write the registration tables (see the registrations migration), so every admin
-- action is a security definer function that checks is_admin() itself, changes the registration
-- with a compare-and-set on its status, and writes the audit entry in the same transaction.
-- write_registration_audit below is the one place those functions write that entry from.

-- A reason typed by the admin, e.g. why a membership couldn't be verified (P2-23) or why a
-- registration was cancelled (P2-24). Free text from GANZ, never a copy of a private detail.
alter table public.registration_audit_log
  add column reason text check (reason <> '' and length(reason) <= 500);

-- Writes one audit entry. Called only from other functions (admin actions, and any later
-- fulfilment code); nobody can execute it directly.
--
-- The admin's user id comes from auth.uid(), never from a parameter, so an entry can't be
-- attributed to someone else. p_before / p_after must only hold the allowlisted fields
-- (AUDITABLE_FIELDS in src/lib/registration/audit.ts) or '[redacted]' for a private detail.
create function public.write_registration_audit(
  p_registration_id  uuid,
  p_actor            public.audit_actor,
  p_action           public.audit_action,
  p_from_status      public.registration_status,
  p_to_status        public.registration_status,
  p_before           jsonb default '{}',
  p_after            jsonb default '{}',
  p_reason           text default null,
  p_stripe_event_id  text default null
)
returns bigint
language sql
volatile
set search_path = ''
as $$
  insert into public.registration_audit_log (
    registration_id, actor, actor_user_id, action, from_status, to_status, before, after, reason, stripe_event_id
  ) values (
    p_registration_id,
    p_actor,
    case when p_actor = 'admin' then auth.uid() end,
    p_action,
    p_from_status,
    p_to_status,
    coalesce(p_before, '{}'),
    coalesce(p_after, '{}'),
    nullif(btrim(p_reason), ''),
    p_stripe_event_id
  )
  returning id;
$$;

revoke execute on function public.write_registration_audit(
  uuid, public.audit_actor, public.audit_action, public.registration_status, public.registration_status, jsonb, jsonb, text, text
) from public, anon, authenticated;
