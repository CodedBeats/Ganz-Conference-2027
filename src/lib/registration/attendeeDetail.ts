/**
 * The admin attendee detail page (P2-21): everything GANZ need to check one registration and act
 * on it, shaped for display.
 *
 * @remarks
 * This is the only admin view that shows the private details (dietary and access answers); the
 * list never reads them. The status timeline is built from `registration_audit_log`, whose
 * snapshots only ever hold allowlisted fields or `[redacted]` (see `audit.ts`), so it can be
 * shown as it is.
 *
 * Client-safe. The reads are in `attendeeDetail.server.ts`.
 *
 * @module
 */
import type { Json, Tables } from "@/types/database";
import { AUDIT_ACTION_LABELS, AUDIT_ACTOR_LABELS, REDACTED, type AuditAction, type AuditActor } from "./audit";
import {
    adminStatusLabel,
    ATTENDEES_PATH,
    formatConferenceDateTime,
    MEMBERSHIP_SHORT_LABELS,
    REGISTRATION_STATUS_DESCRIPTIONS,
    TICKET_OPTION_SHORT_LABELS,
} from "./attendees";
import { EMAIL_RETRY_AFTER_MINUTES, EMAIL_STATUS_LABELS, EMAIL_TEMPLATE_LABELS, type EmailStatus } from "./emails";
import { formatCents, toCents } from "./money";
import {
    DIETARY_REQUIREMENT_LABELS,
    GESTALT_CONNECTION_LABELS,
    HEARD_ABOUT_LABELS,
    MEMBERSHIP_CHOICE_LABELS,
    MEMBERSHIP_CHOICES,
    PRICE_TIER_LABELS,
    PRICE_TIERS,
    TICKET_OPTIONS,
    type MembershipChoice,
} from "./options";
import { receiptNumber } from "./receipt";
import { REGISTRATION_STATUS_LABELS, REGISTRATION_STATUSES, type RegistrationStatus } from "./status";
import { isStripeEventDetail, type StripeEventDetail } from "./stripe";

/** The detail page for one registration. */
export function attendeeHref(id: string): string {
    return `${ATTENDEES_PATH}/${encodeURIComponent(id)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a path segment can be a registration id (anything else is a 404 without a query). */
export function isRegistrationId(value: string): boolean {
    return UUID.test(value);
}

/**
 * A payment in the Stripe dashboard.
 *
 * @remarks
 * Test payments live under `/test/`. Stripe sends the signed-in user to whichever account (or
 * sandbox) they last used, so someone with several accounts may have to switch to GANZ's first.
 */
export function stripePaymentUrl(paymentIntentId: string, livemode: boolean): string {
    return `https://dashboard.stripe.com/${livemode ? "" : "test/"}payments/${encodeURIComponent(paymentIntentId)}`;
}

// Rows ----------------------------------------------------------------------------------------------

/**
 * The `registrations` columns the detail page reads: every answer and payment fact, but not the
 * internal keys (`dedupe_key`, `policy_text_sha256`).
 */
export const ATTENDEE_DETAIL_COLUMNS =
    "id, public_ref, status, membership_choice, ticket_option, tier, price_cents, full_name, pronouns, email, phone, connection_to_gestalt, heard_about, membership_name, membership_email, policy_version, policy_accepted_at, stripe_payment_intent_id, amount_paid_cents, paid_at, refunded_amount_cents, refunded_at, membership_decided_at, cancelled_at, converted_to_non_member_at, created_at, livemode";

export type AttendeeDetailRow = Pick<
    Tables<"registrations">,
    | "id"
    | "public_ref"
    | "status"
    | "membership_choice"
    | "ticket_option"
    | "tier"
    | "price_cents"
    | "full_name"
    | "pronouns"
    | "email"
    | "phone"
    | "connection_to_gestalt"
    | "heard_about"
    | "membership_name"
    | "membership_email"
    | "policy_version"
    | "policy_accepted_at"
    | "stripe_payment_intent_id"
    | "amount_paid_cents"
    | "paid_at"
    | "refunded_amount_cents"
    | "refunded_at"
    | "membership_decided_at"
    | "cancelled_at"
    | "converted_to_non_member_at"
    | "created_at"
    | "livemode"
>;

export const PRIVATE_DETAIL_COLUMNS = "dietary, dietary_details, access_requirements";
export type PrivateDetailRow = Pick<Tables<"registration_private_details">, "dietary" | "dietary_details" | "access_requirements">;

