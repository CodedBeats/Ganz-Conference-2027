import "server-only";

/**
 * Applies each verified Stripe webhook event to its registration, exactly once (P2-16, P2-17).
 *
 * @remarks
 * Our events go to one database function each (`apply_checkout_completed`, `apply_checkout_expired`,
 * `apply_difference_completed`, `apply_difference_expired`, `apply_charge_refunded`), which records the event in `stripe_events`, checks it, moves the
 * registration through the status machine and writes the audit entry in one transaction. A repeat
 * delivery comes back as `duplicate` and changes nothing; a late one (e.g. a payment after a refund)
 * is `processed` without moving the registration backwards; anything that doesn't add up (wrong
 * amount, unknown registration, a move the status machine doesn't allow) is `needs_review`.
 *
 * Events that aren't ours (the shop's, or types we don't handle) are recorded here as `ignored`.
 * Only ids, types, times, modes and outcomes are ever stored - never a payload or personal data.
 *
 * A row left as `error` by a failed attempt is processed again on Stripe's retry, with
 * `attempts` going up.
 *
 * @module
 */
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getStripe } from "@/lib/stripe/server";
import { assertNever } from "@/lib/utils";
import { REGISTRATION_STATUSES, type RegistrationStatus } from "./status";
import { queueDifferenceReceiptEmail, queueStatusEmails } from "./statusEmails.server";
import { isStripeEventDetail, parseCheckoutMetadata, STRIPE_EVENT_OUTCOMES, type StripeEventDetail, type StripeEventOutcome } from "./stripe";
import { classifyStripeEvent, type ClassifiedStripeEvent } from "./webhook";

type AdminClient = SupabaseClient<Database>;

/** What happened to one delivery. `duplicate` means it was already handled, so nothing changed. */
export interface StripeEventResult {
    outcome: StripeEventOutcome | "duplicate";
    /** Why it needs review, when it does. */
    detail?: StripeEventDetail | null;
    /** The status the registration moved to, when this event moved it. */
    enteredStatus?: RegistrationStatus | null;
}

/**
 * An event that's ours but can't be applied yet, so Stripe should send it again later.
 *
 * @remarks
 * The route records it as `error` with this detail and answers 500; Stripe retries for up to three
 * days.
 */
export class RetryLaterError extends Error {
    readonly detail: StripeEventDetail;

    constructor(detail: StripeEventDetail, message: string) {
        super(message);
        this.name = "RetryLaterError";
        this.detail = detail;
    }
}

interface EventFacts {
    /** Our Checkout Session or charge id, only for events that concern a registration. */
    objectId?: string;
    detail?: StripeEventDetail;
}

const createdAt = (event: Stripe.Event) => new Date(event.created * 1000).toISOString();

const eventRow = (event: Stripe.Event, outcome: StripeEventOutcome, facts: EventFacts = {}) => ({
    id: event.id,
    type: event.type,
    stripe_created_at: createdAt(event),
    livemode: event.livemode,
    outcome,
    object_id: facts.objectId ?? null,
    detail: facts.detail ?? null,
    processed_at: new Date().toISOString(),
});

/** Only the parts of a database error that can't carry row values (its `details` can). */
const describeDbError = (error: { code?: string; message: string }) => `${error.code ?? "no code"}: ${error.message}`;

/**
 * Records an event we don't act on, once.
 *
 * @returns `duplicate` when the event was already recorded with a final outcome. A previous
 * `error` row is overwritten.
 * @throws When the database refuses the write, so the route answers 500 and Stripe retries.
 */
async function recordIgnored(supabase: AdminClient, event: Stripe.Event): Promise<StripeEventResult> {
    const inserted = await supabase
        .from("stripe_events")
        .upsert(eventRow(event, "ignored"), { onConflict: "id", ignoreDuplicates: true })
        .select("id");
    if (inserted.error) throw new Error(`couldn't record the event (${describeDbError(inserted.error)})`);
    if (inserted.data.length > 0) return { outcome: "ignored" };

    const existing = await supabase.from("stripe_events").select("outcome, attempts").eq("id", event.id).single();
    if (existing.error) throw new Error(`couldn't read the earlier delivery (${describeDbError(existing.error)})`);
    if (existing.data.outcome !== "error") return { outcome: "duplicate" };

    const retried = await supabase
        .from("stripe_events")
        .update({ ...eventRow(event, "ignored"), attempts: existing.data.attempts + 1 })
        .eq("id", event.id)
        .eq("outcome", "error");
    if (retried.error) throw new Error(`couldn't record the retry (${describeDbError(retried.error)})`);
    return { outcome: "ignored" };
}

