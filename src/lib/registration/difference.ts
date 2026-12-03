/**
 * Paying the difference (P2-23b): when GANZ can't confirm a membership, they send the person a
 * Stripe link to pay the difference to the non-member price. Paying it converts the registration
 * to a non-member one and confirms it; the link's expiry (24 hours) is GANZ's deadline.
 *
 * @remarks
 * The amount is always worked out by `membership_difference_quote` from `ticket_prices` (the
 * non-member price at the registration's own tier, minus what they paid), never typed in or sent
 * from the browser. Everything here is display and Stripe parameters; the calls are in
 * `difference.server.ts` and `adminActions.ts`.
 *
 * Client-safe (Stripe types only, no SDK import).
 *
 * @module
 */
import type Stripe from "stripe";
import type { Tables } from "@/types/database";
import { formatConferenceDateTime } from "./attendees";
import { CHECKOUT_RETURN_PATHS, checkoutLineItemName } from "./checkout";
import { CHECKOUT_TAX, DIFFERENCE_LINK_MINUTES } from "./config";
import { formatCents, toCents, type Cents } from "./money";
import { PRICE_TIER_LABELS, type PriceTier, type TicketOption } from "./options";
import { buildDifferenceCheckoutMetadata, STRIPE_CURRENCY } from "./stripe";

/** Matches the `difference_payment_status` enum. */
export const DIFFERENCE_PAYMENT_STATUSES = ["open", "paid", "expired"] as const;
export type DifferencePaymentStatus = (typeof DIFFERENCE_PAYMENT_STATUSES)[number];

export const DIFFERENCE_PAYMENT_STATUS_LABELS = {
    open: "Waiting for payment",
    paid: "Paid",
    expired: "Expired",
} as const satisfies Record<DifferencePaymentStatus, string>;

/** The search param that tells the return pages the person was paying the difference. */
export const DIFFERENCE_RETURN_PARAM = { name: "for", value: "difference" } as const;

/** The success or cancel URL for a difference link. */
export function differenceReturnUrl(origin: string, page: keyof typeof CHECKOUT_RETURN_PATHS, publicRef: string): string {
    const url = new URL(CHECKOUT_RETURN_PATHS[page], origin);
    url.searchParams.set("ref", publicRef);
    url.searchParams.set(DIFFERENCE_RETURN_PARAM.name, DIFFERENCE_RETURN_PARAM.value);
    return url.toString();
}

/** What a difference link's Checkout Session is made from. */
export interface DifferenceCheckout {
    registrationId: string;
    publicRef: string;
    email: string;
    ticketOption: TicketOption;
    tier: PriceTier;
    /** The difference, from `membership_difference_quote`. */
    amount: Cents;
    /** The non-member price the registration converts to. */
    fullPrice: Cents;
    /** What they've already paid (the member price). */
    memberPrice: Cents;
    expiresAt: Date;
}

/**
 * When a link made now expires.
 *
 * @remarks
 * Whole seconds, like Stripe's `expires_at`, so the deadline saved on the link is exactly the
 * session's.
 */
export function differenceLinkExpiry(now: Date): Date {
    const expiry = now.getTime() + DIFFERENCE_LINK_MINUTES * 60_000;
    return new Date(Math.floor(expiry / 1000) * 1000);
}

/** The line item's description: how the difference was worked out, and the tax note. */
export function differenceLineItemDescription(checkout: Pick<DifferenceCheckout, "tier" | "fullPrice" | "memberPrice">): string {
    return [
        `${PRICE_TIER_LABELS[checkout.tier]} non-member price (${formatCents(checkout.fullPrice)}) minus the member price you've already paid (${formatCents(checkout.memberPrice)}).`,
        CHECKOUT_TAX.note,
    ].join(" ");
}

/**
 * The parameters for a difference link's `stripe.checkout.sessions.create`.
 *
 * @remarks
 * Set up like the registration's own session (card only, our metadata on the session and its
 * payment intent, the tax setting from {@link CHECKOUT_TAX}), with `purpose: membership_difference`
 * in the metadata so the webhook applies it as a difference payment.
 */