export const AUDIT_ENTRY_COLUMNS = "id, actor, action, from_status, to_status, before, after, reason, created_at";
export type AuditEntryRow = Pick<
    Tables<"registration_audit_log">,
    "id" | "actor" | "action" | "from_status" | "to_status" | "before" | "after" | "reason" | "created_at"
>;

export const REVIEW_EVENT_COLUMNS = "id, type, detail, stripe_created_at";
export type ReviewEventRow = Pick<Tables<"stripe_events">, "id" | "type" | "detail" | "stripe_created_at">;

// The page ------------------------------------------------------------------------------------------

/** What GANZ compare against their membership records. Members (and people joining) only. */
export interface MembershipCheck {
    choice: Exclude<MembershipChoice, "non_member">;
    choiceLabel: string;
    membershipName: string;
    membershipEmail: string;
    /** The name and email on the registration, to compare with. */
    registrationName: string;
    registrationEmail: string;
    isNameDifferent: boolean;
    isEmailDifferent: boolean;
}

export interface PaymentSummary {
    priceText: string;
    /** e.g. "$1,085", or "Not paid". */
    amountPaidText: string;
    paidAt: string | null;
    paidAtIso: string | null;
    /** e.g. "$200", or `null` when nothing was refunded. */
    refundedText: string | null;
    refundedAt: string | null;
    paymentIntentId: string | null;
    stripeUrl: string | null;
    /** The numbers on GANZ's receipts (P2-19b): the registration's, plus one for a paid difference. */
    receiptNumbers: string[];
}

export interface AttendeeAnswers {
    fullName: string;
    pronouns: string | null;
    email: string;
    phone: string | null;
    connectionToGestalt: string | null;
    heardAbout: string | null;
}

/** The sensitive answers. `null` when they've been deleted by the retention step. */
export interface PrivateAnswers {
    dietary: string[];
    dietaryDetails: string | null;
    accessRequirements: string | null;
}

export interface AttendeeDetail {
    id: string;
    publicRef: string;
    name: string;
    status: RegistrationStatus;
    statusLabel: string;
    statusDescription: string;
    isTest: boolean;
    ticketLabel: string;
    tierLabel: string;
    membershipLabel: string;
    registeredAt: string;
    registeredAtIso: string;
    membershipCheck: MembershipCheck | null;
    /** When GANZ approved or declined the membership. */
    membershipDecidedAt: string | null;
    cancelledAt: string | null;
    /** When a member paid the difference and became a non-member registration (P2-23b). */
    convertedAt: string | null;
    payment: PaymentSummary;
    answers: AttendeeAnswers;
    privateAnswers: PrivateAnswers | null;
    policy: { version: string; acceptedAt: string };
}

