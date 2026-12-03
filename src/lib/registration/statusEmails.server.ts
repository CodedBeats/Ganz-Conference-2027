import "server-only";

/**
 * Where registration changes ask for their automatic emails, whoever made the change: the Stripe
 * webhook (payment, expiry, refund) or an admin action (approve, reject, charge the difference).
 *
 * @remarks
 * The emails are sent with Next's `after()`, once the webhook or the admin action has answered, so
 * sending never slows either down and a failed send can't fail them (see `emailDelivery.server.ts`,
 * which logs, retries and never throws). Each automatic email has its own idempotency key, so a
 * replayed webhook or a repeated action can never send the same email twice. For test
 * registrations (`livemode = false`) the subject gets a `[TEST]` prefix.
 *
 * Only call these from a request (a route handler or a server action), after the change has been
 * committed.
 *
 * @module
 */
import { after } from "next/server";
import { automaticEmailKey, type EmailTemplate } from "./emails";
import { deliverDifferenceReceipt, deliverEmails, deliverStatusEmails } from "./emailDelivery.server";
import { EMAILS_ON_ENTER, type RegistrationStatus } from "./status";

/** Who moved the registration, for the log line. */
export type StatusChangeSource = "stripe-webhook" | "admin";

/**
 * Sends the automatic emails of the status a registration has just entered.
 *
 * @remarks
 * Call it once per status change, only after the change has been committed, and never for a no-op
 * (a duplicate event or a second click).
 *
 * @param skip - Templates that don't fit this particular change, e.g. the new-registration alert
 * when a member who paid the difference becomes `confirmed`.
 */
export function queueStatusEmails(
    registrationId: string,
    status: RegistrationStatus,
    source: StatusChangeSource,
    skip: readonly EmailTemplate[] = [],
): void {
    const templates = EMAILS_ON_ENTER[status].filter((template) => !skip.includes(template));
    if (templates.length === 0) return;
    console.log(`[${source}] ${registrationId} is now ${status}; sending ${templates.join(", ")}`);
    after(() => deliverStatusEmails(registrationId, templates));
}

/**
 * Sends GANZ's receipt for a paid difference link (P2-19b): one per link, for that payment only.
 *
 * @param checkoutSessionId - The link's Checkout Session, as the webhook knows it.
 */
export function queueDifferenceReceiptEmail(registrationId: string, checkoutSessionId: string): void {
    console.log(`[stripe-webhook] ${registrationId}: sending payment_receipt for the paid difference`);
    after(() => deliverDifferenceReceipt(registrationId, checkoutSessionId));
}

/**
 * Emails a new "pay the difference" link to the person (P2-23b): one email per link.
 *
 * @param differencePaymentId - The link's `membership_difference_payments` id.
 */
export function queueDifferenceLinkEmail(registrationId: string, differencePaymentId: string): void {
    const template = "membership_difference_requested";
    console.log(`[admin] ${registrationId}: sending ${template} for link ${differencePaymentId}`);
    after(() =>
        deliverEmails([
            {
                registrationId,
                template,
                trigger: "automatic",
                idempotencyKey: automaticEmailKey(template, registrationId, differencePaymentId),
                differencePaymentId,
            },
        ]),
    );
}
