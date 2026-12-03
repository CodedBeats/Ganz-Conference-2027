/**
 * GANZ's tax receipts (P2-19b): which payment a receipt is for, its number and what it says.
 *
 * @remarks
 * A registration can have two payments: the registration itself, and (for a member whose
 * membership couldn't be confirmed) a paid difference to the non-member price (P2-23b). Each gets
 * its own receipt, for exactly what that payment was. Paying the difference changes the
 * registration (price, membership choice, amount paid), so the registration's own receipt is
 * worked back from what was paid before it: the total paid minus the paid difference links, at the
 * member price.
 *
 * The wording still to confirm with GANZ is in {@link GANZ_RECEIPT_DETAILS}. Client-safe.
 *
 * @module
 */
import type { Tables } from "@/types/database";
import { GANZ_RECEIPT_DETAILS } from "./config";
import { toCents, type Cents } from "./money";
import { PRICE_TIER_LABELS, TICKET_OPTION_LABELS, type Audience, type TicketOption } from "./options";

export type ReceiptKind = "registration" | "difference";

/** One payment, as its receipt shows it. */
export interface ReceiptPayment {
    kind: ReceiptKind;
    number: string;
    amount: Cents;
    paidAt: string;
    /** What was bought, e.g. "GANZ Conference 2027 – Three-day conference only, Early Bird, GANZ member price". */
    description: string;
    /** Stripe's payment id, for anyone matching the receipt to a payment. */
    paymentReference: string | null;
}

/**
 * The receipt number: the registration's reference, shortened, with a suffix for a difference.
 *
 * @remarks
 * `public_ref` is 32 random hex characters, so its first 8 are unique in practice for a conference
 * this size, and the admin attendee page shows the same number. e.g. `GANZ27-3F9A0C1B-D`.
 */
export function receiptNumber(publicRef: string, kind: ReceiptKind): string {
    const suffix = kind === "difference" ? GANZ_RECEIPT_DETAILS.differenceSuffix : "";
    return `${GANZ_RECEIPT_DETAILS.numberPrefix}${publicRef.slice(0, 8).toUpperCase()}${suffix}`;
}

const PRICE_NAMES = {
    member: "GANZ member price",
    non_member: "non-member price",
} as const satisfies Record<Audience, string>;

const conferenceName = (option: TicketOption) => `GANZ Conference 2027 – ${TICKET_OPTION_LABELS[option]}`;

/** The registration columns a receipt is worked out from. */
export const RECEIPT_REGISTRATION_COLUMNS =
    "public_ref, ticket_option, audience, tier, amount_paid_cents, paid_at, stripe_payment_intent_id, converted_to_non_member_at";

export type ReceiptRegistrationRow = Pick<
    Tables<"registrations">,
    | "public_ref"
    | "ticket_option"
    | "audience"
    | "tier"
    | "amount_paid_cents"
    | "paid_at"
    | "stripe_payment_intent_id"
    | "converted_to_non_member_at"
>;

export const RECEIPT_LINK_COLUMNS = "id, amount_cents, paid_at, payment_intent_id, status";

export type ReceiptLinkRow = Pick<Tables<"membership_difference_payments">, "id" | "amount_cents" | "paid_at" | "payment_intent_id" | "status">;

/**
 * The receipt for the registration payment itself.
 *
 * @param paidLinks - The registration's paid difference links, whose amounts aren't part of it.
 * @returns `null` before the registration has been paid.
 */
export function toRegistrationReceipt(row: ReceiptRegistrationRow, paidLinks: readonly ReceiptLinkRow[]): ReceiptPayment | null {
    if (row.amount_paid_cents === null || !row.paid_at) return null;

    const differences = paidLinks.filter((link) => link.status === "paid").reduce((sum, link) => sum + link.amount_cents, 0);
    const amount = row.amount_paid_cents - differences;
    if (amount <= 0) return null;

    // A converted registration paid this one at the member price
    const audience: Audience = row.converted_to_non_member_at ? "member" : row.audience;
    return {
        kind: "registration",
        number: receiptNumber(row.public_ref, "registration"),
        amount: toCents(amount),
        paidAt: row.paid_at,
        description: `${conferenceName(row.ticket_option)}, ${PRICE_TIER_LABELS[row.tier]}, ${PRICE_NAMES[audience]}`,
        paymentReference: row.stripe_payment_intent_id,
    };
}

/**
 * The receipt for a paid difference to the non-member price.
 *
 * @returns `null` unless the link has been paid.
 */
export function toDifferenceReceipt(row: Pick<ReceiptRegistrationRow, "public_ref" | "ticket_option" | "tier">, link: ReceiptLinkRow): ReceiptPayment | null {
    if (link.status !== "paid" || !link.paid_at) return null;
    return {
        kind: "difference",
        number: receiptNumber(row.public_ref, "difference"),
        amount: toCents(link.amount_cents),
        paidAt: link.paid_at,
        description: `Difference to the ${PRICE_TIER_LABELS[row.tier]} non-member price: ${conferenceName(row.ticket_option)}`,
        paymentReference: link.payment_intent_id,
    };
}
