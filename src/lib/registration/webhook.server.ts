import "server-only";

/**
 * Records each Stripe webhook event once in `stripe_events`, and dispatches the ones that concern
 * a registration.
 *
 * @remarks
 * Only ever stores the event id, type, created time, livemode, outcome and (for our events) the
 * Checkout Session or charge id - never a payload or personal data, because the shared account also
 * sends events for the shop. Stripe keeps the payloads itself for debugging.
 *
 * Idempotency: the event id is the primary key, so a repeated delivery finds its row and is skipped.
 * The one exception is a row left as `error` by a failed attempt: that event is processed again and
 * its `attempts` goes up.
 *
 * The registration handlers are stubs until P2-17, which moves this recording into the fulfilment
 * functions so the status change and the event row are written in one transaction.
 *
 * @module
 */
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { assertNever } from "@/lib/utils";
import type { StripeEventOutcome } from "./stripe";
import { classifyStripeEvent } from "./webhook";

type AdminClient = SupabaseClient<Database>;

/** What happened to one delivery. `duplicate` means it was already handled, so nothing changed. */
export type StripeEventResult = { outcome: StripeEventOutcome | "duplicate" };

interface EventFacts {
    /** Our Checkout Session or charge id, only for events that concern a registration. */
    objectId?: string;
}

const eventRow = (event: Stripe.Event, outcome: StripeEventOutcome, facts: EventFacts = {}) => ({
    id: event.id,
    type: event.type,
    stripe_created_at: new Date(event.created * 1000).toISOString(),
    livemode: event.livemode,
    outcome,
    object_id: facts.objectId ?? null,
    processed_at: new Date().toISOString(),
});

/** Only the parts of a database error that can't carry row values (its `details` can). */
const describeDbError = (error: { code?: string; message: string }) => `${error.code ?? "no code"}: ${error.message}`;

/**
 * Records the outcome of an event, once.
 *
 * @returns `duplicate` when the event was already recorded with a final outcome; otherwise the
 * outcome that was written. A previous `error` row is overwritten with the new outcome.
 * @throws When the database refuses the write, so the route answers 500 and Stripe retries.
 */
async function recordOnce(
    supabase: AdminClient,
    event: Stripe.Event,
    outcome: StripeEventOutcome,
    facts?: EventFacts,
): Promise<StripeEventResult> {
    const inserted = await supabase
        .from("stripe_events")
        .upsert(eventRow(event, outcome, facts), { onConflict: "id", ignoreDuplicates: true })
        .select("id");
    if (inserted.error) throw new Error(`couldn't record the event (${describeDbError(inserted.error)})`);
    if (inserted.data.length > 0) return { outcome };

    const existing = await supabase.from("stripe_events").select("outcome, attempts").eq("id", event.id).single();
    if (existing.error) throw new Error(`couldn't read the earlier delivery (${describeDbError(existing.error)})`);
    if (existing.data.outcome !== "error") return { outcome: "duplicate" };

    const retried = await supabase
        .from("stripe_events")
        .update({ ...eventRow(event, outcome, facts), attempts: existing.data.attempts + 1 })
        .eq("id", event.id)
        .eq("outcome", "error");
    if (retried.error) throw new Error(`couldn't record the retry (${describeDbError(retried.error)})`);
    return { outcome };
}

/**
 * Handles one verified event: works out whether it's ours, dispatches it, and records the outcome.
 *
 * @throws When recording fails; the caller records `error` and answers 500 so Stripe retries.
 */
export async function processStripeEvent(supabase: AdminClient, event: Stripe.Event): Promise<StripeEventResult> {
    const classified = classifyStripeEvent(event);

    switch (classified.kind) {
        case "ignored":
            return recordOnce(supabase, event, "ignored");

        // Stubs until P2-17: recorded as ignored, with the object id so they can be found later
        case "checkout_session":
            console.log(`[stripe-webhook] ${event.id} ${classified.type}: fulfilment arrives in P2-17`);
            return recordOnce(supabase, event, "ignored", { objectId: classified.sessionId });

        case "charge_refunded":
            console.log(`[stripe-webhook] ${event.id} charge.refunded: refund handling arrives in P2-17`);
            return recordOnce(supabase, event, "ignored", { objectId: classified.chargeId });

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
 */
export async function recordStripeEventError(supabase: AdminClient, event: Stripe.Event): Promise<void> {
    const existing = await supabase.from("stripe_events").select("outcome, attempts").eq("id", event.id).maybeSingle();
    if (existing.error) {
        console.error(`[stripe-webhook] ${event.id}: couldn't record the failure (${describeDbError(existing.error)})`);
        return;
    }

    if (existing.data && existing.data.outcome !== "error") return;

    const { error } = existing.data
        ? await supabase.from("stripe_events").update({ attempts: existing.data.attempts + 1 }).eq("id", event.id)
        : await supabase.from("stripe_events").insert({ ...eventRow(event, "error"), processed_at: null });
    if (error) console.error(`[stripe-webhook] ${event.id}: couldn't record the failure (${describeDbError(error)})`);
}
