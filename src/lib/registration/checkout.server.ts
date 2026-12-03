import "server-only";

/**
 * Starts paying for a registration: saves it as `pending_payment` and creates its Stripe Checkout
 * Session (P2-15).
 *
 * @remarks
 * The order matters. The registration is created first (that's where the price, the tier and the
 * workshop place are decided, under one lock), then the session, then the session id is saved.
 * If Stripe fails, the registration is abandoned through `abandon_unstarted_checkout` - audited,
 * and its workshop place released - so there's never a pending registration with no way to pay.
 *
 * A repeat of the same answers (double click, back button) gets the same registration back from
 * `create_pending_registration`, and Stripe's idempotency key gives it the same session.
 *
 * @module
 */
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
    buildCheckoutSessionParams,
    checkoutIdempotencyKey,
    checkoutReturnUrl,
    registrationDedupeKey,
    siteOrigin,
    type CheckoutRegistration,
} from "./checkout";
import { toCents } from "./money";
import { toCreatePendingRegistrationArgs, toPendingRegistrationError } from "./model";
import { audienceFor } from "./options";
import type { CreateRegistrationError, RegistrationInput } from "./schema";

export type StartCheckoutResult = { ok: true; checkoutUrl: string } | { ok: false; error: CreateRegistrationError };

const PAYMENT_UNAVAILABLE = { ok: false, error: "payment_unavailable" } as const;

type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;

/**
 * Only the parts of an error that can't carry personal data.
 *
 * @remarks
 * A Stripe error's message can quote what was sent (e.g. an invalid email), so Stripe errors are
 * logged by type, code, parameter and request id - the request id finds it in the Stripe dashboard.
 * A Postgres error's message names the constraint but not the values (those are in `details`).
 */
function describeError(error: unknown): string {
    if (!error || typeof error !== "object") return "unknown error";
    const field = (key: string): string | null => {
        const value: unknown = Reflect.get(error, key);
        return typeof value === "string" || typeof value === "number" ? String(value) : null;
    };

    const isStripeError = field("requestId") !== null || field("statusCode") !== null;
    const keys = isStripeError ? ["type", "code", "param", "statusCode", "requestId"] : ["code", "message"];
    return keys.map(field).filter((part) => part !== null).join(" / ") || "unknown error";
}

/**
 * Where to send someone who submitted again for a registration that already has a session.
 *
 * @returns The session's URL while it's still open, the success page if it was already paid
 * (the webhook just hasn't arrived yet), or `null` when the session can't be used.
 */
async function existingSessionUrl(
    stripe: Stripe,
    sessionId: string,
    registration: CheckoutRegistration,
    origin: string,
): Promise<string | null> {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status === "open" && session.url) return session.url;
    if (session.status === "complete") return checkoutReturnUrl(origin, "success", registration.publicRef);
    return null;
}

/** Ends a registration whose session couldn't be started or saved, so it stops holding a place. */
async function abandonUnstarted(supabase: AdminClient, registrationId: string): Promise<void> {
    const { error } = await supabase.rpc("abandon_unstarted_checkout", { p_registration_id: registrationId });
    if (error) console.error(`[checkout] ${registrationId}: couldn't abandon the registration (${describeError(error)})`);
}

/**
 * Saves a pending registration and returns the Stripe Checkout URL to send the person to.
 *
 * @param input - A validated submission (`registrationInputSchema`).
 * @param policySha256 - The server's hash of the terms the person accepted.
 * @returns The URL, or why it couldn't start: the `PENDING_REGISTRATION_ERRORS` in `model.ts`
 * (paused sales, sold out, tier changed, price unavailable) come from the database; anything unexpected (Stripe or the database failing, missing config) is
 * `payment_unavailable`, logged without personal data.
 */