/** Names compared loosely: case, spacing and accents don't count as a difference. */
function normaliseName(name: string): string {
    return name.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function toMembershipCheck(row: AttendeeDetailRow): MembershipCheck | null {
    const { membership_choice: choice, membership_name: name, membership_email: email } = row;
    if (choice === "non_member" || !name || !email) return null;

    return {
        choice,
        choiceLabel: MEMBERSHIP_CHOICE_LABELS[choice],
        membershipName: name,
        membershipEmail: email,
        registrationName: row.full_name,
        registrationEmail: row.email,
        isNameDifferent: normaliseName(name) !== normaliseName(row.full_name),
        isEmailDifferent: email !== row.email,
    };
}

const dateOrNull = (iso: string | null) => (iso ? formatConferenceDateTime(iso) : null);

function toPaymentSummary(row: AttendeeDetailRow): PaymentSummary {
    const refunded = toCents(row.refunded_amount_cents);
    const paymentIntentId = row.stripe_payment_intent_id;

    return {
        priceText: formatCents(toCents(row.price_cents)),
        amountPaidText: row.amount_paid_cents === null ? "Not paid" : formatCents(toCents(row.amount_paid_cents)),
        paidAt: dateOrNull(row.paid_at),
        paidAtIso: row.paid_at,
        refundedText: refunded > 0 ? formatCents(refunded) : null,
        refundedAt: dateOrNull(row.refunded_at),
        paymentIntentId,
        stripeUrl: paymentIntentId ? stripePaymentUrl(paymentIntentId, row.livemode) : null,
        receiptNumbers:
            row.amount_paid_cents === null
                ? []
                : [
                      receiptNumber(row.public_ref, "registration"),
                      ...(row.converted_to_non_member_at ? [receiptNumber(row.public_ref, "difference")] : []),
                  ],
    };
}

function toPrivateAnswers(row: PrivateDetailRow | null): PrivateAnswers | null {
    if (!row) return null;
    return {
        dietary: row.dietary.map((requirement) => DIETARY_REQUIREMENT_LABELS[requirement]),
        dietaryDetails: row.dietary_details,
        accessRequirements: row.access_requirements,
    };
}

export function toAttendeeDetail(row: AttendeeDetailRow, privateRow: PrivateDetailRow | null): AttendeeDetail {
    return {
        id: row.id,
        publicRef: row.public_ref,
        name: row.full_name,
        status: row.status,
        statusLabel: adminStatusLabel(row),
        statusDescription: REGISTRATION_STATUS_DESCRIPTIONS[row.status],
        isTest: !row.livemode,
        ticketLabel: TICKET_OPTION_SHORT_LABELS[row.ticket_option],
        tierLabel: PRICE_TIER_LABELS[row.tier],
        membershipLabel: MEMBERSHIP_SHORT_LABELS[row.membership_choice],
        registeredAt: formatConferenceDateTime(row.created_at),
        registeredAtIso: row.created_at,
        membershipCheck: toMembershipCheck(row),
        membershipDecidedAt: dateOrNull(row.membership_decided_at),
        cancelledAt: dateOrNull(row.cancelled_at),
        convertedAt: dateOrNull(row.converted_to_non_member_at),
        payment: toPaymentSummary(row),
        answers: {
            fullName: row.full_name,
            pronouns: row.pronouns,
            email: row.email,
            phone: row.phone,
            connectionToGestalt: row.connection_to_gestalt ? GESTALT_CONNECTION_LABELS[row.connection_to_gestalt] : null,
            heardAbout: row.heard_about ? HEARD_ABOUT_LABELS[row.heard_about] : null,
        },
        privateAnswers: toPrivateAnswers(privateRow),
        policy: { version: row.policy_version, acceptedAt: formatConferenceDateTime(row.policy_accepted_at) },
    };
}

// The timeline --------------------------------------------------------------------------------------

/** Labels for every field an audit snapshot can hold (see `audit.ts` and `create_pending_registration`). */
const AUDIT_FIELD_LABELS: Record<string, string> = {
    status: "Status",
    full_name: "Name",
    pronouns: "Pronouns",
    email: "Email",
    phone: "Phone",
    membership_name: "Name used to join GANZ",
    membership_email: "Email used to join GANZ",
    refunded_amount_cents: "Refunded",
    dietary: "Dietary requirements",
    dietary_details: "Dietary details",
    access_requirements: "Access requirements",
    ticket_option: "Ticket",
    tier: "Tier",
    price_cents: "Price",
    amount_paid_cents: "Paid",
    membership_choice: "Membership",
    difference_cents: "Difference",
    link_expires_at: "Link expires",
    refund_id: "Stripe refund",
};

const isOneOf = <const T extends string>(values: readonly T[], value: string): value is T => values.some((known) => known === value);

/** One snapshot value as text, using the same labels as the rest of the page. */
function formatAuditValue(field: string, value: Json | undefined): string {
    if (value === undefined || value === null || value === "") return "(empty)";
    if (value === REDACTED) return "(hidden)";
    if (typeof value === "number" && field.endsWith("_cents")) return formatCents(toCents(value));
    if (typeof value === "string") {
        if (field === "status" && isOneOf(REGISTRATION_STATUSES, value)) return REGISTRATION_STATUS_LABELS[value];
        if (field === "ticket_option" && isOneOf(TICKET_OPTIONS, value)) return TICKET_OPTION_SHORT_LABELS[value];
        if (field === "tier" && isOneOf(PRICE_TIERS, value)) return PRICE_TIER_LABELS[value];
        if (field === "membership_choice" && isOneOf(MEMBERSHIP_CHOICES, value)) return MEMBERSHIP_SHORT_LABELS[value];
        if (field.endsWith("_at") && !Number.isNaN(Date.parse(value))) return formatConferenceDateTime(value);
        return value;
    }
    return JSON.stringify(value);
}

const asObject = (value: Json): { [key: string]: Json | undefined } =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};

export interface TimelineChange {
    field: string;
    label: string;
    /** `null` when the field had no earlier value in the snapshot (e.g. a new registration). */
    before: string | null;
    after: string | null;
    /** A private detail: only the fact that it changed is recorded. */
    isRedacted: boolean;
}

export interface TimelineEntry {
    id: number;
    action: AuditAction;
    title: string;
    actor: AuditActor;
    actorLabel: string;
    at: string;
    atIso: string;
    statusChange: { from: string | null; to: string } | null;
    changes: TimelineChange[];
    reason: string | null;
}

