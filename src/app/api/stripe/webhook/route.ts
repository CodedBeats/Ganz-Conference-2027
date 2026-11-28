/**
 * `POST /api/stripe/webhook`: where Stripe tells the site what happened to a payment.
 *
 * @remarks
 * This, not the browser coming back from Checkout, is the source of truth for payments.
 *
 * 1. The signature is checked against the raw body with `STRIPE_WEBHOOK_SECRET`. A missing or bad
 *    signature gets a 400 and nothing else happens.
 * 2. The event is recorded once in `stripe_events` and dispatched (`processStripeEvent`); a repeat
 *    delivery is answered 200 and skipped.
 * 3. An unexpected failure is recorded as `error` and answered 500, so Stripe retries it later.
 *
 * Logs carry the event id, type and outcome only - never payloads, personal data or keys.
 * `src/proxy.ts` skips this path, so no Supabase session work runs before it.
 *
 * @module
 */
import Stripe from "stripe";
import { getWebhookSecret } from "@/lib/stripe/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { processStripeEvent, recordStripeEventError } from "@/lib/registration/webhook.server";

// Signature checks use node:crypto
export const runtime = "nodejs";

const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

/** Receives one webhook delivery from Stripe. */
export async function POST(request: Request): Promise<Response> {
    const secret = getWebhookSecret();
    const supabase = createAdminClient();
    // Answered 500 so Stripe keeps retrying until the deployment is configured
    if (!secret || !supabase) {
        console.error("[stripe-webhook] not configured (STRIPE_WEBHOOK_SECRET or SUPABASE_SECRET_KEY missing)");
        return reply(500, { error: "not_configured" });
    }

    const signature = request.headers.get("stripe-signature");
    if (!signature) {
        console.warn("[stripe-webhook] rejected a request with no signature");
        return reply(400, { error: "invalid_signature" });
    }

    // The signature covers the exact bytes Stripe sent, so the body must stay unparsed until it's checked
    const body = await request.text();
    let event: Stripe.Event;
    try {
        event = Stripe.webhooks.constructEvent(body, signature, secret);
    } catch {
        console.warn("[stripe-webhook] rejected a request with an invalid signature");
        return reply(400, { error: "invalid_signature" });
    }

    try {
        const { outcome } = await processStripeEvent(supabase, event);
        console.log(`[stripe-webhook] ${event.id} ${event.type}: ${outcome}`);
        return reply(200, { received: true });
    } catch (error) {
        const reason = error instanceof Error ? error.message : "unknown error";
        console.error(`[stripe-webhook] ${event.id} ${event.type}: failed (${reason})`);
        await recordStripeEventError(supabase, event);
        return reply(500, { error: "processing_failed" });
    }
}