export function buildDifferenceCheckoutParams(checkout: DifferenceCheckout, origin: string): Stripe.Checkout.SessionCreateParams {
    const metadata = buildDifferenceCheckoutMetadata(checkout.registrationId);
    const name = `${checkoutLineItemName(checkout.ticketOption)} - difference to the non-member price`;

    return {
        mode: "payment",
        allowed_payment_method_types: ["card"],
        line_items: [
            {
                quantity: 1,
                price_data: {
                    currency: STRIPE_CURRENCY,
                    unit_amount: checkout.amount,
                    product_data: { name, description: differenceLineItemDescription(checkout) },
                },
            },
        ],
        customer_email: checkout.email,
        client_reference_id: checkout.registrationId,
        metadata,
        // Stripe's own receipt in live mode, whatever the account setting is (see buildCheckoutSessionParams)
        payment_intent_data: { metadata, description: name, receipt_email: checkout.email },
        expires_at: Math.floor(checkout.expiresAt.getTime() / 1000),
        success_url: differenceReturnUrl(origin, "success", checkout.publicRef),
        cancel_url: differenceReturnUrl(origin, "cancelled", checkout.publicRef),
        submit_type: "pay",
        ...(CHECKOUT_TAX.createInvoice ? { invoice_creation: { enabled: true } } : {}),
    };
}

/**
 * The Stripe idempotency key for one attempt at making a link.
 *
 * @remarks
 * Unique per attempt (the SDK reuses it for its own network retries), so making a new link after
 * an expired one, or after a failed attempt, always gets a fresh session. Two links at once are
 * stopped by the database (one open link per registration).
 */
export function differenceIdempotencyKey(registrationId: string, attemptId: string): string {
    return `difference:${registrationId}:${attemptId}`;
}

// Display -------------------------------------------------------------------------------------------

/** What the detail page reads for each link. */
export const DIFFERENCE_LINK_COLUMNS = "id, checkout_url, amount_cents, full_price_cents, expires_at, status, paid_at, refunded_amount_cents, created_at";
export type DifferenceLinkRow = Pick<
    Tables<"membership_difference_payments">,
    "id" | "checkout_url" | "amount_cents" | "full_price_cents" | "expires_at" | "status" | "paid_at" | "refunded_amount_cents" | "created_at"
>;

/** The difference as `membership_difference_quote` worked it out. */
export interface DifferenceQuote {
    amount: Cents;
    amountText: string;
    fullPriceText: string;
}

export function toDifferenceQuote(row: { amount_cents: number; full_price_cents: number }): DifferenceQuote {
    return {
        amount: toCents(row.amount_cents),
        amountText: formatCents(toCents(row.amount_cents)),
        fullPriceText: formatCents(toCents(row.full_price_cents)),
    };
}

export interface DifferenceLink {
    id: string;
    status: DifferencePaymentStatus;
    statusLabel: string;
    /** Only while the link can still be paid. */
    url: string | null;
    amountText: string;
    sentAt: string;
    expiresAt: string;
    expiresAtIso: string;
    /** Open, but the deadline has passed (Stripe's expiry event is on its way). */
    isPastDeadline: boolean;
    paidAt: string | null;
}

export function toDifferenceLink(row: DifferenceLinkRow, now: Date): DifferenceLink {
    const isPastDeadline = row.status === "open" && new Date(row.expires_at).getTime() <= now.getTime();
    return {
        id: row.id,
        status: row.status,
        statusLabel: DIFFERENCE_PAYMENT_STATUS_LABELS[row.status],
        url: row.status === "open" && !isPastDeadline ? row.checkout_url : null,
        amountText: formatCents(toCents(row.amount_cents)),
        sentAt: formatConferenceDateTime(row.created_at),
        expiresAt: formatConferenceDateTime(row.expires_at),
        expiresAtIso: row.expires_at,
        isPastDeadline,
        paidAt: row.paid_at ? formatConferenceDateTime(row.paid_at) : null,
    };
}

/** Everything the detail page shows about the difference. */
export interface DifferenceSummary {
    /** What a new link would charge; `null` unless the registration is awaiting the check. */
    quote: DifferenceQuote | null;
    /** Newest first. */
    links: DifferenceLink[];
}

/** The link that can still be paid, if there is one. */
export function openDifferenceLink(summary: DifferenceSummary): DifferenceLink | null {
    return summary.links.find((link) => link.status === "open") ?? null;
}
