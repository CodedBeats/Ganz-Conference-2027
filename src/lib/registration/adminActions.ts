"use server";

/**
 * Admin actions on a single registration, from the attendee detail page (P2-22 onwards).
 *
 * @remarks
 * Every export is a Server Action, which makes it a public POST endpoint: each one re-checks the
 * caller is an admin, and the database function it calls checks again (`not_admin`), so neither
 * check alone is load-bearing. The function also decides whether the move is allowed from the
 * registration's current status and writes the audit entry; nothing here touches the tables.
 *
 * After a change, `revalidatePath("/admin", "layout")` refreshes the detail page, the attendee list
 * and the awaiting-verification badge in the admin navigation (the layout doesn't re-render on
 * client navigation otherwise).
 */

import { revalidatePath } from "next/cache";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { handleError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { registrationActionSchema, type RegistrationActionInput, type RegistrationActionResult } from "./adminActions.shared";
import { REGISTRATION_STATUSES } from "./status";
import { queueStatusEmails } from "./statusEmails.server";

const failure = (message: string, hint: string | null): RegistrationActionResult => ({
    ok: false,
    error: { message, hint, code: null, codeMeaning: null },
});

const SIGNED_OUT = failure(
    "Your session has expired, so you're no longer signed in.",
    "Sign in again in a new tab at /login, then come back to this tab and try again.",
);
const NO_PERMISSION = failure(
    "Your account doesn't have permission to change registrations.",
    "Sign in with the admin account, then try again.",
);
const NOT_FOUND = failure("This registration couldn't be found.", "It may have been deleted. Go back to the attendee list and refresh it.");

/** Copy for the refusals the admin registration functions raise; anything else goes through {@link handleError}. */
function toActionError(error: { code?: string; message: string }, context: string): RegistrationActionResult {
    switch (error.message) {
        case "not_admin":
            return NO_PERMISSION;
        case "not_found":
            return NOT_FOUND;
        default:
            return { ok: false, error: handleError(error, context) };
    }
}

/**
 * Approves a member's registration once GANZ have checked the membership.
 *
 * @remarks
 * `approve_membership` only moves a registration from `awaiting_verification`; anything else comes
 * back as `applied: false` with the current status, so a second click or a stale page changes
 * nothing. The "membership approved" email is asked for only when this call made the change.
 */
export async function approveMembership(input: RegistrationActionInput): Promise<RegistrationActionResult> {
    const context = "admin:approveMembership";
    const user = await getCurrentUser();
    if (!user) return SIGNED_OUT;
    if (!isAdminUser(user)) {
        console.warn(`[${context}] rejected non-admin caller ${user.id}`);
        return NO_PERMISSION;
    }

    const parsed = registrationActionSchema.safeParse(input);
    if (!parsed.success) return NOT_FOUND;
    const { registrationId } = parsed.data;

    try {
        const supabase = await createClient();
        const { data, error } = await supabase.rpc("approve_membership", { p_registration_id: registrationId });
        if (error) return toActionError(error, context);

        const row = data[0];
        const status = REGISTRATION_STATUSES.find((known) => known === row?.status);
        if (!row || !status) return { ok: false, error: handleError(new Error("approve_membership returned no status"), context) };

        if (row.applied) {
            console.log(`[${context}] ${registrationId} approved by ${user.id}`);
            queueStatusEmails(registrationId, "approved", "admin");
        }
        revalidatePath("/admin", "layout");
        return { ok: true, applied: row.applied, status };
    } catch (error) {
        return { ok: false, error: handleError(error, context) };
    }
}
