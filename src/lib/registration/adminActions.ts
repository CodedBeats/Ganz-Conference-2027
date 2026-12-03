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
import Stripe from "stripe";
import type { User } from "@supabase/supabase-js";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { handleError, type HandledError } from "@/lib/errors";
import { getStripe, type StripeConnection } from "@/lib/stripe/server";
import { createClient } from "@/lib/supabase/server";
import {
    registrationActionSchema,
    rejectMembershipSchema,
    retryEmailSchema,
    type DifferenceLinkResult,
    type RegistrationActionInput,
    type RegistrationActionResult,
    type RejectMembershipInput,
    type RetryEmailInput,
    type RetryEmailResult,
} from "./adminActions.shared";
import { siteOrigin } from "./checkout";
import { buildDifferenceCheckoutParams, differenceIdempotencyKey, differenceLinkExpiry } from "./difference";
import { closeOpenDifferenceLink } from "./difference.server";
import { retryEmail } from "./emailDelivery.server";
import { toCents } from "./money";
import { REGISTRATION_STATUSES, type RegistrationStatus } from "./status";
import { buildCheckoutMetadata, membershipRefundIdempotencyKey } from "./stripe";
import { queueDifferenceLinkEmail, queueStatusEmails } from "./statusEmails.server";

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
 * It's emailed to the person straight away (`membership_difference_requested`), and GANZ can also
 * copy it from the page.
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
        queueDifferenceLinkEmail(registrationId, recorded.data);
        revalidatePath("/admin", "layout");
        return { ok: true, url: session.url, expiresAt: expiresAt.toISOString() };
    } catch (error) {
        return { ok: false, error: handleError(error, context) };
    }
}

/**
 * Retries one email that couldn't be sent, from the attendee page's Emails section (P2-19).
 *
 * @remarks
 * Sends it now (up to three quick tries), whatever its attempts so far, to the attendee's current
 * address. An email that went out meanwhile comes back `sent` without being sent again.
 */
export async function retryRegistrationEmail(input: RetryEmailInput): Promise<RetryEmailResult> {
    const context = "admin:retryRegistrationEmail";
    const caller = await requireAdminCaller(context);
    if (!caller.ok) return caller;

    const parsed = retryEmailSchema.safeParse(input);
    if (!parsed.success) return failure("That email couldn't be found.", "Refresh the page and try again.");

    const result = await retryEmail(parsed.data.emailId);
    revalidatePath("/admin", "layout");
    if (result.ok) {
        console.log(`[${context}] ${parsed.data.emailId} retried by ${caller.user.id}: ${result.status}`);
        return { ok: true, status: result.status };
    }
    switch (result.reason) {
        case "not_found":
            return failure("That email couldn't be found.", "Refresh the page to see the current list.");
        case "busy":
            return failure("That email is being sent right now.", "Refresh the page in a moment to see how it went.");
        case "error":
            return failure("The email couldn't be retried just now.", "Try again in a few minutes. If it keeps happening, ask your developer.");
    }
}

/** What the refund was for, as Stripe needs it. */
interface RefundTarget {
    registrationId: string;
    paymentIntentId: string;
    /** Everything paid and not yet refunded. */
    amountCents: number;
}

/**
 * Refunds what's left of a registration's original payment.
 *
 * @remarks
 * Server-side only, with the restricted key (it needs Refunds: Write) and a per-registration
 * idempotency key ({@link membershipRefundIdempotencyKey}), so a retry can't refund twice. A
 * charge Stripe says is already refunded counts as done: the webhook records it either way.
 *
 * @returns The refund id (`null` when it was already refunded), or the error to show. Nothing has
 * changed on our side when this fails.
 */
async function refundInFull(
    connection: StripeConnection,
    target: RefundTarget,
    context: string,
): Promise<{ ok: true; refundId: string | null } | { ok: false; error: HandledError }> {
    try {
        const refund = await connection.stripe.refunds.create(
            {
                payment_intent: target.paymentIntentId,
                amount: target.amountCents,
                reason: "requested_by_customer",
                metadata: buildCheckoutMetadata(target.registrationId),
            },
            { idempotencyKey: membershipRefundIdempotencyKey(target.registrationId) },
        );
        return { ok: true, refundId: refund.id };
    } catch (error) {
        if (!(error instanceof Stripe.errors.StripeError)) return { ok: false, error: handleError(error, context) };
        if (error.code === "charge_already_refunded") return { ok: true, refundId: null };

        console.error(`[${context}] Stripe refused the refund for ${target.registrationId} (${error.type} ${error.code ?? ""})`);
        if (error.type === "StripePermissionError") {
            return failure(
                "Stripe refused the refund because this site's Stripe key isn't allowed to make refunds.",
                "Nothing was changed and no email was sent. Ask your developer to give the restricted key Refunds: Write.",
            );
        }
        return {
            ok: false,
            error: {
                message: "Stripe couldn't make the refund, so nothing was changed and no email was sent.",
                hint: "Try again in a moment. If it keeps failing, check the payment in the Stripe dashboard.",
                code: error.code ?? error.type,
                codeMeaning: error.message,
            },
        };
    }
}

