import "server-only";

/**
 * Stripe calls for the difference links (P2-23b) that more than one admin action needs.
 *
 * @remarks
 * Approving or rejecting a membership must first close any open difference link, so the person
 * can't pay the difference after GANZ have decided. The link's row is then marked expired by the
 * `checkout.session.expired` webhook, like a link that ran out of time.
 *
 * @module
 */
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getStripe } from "@/lib/stripe/server";

type Client = SupabaseClient<Database>;

export type CloseLinkResult =
    /** There was no open link, or it's now expired: safe to go ahead. */
    | { kind: "closed" }
    /** The person paid the difference before the link could be closed: stop, the webhook converts it. */
    | { kind: "paid" }
    | { kind: "error"; message: string };

/** Only the parts of an error that can't carry personal data. */
function describeStripeError(error: unknown): string {
    if (error instanceof Stripe.errors.StripeError) {
        return `${error.type}${error.code ? ` ${error.code}` : ""}${error.statusCode ? ` (${error.statusCode})` : ""}`;
    }
    return error instanceof Error ? error.message : "unknown error";
}

/**
 * Closes a registration's open difference link, if it has one.
 *
 * @remarks
 * Asks Stripe for the session's real state first: a session that's already complete means the
 * person has just paid (the webhook may not have landed yet), so the caller must stop rather than
 * approve or refund over the top of it. An already expired session counts as closed.
 *
 * @param client - The admin's cookie client (the admin read policy covers the links table).
 */
export async function closeOpenDifferenceLink(client: Client, registrationId: string, context: string): Promise<CloseLinkResult> {
    const { data: link, error } = await client
        .from("membership_difference_payments")
        .select("checkout_session_id")
        .eq("registration_id", registrationId)
        .eq("status", "open")
        .maybeSingle();
    if (error) {
        console.error(`[${context}] couldn't check for an open difference link (${error.code}: ${error.message})`);
        return { kind: "error", message: "The registration's payment links couldn't be checked." };
    }
    if (!link) return { kind: "closed" };

    const connection = getStripe();
    if (!connection) return { kind: "error", message: "Stripe isn't set up on this site, so the open payment link can't be closed." };
    const sessionId = link.checkout_session_id;

    try {
        const session = await connection.stripe.checkout.sessions.retrieve(sessionId);
        if (session.status === "complete") return { kind: "paid" };
        if (session.status === "expired") return { kind: "closed" };

        await connection.stripe.checkout.sessions.expire(sessionId);
        console.log(`[${context}] expired difference link ${sessionId} for ${registrationId}`);
        return { kind: "closed" };
    } catch (stripeError) {
        // The person may have finished paying between the two calls
        try {
            const session = await connection.stripe.checkout.sessions.retrieve(sessionId);
            if (session.status === "complete") return { kind: "paid" };
            if (session.status === "expired") return { kind: "closed" };
        } catch {
            // Fall through to the original error
        }
        console.error(`[${context}] couldn't expire difference link ${sessionId} (${describeStripeError(stripeError)})`);
        return { kind: "error", message: "Stripe couldn't close the open payment link." };
    }
}
