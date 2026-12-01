/**
 * Sorts incoming Stripe events into the ones that concern a registration and the ones we ignore.
 *
 * @remarks
 * Pure, so every event shape can be unit tested without the SDK or a database. The webhook route
 * (`src/app/api/stripe/webhook/route.ts`) verifies the signature first, then hands the event to
 * `processStripeEvent` in `webhook.server.ts`, which uses this to decide what to do.
 *
 * Checkout Session events are ours only when they carry our metadata ({@link parseCheckoutMetadata}).
 * Their `purpose` ({@link parseCheckoutPurpose}) says whether the session paid for the registration
 * or for the difference to the non-member price (P2-23b), which are applied differently.
 * A `charge.refunded` can't be told apart that way: Stripe copies our metadata onto the payment
 * intent but not onto its charges, so it's matched by payment intent id against our registrations
 * instead (in `webhook.server.ts`).
 *
 * Client-safe (Stripe types only, no SDK import).
 *
 * @module
 */
import type Stripe from "stripe";
import { isHandledStripeEvent, parseCheckoutMetadata, parseCheckoutPurpose } from "./stripe";

/** Why an event was ignored. Logged, never stored with personal data. */
export type IgnoredReason = "unhandled_type" | "not_ours";

/** The payment facts of a completed Checkout Session, checked against the registration. */
export interface CompletedPayment {
    paymentIntentId: string | null;
    /** In cents; `null` if Stripe didn't send one. */
    amountTotal: number | null;
    currency: string | null;
    paymentStatus: string;
}

export type ClassifiedStripeEvent =
    | { kind: "ignored"; reason: IgnoredReason }
    | {
          kind: "checkout_completed";
          registrationId: string;
          sessionId: string;
          payment: CompletedPayment;
      }
    | { kind: "checkout_expired"; registrationId: string; sessionId: string }
    | {
          kind: "difference_completed";
          registrationId: string;
          sessionId: string;
          payment: CompletedPayment;
      }
    | { kind: "difference_expired"; registrationId: string; sessionId: string }
    | {
          kind: "charge_refunded";
          chargeId: string;
          paymentIntentId: string;
          /** Stripe's running total for the charge, in cents. */
          amountRefunded: number;
          currency: string;
      };

/** The id of a field that Stripe sends either as an id or as the expanded object. */
function idOf(value: string | { id: string } | null | undefined): string | null {
    if (!value) return null;
    return typeof value === "string" ? value : value.id;
}

/**
 * Decides whether an event concerns a registration, and pulls out the ids needed to find it.
 *
 * @remarks
 * - Any type outside `HANDLED_STRIPE_EVENTS` is `unhandled_type` (the endpoint only subscribes to
 *   three, but `stripe trigger` and dashboard test sends can deliver others).
 * - A Checkout Session without our `source` metadata belongs to another integration: `not_ours`.
 *   So does one of ours with a `purpose` we don't know.
 * - A refunded charge without a payment intent can't be one of ours (every Checkout payment has
 *   one): `not_ours`.
 */
export function classifyStripeEvent(event: Stripe.Event): ClassifiedStripeEvent {
    if (!isHandledStripeEvent(event.type)) return { kind: "ignored", reason: "unhandled_type" };

    switch (event.type) {
        case "checkout.session.completed": {
            const session = event.data.object;
            const metadata = parseCheckoutMetadata(session.metadata);
            const purpose = parseCheckoutPurpose(session.metadata);
            if (!metadata || !purpose) return { kind: "ignored", reason: "not_ours" };
            return {
                kind: purpose === "membership_difference" ? "difference_completed" : "checkout_completed",
                registrationId: metadata.registration_id,
                sessionId: session.id,
                payment: {
                    paymentIntentId: idOf(session.payment_intent),
                    amountTotal: session.amount_total,
                    currency: session.currency,
                    paymentStatus: session.payment_status,
                },
            };
        }
        case "checkout.session.expired": {
            const session = event.data.object;
            const metadata = parseCheckoutMetadata(session.metadata);
            const purpose = parseCheckoutPurpose(session.metadata);
            if (!metadata || !purpose) return { kind: "ignored", reason: "not_ours" };
            return {
                kind: purpose === "membership_difference" ? "difference_expired" : "checkout_expired",
                registrationId: metadata.registration_id,
                sessionId: session.id,
            };
        }
        case "charge.refunded": {
            const charge = event.data.object;
            const paymentIntentId = idOf(charge.payment_intent);
            if (!paymentIntentId) return { kind: "ignored", reason: "not_ours" };
            return {
                kind: "charge_refunded",
                chargeId: charge.id,
                paymentIntentId,
                amountRefunded: charge.amount_refunded,
                currency: charge.currency,
            };
        }
        default:
            return { kind: "ignored", reason: "unhandled_type" };
    }
}
