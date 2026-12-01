import "server-only";

/**
 * The one place a status change asks for its automatic emails, whoever made the change: the Stripe
 * webhook (payment, expiry, refund) or an admin action (approve, reject).
 *
 * @remarks
 * Until P2-19 this only logs which emails are due. P2-19 queues each one in `email_log` under
 * `automaticEmailKey()` and sends it, so a replayed webhook or a repeated action can never send the
 * same email twice. For test registrations (`livemode = false`) the subject gets a `[TEST]` prefix.
 *
 * @module
 */
import type { EmailTemplate } from "./emails";
import { EMAILS_ON_ENTER, type RegistrationStatus } from "./status";

/** Who moved the registration, for the log line. */
export type StatusChangeSource = "stripe-webhook" | "admin";

/**
 * Asks for the automatic emails of the status a registration has just entered.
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
    const emails = EMAILS_ON_ENTER[status].filter((template) => !skip.includes(template));
    if (emails.length === 0) return;
    console.log(`[${source}] ${registrationId} is now ${status}; emails due (sent from P2-19): ${emails.join(", ")}`);
}
