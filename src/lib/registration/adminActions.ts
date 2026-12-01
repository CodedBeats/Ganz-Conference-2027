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
import type { User } from "@supabase/supabase-js";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { handleError, type HandledError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe/server";
import { createClient } from "@/lib/supabase/server";
import {
    registrationActionSchema,
    type DifferenceLinkResult,
    type RegistrationActionInput,
    type RegistrationActionResult,
} from "./adminActions.shared";
import { siteOrigin } from "./checkout";
import { buildDifferenceCheckoutParams, differenceIdempotencyKey, differenceLinkExpiry } from "./difference";
import { closeOpenDifferenceLink } from "./difference.server";
import { toCents } from "./money";
import { REGISTRATION_STATUSES } from "./status";
import { queueStatusEmails } from "./statusEmails.server";

const failure = (message: string, hint: string | null): { ok: false; error: HandledError } => ({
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

const NOT_AWAITING = failure(
    "This registration isn't waiting for a membership check any more.",
    "Someone may have just changed it. Refresh the page to see its current status.",
);
const DIFFERENCE_PAID = failure(
    "They've just paid the difference to the non-member price.",
    "Nothing was changed. Refresh the page in a moment: once Stripe confirms the payment, the registration shows as Confirmed.",
);

/** Copy for the refusals the admin registration functions raise; anything else goes through {@link handleError}. */
function toActionError(error: { code?: string; message: string }, context: string): { ok: false; error: HandledError } {
    switch (error.message) {
        case "not_admin":
            return NO_PERMISSION;
        case "not_found":
            return NOT_FOUND;
        case "not_awaiting_verification":
            return NOT_AWAITING;
        case "no_difference":
            return failure("The non-member price isn't higher than what they paid, so there's no difference to charge.", "Check the prices in Admin -> Tickets.");
        case "price_unavailable":
            return failure("The non-member price for this ticket couldn't be found.", "Check the prices in Admin -> Tickets, then try again.");
        case "amount_changed":
            return failure("The prices changed while the link was being made.", "Refresh the page to see the new difference, then try again.");
        case "link_already_open":
            return failure("There's already a link waiting to be paid.", "Refresh the page to see it.");
        case "livemode_mismatch":
            return failure(
                "This registration and the site's Stripe account aren't in the same mode (test or live).",
                "A test registration can only be charged with test payments. Ask your developer if this keeps happening.",
            );
        default:
            return { ok: false, error: handleError(error, context) };
    }
}

/** The signed-in admin, or the failure to return. */
async function requireAdminCaller(context: string): Promise<{ ok: true; user: User } | { ok: false; error: HandledError }> {
    const user = await getCurrentUser();
    if (!user) return SIGNED_OUT;
    if (!isAdminUser(user)) {
        console.warn(`[${context}] rejected non-admin caller ${user.id}`);
        return NO_PERMISSION;
    }
    return { ok: true, user };
}

/**
 * Approves a member's registration once GANZ have checked the membership.
 *
 * @remarks
 * `approve_membership` only moves a registration from `awaiting_verification`; anything else comes
 * back as `applied: false` with the current status, so a second click or a stale page changes
 * nothing. The "membership approved" email is asked for only when this call made the change.
 *
 * An open "pay the difference" link is closed first (someone who joined GANZ instead shouldn't be
 * able to pay it afterwards). If they've just paid it, nothing is approved.
 */
export async function approveMembership(input: RegistrationActionInput): Promise<RegistrationActionResult> {
    const context = "admin:approveMembership";
    const caller = await requireAdminCaller(context);
    if (!caller.ok) return caller;
    const { user } = caller;

    const parsed = registrationActionSchema.safeParse(input);
    if (!parsed.success) return NOT_FOUND;
    const { registrationId } = parsed.data;

    try {
        const supabase = await createClient();

        const link = await closeOpenDifferenceLink(supabase, registrationId, context);
        if (link.kind === "paid") return DIFFERENCE_PAID;
        if (link.kind === "error") return failure(link.message, "Nothing was approved. Try again in a moment.");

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

/**
 * Makes a Stripe link for the person to pay the difference to the non-member price (P2-23b).
 *
 * @remarks
 * For a member whose membership GANZ couldn't confirm. The amount comes from
 * `membership_difference_quote` (the non-member price at the registration's own tier, minus what
 * they paid). The link lasts just under 24 hours, which is also their deadline to join GANZ or pay.
 * GANZ send it to the person themselves (until P2-19 emails it).
 *
 * The session is created first and then recorded by `record_difference_checkout`, which re-checks
 * the status, the amount and that no other link is open. If recording fails, the session is expired
 * straight away, so a link that isn't on the registration can never be paid.
 */
export async function requestMembershipDifference(input: RegistrationActionInput): Promise<DifferenceLinkResult> {
    const context = "admin:requestMembershipDifference";
    const caller = await requireAdminCaller(context);
    if (!caller.ok) return caller;

    const parsed = registrationActionSchema.safeParse(input);
    if (!parsed.success) return NOT_FOUND;
    const { registrationId } = parsed.data;

    try {
        const supabase = await createClient();

        const quote = await supabase.rpc("membership_difference_quote", { p_registration_id: registrationId });
        if (quote.error) return toActionError(quote.error, context);
        const amounts = quote.data[0];
        if (!amounts) return { ok: false, error: handleError(new Error("membership_difference_quote returned no row"), context) };

        const registration = await supabase
            .from("registrations")
            .select("public_ref, email, ticket_option, tier, price_cents, livemode")
            .eq("id", registrationId)
            .maybeSingle();
        if (registration.error) return { ok: false, error: handleError(registration.error, context) };
        if (!registration.data) return NOT_FOUND;
        const row = registration.data;

        const connection = getStripe();
        if (!connection) return failure("Stripe isn't set up on this site, so a payment link can't be made.", "Ask your developer to check the Stripe settings.");
        if ((connection.mode === "live") !== row.livemode) return toActionError({ message: "livemode_mismatch" }, context);

        const expiresAt = differenceLinkExpiry(new Date());
        const params = buildDifferenceCheckoutParams(
            {
                registrationId,
                publicRef: row.public_ref,
                email: row.email,
                ticketOption: row.ticket_option,
                tier: row.tier,
                amount: toCents(amounts.amount_cents),
                fullPrice: toCents(amounts.full_price_cents),
                memberPrice: toCents(row.price_cents),
                expiresAt,
            },
            siteOrigin(process.env),
        );
        const session = await connection.stripe.checkout.sessions.create(params, {
            idempotencyKey: differenceIdempotencyKey(registrationId, crypto.randomUUID()),
        });
        if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");

        const recorded = await supabase.rpc("record_difference_checkout", {
            p_registration_id: registrationId,
            p_session_id: session.id,
            p_checkout_url: session.url,
            p_amount_cents: amounts.amount_cents,
            p_expires_at: expiresAt.toISOString(),
            p_livemode: row.livemode,
        });
        if (recorded.error) {
            await connection.stripe.checkout.sessions.expire(session.id).catch(() => {
                console.error(`[${context}] couldn't expire unrecorded difference link ${session.id}`);
            });
            return toActionError(recorded.error, context);
        }

        console.log(`[${context}] difference link ${session.id} for ${registrationId} by ${caller.user.id}`);
        revalidatePath("/admin", "layout");
        return { ok: true, url: session.url, expiresAt: expiresAt.toISOString() };
    } catch (error) {
        return { ok: false, error: handleError(error, context) };
    }
}