export async function startCheckout(input: RegistrationInput, policySha256: string): Promise<StartCheckoutResult> {
    const supabase = createAdminClient();
    const connection = getStripe();
    if (!supabase || !connection) {
        console.error("[checkout] not configured (SUPABASE_SECRET_KEY or STRIPE_SECRET_KEY)");
        return PAYMENT_UNAVAILABLE;
    }
    const { stripe, mode } = connection;
    const origin = siteOrigin(process.env);

    const dedupeKey = await registrationDedupeKey(input, policySha256);
    const args = toCreatePendingRegistrationArgs(input, policySha256, { dedupeKey, livemode: mode === "live" });
    const created = await supabase.rpc("create_pending_registration", args);

    if (created.error) {
        const refusal = toPendingRegistrationError(created.error);
        if (refusal) return { ok: false, error: refusal };
        console.error(`[checkout] couldn't create the registration (${describeError(created.error)})`);
        return PAYMENT_UNAVAILABLE;
    }

    const row = created.data[0];
    if (!row) {
        console.error("[checkout] create_pending_registration returned no row");
        return PAYMENT_UNAVAILABLE;
    }

    const registration: CheckoutRegistration = {
        id: row.registration_id,
        publicRef: row.public_ref,
        ticketOption: input.ticketOption,
        audience: audienceFor(input.membership.choice),
        tier: row.tier,
        price: toCents(row.price_cents),
        email: input.email,
        checkoutExpiresAt: new Date(row.checkout_expires_at),
    };

    // A repeat submission whose session was already saved: reuse it rather than make another
    if (row.is_existing && row.stripe_checkout_session_id) {
        try {
            const url = await existingSessionUrl(stripe, row.stripe_checkout_session_id, registration, origin);
            if (url) {
                console.log(`[checkout] ${registration.id}: reused the open session`);
                return { ok: true, checkoutUrl: url };
            }
        } catch (error) {
            console.error(`[checkout] ${registration.id}: couldn't load the saved session (${describeError(error)})`);
        }
        return PAYMENT_UNAVAILABLE;
    }

    let session: Stripe.Checkout.Session;
    try {
        session = await stripe.checkout.sessions.create(buildCheckoutSessionParams(registration, origin), {
            idempotencyKey: checkoutIdempotencyKey(registration.id),
        });
    } catch (error) {
        console.error(`[checkout] ${registration.id}: Stripe couldn't create the session (${describeError(error)})`);
        await abandonUnstarted(supabase, registration.id);
        return PAYMENT_UNAVAILABLE;
    }

    if (!session.url) {
        console.error(`[checkout] ${registration.id}: Stripe returned a session without a URL`);
        await expireAndAbandon(stripe, supabase, registration.id, session.id);
        return PAYMENT_UNAVAILABLE;
    }

    // Saved only while still pending with no session; a concurrent repeat may have saved this same one
    const saved = await supabase
        .from("registrations")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", registration.id)
        .eq("status", "pending_payment")
        .is("stripe_checkout_session_id", null)
        .select("id");

    if (saved.error || saved.data.length === 0) {
        const current = await supabase.from("registrations").select("stripe_checkout_session_id").eq("id", registration.id).single();
        if (current.data?.stripe_checkout_session_id !== session.id) {
            console.error(
                `[checkout] ${registration.id}: couldn't save the session id (${saved.error ? describeError(saved.error) : "registration changed"})`,
            );
            await expireAndAbandon(stripe, supabase, registration.id, session.id);
            return PAYMENT_UNAVAILABLE;
        }
    }

    console.log(`[checkout] ${registration.id}: session created, redirecting to Stripe`);
    return { ok: true, checkoutUrl: session.url };
}

/**
 * Closes a session we can't use, so it can't be paid, then abandons its registration.
 *
 * @remarks
 * Expiring makes Stripe send `checkout.session.expired`, which finds the registration already
 * abandoned and records it as done.
 */
async function expireAndAbandon(stripe: Stripe, supabase: AdminClient, registrationId: string, sessionId: string): Promise<void> {
    try {
        await stripe.checkout.sessions.expire(sessionId);
    } catch (error) {
        console.error(`[checkout] ${registrationId}: couldn't expire the unusable session (${describeError(error)})`);
    }
    await abandonUnstarted(supabase, registrationId);
}