/** The row each `apply_*` function returns. */
interface FulfilmentRow {
    result: string;
    review_detail: string | null;
    entered_status: string | null;
}

/**
 * Reads a fulfilment function's answer.
 *
 * @throws On a database error or an answer outside the known values, so the event is retried.
 */
function toEventResult(response: { data: FulfilmentRow[] | null; error: { code?: string; message: string } | null }): StripeEventResult {
    if (response.error) throw new Error(`fulfilment failed (${describeDbError(response.error)})`);
    const row = response.data?.[0];
    if (!row) throw new Error("fulfilment returned no row");
    if (row.result === "duplicate") return { outcome: "duplicate" };

    const outcome = STRIPE_EVENT_OUTCOMES.find((known) => known === row.result);
    if (!outcome) throw new Error(`fulfilment returned an unknown outcome (${row.result})`);
    const detail = row.review_detail && isStripeEventDetail(row.review_detail) ? row.review_detail : null;
    const enteredStatus = REGISTRATION_STATUSES.find((status) => status === row.entered_status) ?? null;
    return { outcome, detail, enteredStatus };
}

/**
 * The registration a refunded payment intent belongs to: its original payment, or a paid
 * difference link (P2-23b).
 *
 * @returns The registration id, or `null` when neither matches.
 */
async function findRefundedRegistration(supabase: AdminClient, paymentIntentId: string): Promise<string | null> {
    const registration = await supabase.from("registrations").select("id").eq("stripe_payment_intent_id", paymentIntentId).maybeSingle();
    if (registration.error) throw new Error(`couldn't look up the refund's registration (${describeDbError(registration.error)})`);
    if (registration.data) return registration.data.id;

    const link = await supabase
        .from("membership_difference_payments")
        .select("registration_id")
        .eq("payment_intent_id", paymentIntentId)
        .maybeSingle();
    if (link.error) throw new Error(`couldn't look up the refund's difference payment (${describeDbError(link.error)})`);
    return link.data?.registration_id ?? null;
}

/**
 * A refund whose payment intent isn't on any registration: the shop's, or one of ours whose
 * payment hasn't been recorded yet.
 *
 * @remarks
 * Charges don't carry our metadata, so the payment intent is fetched to check it. Ours means the
 * events arrived out of order (refund before payment), so Stripe is asked to retry.
 */
async function handleUnmatchedRefund(
    supabase: AdminClient,
    event: Stripe.Event,
    refund: Extract<ClassifiedStripeEvent, { kind: "charge_refunded" }>,
): Promise<StripeEventResult> {
    const connection = getStripe();
    if (!connection) throw new Error("can't check the refund's payment intent: STRIPE_SECRET_KEY isn't usable");

    const paymentIntent = await connection.stripe.paymentIntents.retrieve(refund.paymentIntentId);
    if (!parseCheckoutMetadata(paymentIntent.metadata)) return recordIgnored(supabase, event);

    throw new RetryLaterError("refund_before_payment", "refund for one of our payments that isn't recorded yet");
}

/**
 * Handles one verified event: works out whether it's ours, applies it, and records the outcome.
 *
 * @throws When recording or applying fails (or {@link RetryLaterError}); the caller records `error`
 * and answers 500 so Stripe retries.
 */