/**
 * One audit row as a timeline entry.
 *
 * @remarks
 * The status change is shown on its own, so `status` is left out of {@link TimelineEntry.changes}.
 * A redacted private detail shows as "(hidden)" on both sides.
 */
export function toTimelineEntry(row: AuditEntryRow): TimelineEntry {
    const before = asObject(row.before);
    const after = asObject(row.after);
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((field) => field !== "status");

    const statusChange =
        row.to_status && row.to_status !== row.from_status
            ? {
                  from: row.from_status ? REGISTRATION_STATUS_LABELS[row.from_status] : null,
                  to: REGISTRATION_STATUS_LABELS[row.to_status],
              }
            : null;

    return {
        id: row.id,
        action: row.action,
        title: AUDIT_ACTION_LABELS[row.action],
        actor: row.actor,
        actorLabel: AUDIT_ACTOR_LABELS[row.actor],
        at: formatConferenceDateTime(row.created_at),
        atIso: row.created_at,
        statusChange,
        changes: fields.map((field) => ({
            field,
            label: AUDIT_FIELD_LABELS[field] ?? field,
            before: field in before ? formatAuditValue(field, before[field]) : null,
            after: field in after ? formatAuditValue(field, after[field]) : null,
            isRedacted: before[field] === REDACTED || after[field] === REDACTED,
        })),
        reason: row.reason,
    };
}

// Stripe flags --------------------------------------------------------------------------------------

/** What each `needs_review` reason means, for GANZ. */
export const STRIPE_REVIEW_DETAIL_LABELS = {
    unknown_registration: "Stripe sent a payment for a registration that couldn't be found.",
    amount_mismatch: "The amount Stripe reported doesn't match the price of this registration.",
    currency_mismatch: "Stripe reported a payment in a currency other than AUD.",
    transition_not_allowed: "Stripe reported a change that doesn't fit this registration's status, so it wasn't applied.",
    partial_refund: "Part of the payment was refunded in Stripe. The status hasn't changed.",
    payment_not_paid: "Stripe reported a finished checkout that wasn't paid.",
    session_mismatch: "Stripe reported a checkout that isn't the one saved on this registration.",
    livemode_mismatch: "A test payment was reported for a real registration, or the other way round.",
    refund_before_payment: "A refund arrived before the payment was recorded.",
} as const satisfies Record<StripeEventDetail, string>;

export interface ReviewFlag {
    eventId: string;
    type: string;
    message: string;
    at: string;
}

export function toReviewFlag(row: ReviewEventRow): ReviewFlag {
    return {
        eventId: row.id,
        type: row.type,
        message:
            row.detail && isStripeEventDetail(row.detail)
                ? STRIPE_REVIEW_DETAIL_LABELS[row.detail]
                : "Stripe reported something that needs checking.",
        at: formatConferenceDateTime(row.stripe_created_at),
    };
}

// Emails --------------------------------------------------------------------------------------------

export const EMAIL_LOG_COLUMNS = "id, template, trigger, to_address, status, attempts, last_error, sent_at, created_at, updated_at";
export type EmailLogRow = Pick<
    Tables<"email_log">,
    "id" | "template" | "trigger" | "to_address" | "status" | "attempts" | "last_error" | "sent_at" | "created_at" | "updated_at"
>;

/** One email in the attendee page's Emails section (P2-19). */
export interface EmailHistoryEntry {
    id: string;
    label: string;
    toAddress: string;
    status: EmailStatus;
    statusLabel: string;
    /** Resent by an admin (P2-24) rather than sent automatically. */
    isManual: boolean;
    /** When it was sent, or when it was first queued if it hasn't been. */
    at: string;
    atIso: string;
    attempts: number;
    /** Resend's status and error code, for a failed email. */
    lastError: string | null;
    /** Failed, or stuck sending for longer than a send can take. */
    canRetry: boolean;
}

export function toEmailHistoryEntry(row: EmailLogRow, now: Date): EmailHistoryEntry {
    const isStuck = row.status === "queued" && now.getTime() - new Date(row.updated_at).getTime() > EMAIL_RETRY_AFTER_MINUTES * 60_000;
    const atIso = row.sent_at ?? row.created_at;
    return {
        id: row.id,
        label: EMAIL_TEMPLATE_LABELS[row.template],
        toAddress: row.to_address,
        status: row.status,
        statusLabel: EMAIL_STATUS_LABELS[row.status],
        isManual: row.trigger === "manual",
        at: formatConferenceDateTime(atIso),
        atIso,
        attempts: row.attempts,
        lastError: row.status === "sent" ? null : row.last_error,
        canRetry: row.status === "failed" || isStuck,
    };
}
