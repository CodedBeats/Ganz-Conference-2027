import "server-only";

/**
 * Looks up a registration for the success and cancelled pages (P2-18).
 *
 * @remarks
 * Uses the secret-key client: registrations are admin-only under RLS, and the person coming back
 * from Stripe has no account. That's safe because only {@link getReturnPageRegistration} reads
 * through it, by an unguessable reference, and it selects only the status and ticket fields - never
 * the name, email, membership details or private details.
 *
 * @module
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type { ReturnPageLookup } from "./returnPage";

/**
 * Finds the registration for a `public_ref`.
 *
 * @param publicRef - Already checked with `parsePublicRef`; `null` is reported as not found
 * without a query, the same as an unknown reference, so the two can't be told apart.
 */
export async function getReturnPageRegistration(publicRef: string | null): Promise<ReturnPageLookup> {
    if (!publicRef) return { kind: "not_found" };

    const supabase = createAdminClient();
    if (!supabase) {
        console.error("[return-page] SUPABASE_SECRET_KEY isn't set");
        return { kind: "unavailable" };
    }

    const { data, error } = await supabase
        .from("registrations")
        .select("status, ticket_option, audience, tier, price_cents, checkout_expires_at, livemode")
        .eq("public_ref", publicRef)
        .maybeSingle();

    if (error) {
        console.error(`[return-page] couldn't load the registration (${error.code}: ${error.message})`);
        return { kind: "unavailable" };
    }
    if (!data) return { kind: "not_found" };

    return {
        kind: "found",
        registration: {
            status: data.status,
            ticketOption: data.ticket_option,
            audience: data.audience,
            tier: data.tier,
            priceCents: data.price_cents,
            checkoutExpiresAt: new Date(data.checkout_expires_at),
            livemode: data.livemode,
        },
    };
}
