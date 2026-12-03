/**
 * Which registration emails exist, who they go to, and how a send is made idempotent.
 *
 * @remarks
 * Every send (or attempt) is a row in `email_log`. Its unique `idempotency_key` is what stops a
 * replayed webhook from queueing the same automatic email twice, and the row's id is passed to
 * Resend as its `Idempotency-Key`, so retrying after a timeout can't double-send either.
 * Sending goes through `emailDelivery.server.ts` and `src/lib/email.ts`; the wording is in
 * `emailTemplates/`.
 *
 * Client-safe.
 *
 * @module
 */

/** Matches the `email_template` enum. */
export const EMAIL_TEMPLATES = [
    "non_member_confirmation",
    "member_payment_received",
    "membership_approved",
    "membership_not_verified",
    "refund_processed",
    "admin_new_registration_alert",
    "membership_difference_requested",
    "payment_receipt",
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];

export const EMAIL_TEMPLATE_LABELS = {
    non_member_confirmation: "Registration confirmed",
    member_payment_received: "Payment received, membership being checked",
    membership_approved: "Membership approved",
    membership_not_verified: "Membership not verified (refund on its way)",
    refund_processed: "Refund processed",
    admin_new_registration_alert: "New registration alert (GANZ)",
    membership_difference_requested: "Membership not found: join or pay the difference",
    payment_receipt: "Tax receipt",
} as const satisfies Record<EmailTemplate, string>;

/**
 * Who each template goes to.
 *
 * @remarks
 * `admin` templates go to every address in `ADMIN_ALERT_EMAIL` (see `getEmailConfig`); when that
 * isn't set, the email is skipped rather than logged.
 */
export const EMAIL_RECIPIENT = {
    non_member_confirmation: "attendee",
    member_payment_received: "attendee",
    membership_approved: "attendee",
    membership_not_verified: "attendee",
    refund_processed: "attendee",
    admin_new_registration_alert: "admin",
    membership_difference_requested: "attendee",
    payment_receipt: "attendee",
} as const satisfies Record<EmailTemplate, "attendee" | "admin">;

/** Matches the `email_status` enum. */
export const EMAIL_STATUSES = ["queued", "sent", "failed"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const EMAIL_STATUS_LABELS = {
    queued: "Sending",
    sent: "Sent",
    failed: "Failed",
} as const satisfies Record<EmailStatus, string>;

/** Matches the `email_trigger` enum. */
export const EMAIL_TRIGGERS = ["automatic", "manual"] as const;
export type EmailTrigger = (typeof EMAIL_TRIGGERS)[number];

export type AutomaticEmailKey = `${EmailTemplate}:${string}`;
export type ManualEmailKey = `manual:${string}`;

/**
 * The key for an email sent automatically.
 *
 * @remarks
 * One per template per registration, so each automatic email goes out at most once, however many
 * times the webhook that triggered it is delivered. `scope` makes it one per something smaller,
 * e.g. one "pay the difference" email per link.
 */
export function automaticEmailKey(template: EmailTemplate, registrationId: string, scope?: string): AutomaticEmailKey {
    return scope ? `${template}:${registrationId}:${scope}` : `${template}:${registrationId}`;
}

/** A fresh key for a deliberate resend from the admin dashboard (P2-24): every resend is a new send. */
export function manualEmailKey(): ManualEmailKey {
    return `manual:${crypto.randomUUID()}`;
}

/**
 * Tries per delivery run: the first send and up to two quick retries a few seconds apart, for
 * errors that might clear up (Resend down, a network blip, rate limits).
 */
export const EMAIL_SEND_TRIES = 3;

/**
 * Attempts (all runs together) after which the daily retry stops picking an email up. An admin can
 * still retry it from the attendee page.
 */
export const EMAIL_MAX_ATTEMPTS = 9;

/**
 * How long an unsent email is left alone before the daily retry picks it up, so it never races a
 * send that's still in progress.
 */
export const EMAIL_RETRY_AFTER_MINUTES = 10;

/** Added to the subject of every email about a test registration (`livemode = false`). */
export const TEST_SUBJECT_PREFIX = "[TEST] ";