/**
 * Rejects a membership GANZ couldn't verify, and refunds the payment in full (P2-23a).
 *
 * @remarks
 * For someone who neither joined GANZ nor paid the difference within the 24 hours. In order:
 * 1. Only from `awaiting_verification`; anything else comes back `applied: false` with no refund.
 * 2. An open difference link is closed first. If they've just paid it, nothing happens.
 * 3. The refund is made with Stripe. If Stripe refuses, nothing changes and no email is asked for.
 * 4. `reject_membership` records the decision, who made it and the reason. The registration shows
 *    as "Refund processing" until the `charge.refunded` webhook moves it to `refunded` (and asks
 *    for the refund email). If the webhook gets there first, the decision is still recorded.
 *
 * If step 4 fails after the refund went through, the money and the status still end up right (the
 * webhook moves the registration to `refunded`); the admin is told the reason wasn't saved.
 */
export async function rejectMembership(input: RejectMembershipInput): Promise<RegistrationActionResult> {
    const context = "admin:rejectMembership";
    const caller = await requireAdminCaller(context);
    if (!caller.ok) return caller;

    const parsed = rejectMembershipSchema.safeParse(input);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        if (issue?.path[0] === "reason") return failure(issue.message, "Shorten the reason, then try again.");
        return NOT_FOUND;
    }
    const { registrationId, reason } = parsed.data;

    try {
        const supabase = await createClient();

        const registration = await supabase
            .from("registrations")
            .select("status, stripe_payment_intent_id, amount_paid_cents, refunded_amount_cents, livemode")
            .eq("id", registrationId)
            .maybeSingle();
        if (registration.error) return { ok: false, error: handleError(registration.error, context) };
        if (!registration.data) return NOT_FOUND;
        const row = registration.data;

        if (row.status !== "awaiting_verification") return { ok: true, applied: false, status: row.status };
        if (!row.stripe_payment_intent_id || row.amount_paid_cents === null) {
            return { ok: false, error: handleError(new Error(`${registrationId} is awaiting verification without a payment`), context) };
        }

        const link = await closeOpenDifferenceLink(supabase, registrationId, context);
        if (link.kind === "paid") return DIFFERENCE_PAID;
        if (link.kind === "error") return failure(link.message, "Nothing was changed and nothing was refunded. Try again in a moment.");

        const connection = getStripe();
        if (!connection) return failure("Stripe isn't set up on this site, so the refund can't be made.", "Nothing was changed. Ask your developer to check the Stripe settings.");
        if ((connection.mode === "live") !== row.livemode) return toActionError({ message: "livemode_mismatch" }, context);

        const refund = await refundInFull(
            connection,
            { registrationId, paymentIntentId: row.stripe_payment_intent_id, amountCents: row.amount_paid_cents - row.refunded_amount_cents },
            context,
        );
        if (!refund.ok) return refund;

        const { data, error } = await supabase.rpc("reject_membership", {
            p_registration_id: registrationId,
            p_reason: reason,
            p_refund_id: refund.refundId ?? undefined,
        });
        revalidatePath("/admin", "layout");
        if (error) {
            console.error(`[${context}] refund sent for ${registrationId} but the rejection wasn't saved (${error.code}: ${error.message})`);
            return failure(
                "The refund was sent to Stripe, but the rejection and its reason couldn't be saved.",
                "Don't refund again. The registration will show as Refunded once Stripe confirms; add the reason to your own records.",
            );
        }

        const result = data[0];
        const status: RegistrationStatus | undefined = REGISTRATION_STATUSES.find((known) => known === result?.status);
        if (!result || !status) return { ok: false, error: handleError(new Error("reject_membership returned no status"), context) };

        if (result.applied) {
            console.log(`[${context}] ${registrationId} rejected by ${caller.user.id}, refund ${refund.refundId ?? "already made"}`);
            // The "membership not verified" email; the refund email follows from the webhook
            queueStatusEmails(registrationId, "rejected", "admin");
        }
        return { ok: true, applied: result.applied, status };
    } catch (error) {
        return { ok: false, error: handleError(error, context) };
    }
}