export async function processStripeEvent(supabase: AdminClient, event: Stripe.Event): Promise<StripeEventResult> {
    const classified = classifyStripeEvent(event);
    const common = { p_event_id: event.id, p_event_created: createdAt(event), p_livemode: event.livemode };

    switch (classified.kind) {
        case "ignored":
            return recordIgnored(supabase, event);

        case "checkout_completed": {
            const { payment } = classified;
            const result = toEventResult(
                await supabase.rpc("apply_checkout_completed", {
                    ...common,
                    p_registration_id: classified.registrationId,
                    p_session_id: classified.sessionId,
                    // A missing value can't match the registration, so the function flags it for review
                    p_payment_intent: payment.paymentIntentId ?? "",
                    p_amount_total: payment.amountTotal ?? 0,
                    p_currency: payment.currency ?? "",
                    p_payment_status: payment.paymentStatus,
                }),
            );
            if (result.enteredStatus) queueStatusEmails(classified.registrationId, result.enteredStatus, "stripe-webhook");
            return result;
        }

        case "difference_completed": {
            const { payment } = classified;
            const result = toEventResult(
                await supabase.rpc("apply_difference_completed", {
                    ...common,
                    p_registration_id: classified.registrationId,
                    p_session_id: classified.sessionId,
                    p_payment_intent: payment.paymentIntentId ?? "",
                    p_amount_total: payment.amountTotal ?? 0,
                    p_currency: payment.currency ?? "",
                    p_payment_status: payment.paymentStatus,
                }),
            );
            // A conversion isn't a new registration, so GANZ don't get the new-registration alert, and the
            // original payment already had its receipt: this one gets a receipt for the difference only
            if (result.enteredStatus) {
                queueStatusEmails(classified.registrationId, result.enteredStatus, "stripe-webhook", [
                    "admin_new_registration_alert",
                    "payment_receipt",
                ]);
                queueDifferenceReceiptEmail(classified.registrationId, classified.sessionId);
            }
            return result;
        }

        case "difference_expired":
            // Only the link changes, never the status, so there are no emails
            return toEventResult(
                await supabase.rpc("apply_difference_expired", {
                    ...common,
                    p_registration_id: classified.registrationId,
                    p_session_id: classified.sessionId,
                }),
            );

        case "checkout_expired": {
            const result = toEventResult(
                await supabase.rpc("apply_checkout_expired", {
                    ...common,
                    p_registration_id: classified.registrationId,
                    p_session_id: classified.sessionId,
                }),
            );
            if (result.enteredStatus) queueStatusEmails(classified.registrationId, result.enteredStatus, "stripe-webhook");
            return result;
        }

        case "charge_refunded": {
            const registrationId = await findRefundedRegistration(supabase, classified.paymentIntentId);
            if (!registrationId) return handleUnmatchedRefund(supabase, event, classified);

            const result = toEventResult(
                await supabase.rpc("apply_charge_refunded", {
                    ...common,
                    p_charge_id: classified.chargeId,
                    p_payment_intent: classified.paymentIntentId,
                    p_amount_refunded: classified.amountRefunded,
                    p_currency: classified.currency,
                }),
            );
            if (result.enteredStatus) queueStatusEmails(registrationId, result.enteredStatus, "stripe-webhook");
            return result;
        }

        default:
            return assertNever(classified);
    }
}

/**
 * Marks an event as failed, so Stripe's retry processes it again instead of skipping it.
 *
 * @remarks
 * Best effort: if the database is what failed, this fails too, and the retry simply finds no row.
 * An event that already has a final outcome is left alone.
 *
 * @param detail - Why, when it's a known reason (e.g. `refund_before_payment`).
 */
export async function recordStripeEventError(supabase: AdminClient, event: Stripe.Event, detail?: StripeEventDetail): Promise<void> {
    const existing = await supabase.from("stripe_events").select("outcome, attempts").eq("id", event.id).maybeSingle();
    if (existing.error) {
        console.error(`[stripe-webhook] ${event.id}: couldn't record the failure (${describeDbError(existing.error)})`);
        return;
    }

    if (existing.data && existing.data.outcome !== "error") return;

    const { error } = existing.data
        ? await supabase
              .from("stripe_events")
              .update({ attempts: existing.data.attempts + 1, detail: detail ?? null })
              .eq("id", event.id)
        : await supabase.from("stripe_events").insert({ ...eventRow(event, "error", { detail }), processed_at: null });
    if (error) console.error(`[stripe-webhook] ${event.id}: couldn't record the failure (${describeDbError(error)})`);
}
