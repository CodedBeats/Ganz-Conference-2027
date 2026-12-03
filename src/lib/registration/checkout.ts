/**
 * Everything about a Stripe Checkout Session that can be worked out without calling Stripe: its
 * parameters, the URLs people come back to, and the key that stops a double submit creating a
 * second registration.
 *
 * @remarks
 * Pure, so the exact parameters sent to Stripe are unit tested. `checkout.server.ts` does the
 * calls. The amount always comes from the registration's price snapshot (decided by
 * `create_pending_registration`), never from the browser.
 *
 * Client-safe (Stripe types only, no SDK import).
 *
 * @module
 */
import type Stripe from "stripe";
import { CHECKOUT_TAX, REGISTER_EVENT_DETAILS } from "./config";
import type { Cents } from "./money";
import { PRICE_TIER_LABELS, TICKET_OPTION_LABELS, type Audience, type PriceTier, type TicketOption } from "./options";
import { sha256Hex } from "./policy";
import type { RegistrationInput } from "./schema";
import { buildCheckoutMetadata, STRIPE_CURRENCY } from "./stripe";

/** Where Stripe sends people back to. Both pages look the registration up by its `public_ref`. */
export const CHECKOUT_RETURN_PATHS = {
    success: "/register/success",
    cancelled: "/register/cancelled",
} as const;

export type CheckoutReturnPage = keyof typeof CHECKOUT_RETURN_PATHS;

/** The URL of a return page for one registration. */
export function checkoutReturnUrl(origin: string, page: CheckoutReturnPage, publicRef: string): string {
    const url = new URL(CHECKOUT_RETURN_PATHS[page], origin);
    url.searchParams.set("ref", publicRef);
    return url.toString();
}

type EnvSource = Record<string, string | undefined>;

/**
 * The site's own origin, for the success and cancel URLs.
 *
 * @remarks
 * Built from Vercel's system environment variables rather than the request's Host header:
 * `VERCEL_PROJECT_PRODUCTION_URL` (the real domain) in Production, `VERCEL_BRANCH_URL` (stable per
 * branch) in previews, and localhost in dev. Vercel must have "Automatically expose System
 * Environment Variables" on, which is the default.
 */
export function siteOrigin(env: EnvSource): string {
    if (env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL) {
        return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
    }
    const previewHost = env.VERCEL_BRANCH_URL ?? env.VERCEL_URL;
    if (env.VERCEL_ENV === "preview" && previewHost) return `https://${previewHost}`;
    return `http://localhost:${env.PORT ?? "3000"}`;
}

/** What a Checkout Session is created from: one row returned by `create_pending_registration`. */
export interface CheckoutRegistration {
    id: string;
    publicRef: string;
    ticketOption: TicketOption;
    audience: Audience;
    tier: PriceTier;
    /** The price snapshot. */
    price: Cents;
    email: string;
    checkoutExpiresAt: Date;
}

/** The line item's name, e.g. "GANZ Conference 2027 – Three-day conference only". */
export function checkoutLineItemName(ticketOption: TicketOption): string {
    return `GANZ Conference 2027 – ${TICKET_OPTION_LABELS[ticketOption]}`;
}

/** How the price is named on the line item, e.g. "Early Bird GANZ member price". */
const PRICE_NAMES = {
    member: "GANZ member price",
    non_member: "non-member price",
} as const satisfies Record<Audience, string>;

/** The line item's description: the price it was charged at, the dates and the tax note. */
export function checkoutLineItemDescription(registration: Pick<CheckoutRegistration, "ticketOption" | "audience" | "tier">): string {
    const dates =
        registration.ticketOption === "conference_workshop"
            ? `${REGISTER_EVENT_DETAILS.workshop}. ${REGISTER_EVENT_DETAILS.conference}.`
            : `${REGISTER_EVENT_DETAILS.conference}.`;
    const price = `${PRICE_TIER_LABELS[registration.tier]} ${PRICE_NAMES[registration.audience]}.`;
    return [price, dates, `${REGISTER_EVENT_DETAILS.venue}.`, CHECKOUT_TAX.note].join(" ");
}

/**
 * The parameters for `stripe.checkout.sessions.create`.
 *
 * @remarks
 * - Card only (which includes Apple Pay and Google Pay), so every completed session is already paid
 *   and the shared account's other payment methods (e.g. direct debit for the shop) never show here.
 *   `allowed_payment_method_types` filters what the account has enabled (this API version removed
 *   `payment_method_types`); card is always on, since the shop takes cards too.
 * - The registration id goes in `client_reference_id` and, with our source marker, in the metadata
 *   of both the session and its payment intent: that's how the webhook recognises our payments.
 * - `expires_at` is the registration's own `checkout_expires_at`, so the workshop place hold and
 *   the session end together.
 * - An invoice is only created if GANZ need tax invoices ({@link CHECKOUT_TAX}).
 */
export function buildCheckoutSessionParams(registration: CheckoutRegistration, origin: string): Stripe.Checkout.SessionCreateParams {
    const metadata = buildCheckoutMetadata(registration.id);
    const name = checkoutLineItemName(registration.ticketOption);

    return {
        mode: "payment",
        allowed_payment_method_types: ["card"],
        line_items: [
            {
                quantity: 1,
                price_data: {
                    currency: STRIPE_CURRENCY,
                    unit_amount: registration.price,
                    product_data: { name, description: checkoutLineItemDescription(registration) },
                },
            },
        ],
        customer_email: registration.email,
        client_reference_id: registration.id,
        metadata,
        // receipt_email makes Stripe send its receipt in live mode whatever the account's customer-email
        // setting is (an account-wide setting we never change; GANZ's shop shares it). Test mode never sends one.
        payment_intent_data: { metadata, description: name, receipt_email: registration.email },
        expires_at: Math.floor(registration.checkoutExpiresAt.getTime() / 1000),
        success_url: checkoutReturnUrl(origin, "success", registration.publicRef),
        cancel_url: checkoutReturnUrl(origin, "cancelled", registration.publicRef),
        submit_type: "pay",
        ...(CHECKOUT_TAX.createInvoice ? { invoice_creation: { enabled: true } } : {}),
    };
}

/**
 * The Stripe idempotency key for a registration's Checkout Session.
 *
 * @remarks
 * One session per registration: a retried or repeated create within 24 hours gets the same
 * session back from Stripe instead of a second one.
 */
export function checkoutIdempotencyKey(registrationId: string): string {
    return `checkout:${registrationId}`;
}

/**
 * The double-submit key: a sha256 of every validated answer plus the hash of the terms accepted.
 *
 * @remarks
 * The same answers give the same key, so a double click, or going back from Checkout and
 * submitting again, finds the open registration (and its Checkout Session) instead of creating a
 * second one that also holds a workshop place. Any changed answer gives a new key and a new
 * registration; the old one ends when its session expires.
 *
 * Built from an explicit list, so the key doesn't depend on object key order.
 */
export function registrationDedupeKey(input: RegistrationInput, policySha256: string): Promise<string> {
    const { membership } = input;
    const answers = [
        membership.choice,
        membership.choice === "non_member" ? null : membership.name,
        membership.choice === "non_member" ? null : membership.email,
        input.ticketOption,
        input.quotedTier,
        input.fullName,
        input.pronouns,
        input.email,
        input.phone,
        [...input.dietary].sort(),
        input.dietaryDetails,
        input.accessRequirements,
        input.connectionToGestalt,
        input.heardAbout,
        input.policyVersion,
        policySha256,
    ];
    return sha256Hex(JSON.stringify(answers));
}
