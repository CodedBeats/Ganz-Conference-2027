/**
 * What the success and cancelled pages show when someone comes back from Stripe Checkout (P2-18).
 *
 * @remarks
 * Always worked out from the registration in the database, never from the URL: Stripe's redirect
 * only says where the person clicked, and the webhook (which may land a few seconds later) is what
 * records the payment. The `?ref=` in the URL is the registration's `public_ref` (32 random hex
 * characters), so it can't be guessed or counted through.
 *
 * All the wording lives here so it's in one place. Member wording uses
 * {@link APPROVAL_TURNAROUND} (P2-03 item 3).
 *
 * Client-safe.
 *
 * @module
 */
import { APPROVAL_TURNAROUND, CHECKOUT_HOLD_GRACE_MINUTES } from "./config";
import { DIFFERENCE_RETURN_PARAM } from "./difference";
import type { Audience, PriceTier, TicketOption } from "./options";
import type { RegistrationStatus } from "./status";

/** The shape of `registrations.public_ref`. */
const PUBLIC_REF = /^[0-9a-f]{32}$/;

/**
 * Reads the `?ref=` search param.
 *
 * @returns The reference, or `null` for anything that isn't one (missing, repeated, malformed), so
 * nothing else is ever sent to the database.
 */
export function parsePublicRef(value: string | string[] | undefined): string | null {
    if (typeof value !== "string") return null;
    const ref = value.trim().toLowerCase();
    return PUBLIC_REF.test(ref) ? ref : null;
}

/**
 * Whether the person came back from a "pay the difference" link (P2-23b), from the `?for=` param.
 *
 * @remarks
 * Only changes the wording while the payment is still landing: the state itself always comes from
 * the database.
 */
export function isDifferenceReturn(value: string | string[] | undefined): boolean {
    return value === DIFFERENCE_RETURN_PARAM.value;
}

/**
 * The only registration fields the return pages read: no name, email or private details, so a
 * leaked link shows nothing personal.
 */
export interface ReturnPageRegistration {
    status: RegistrationStatus;
    ticketOption: TicketOption;
    audience: Audience;
    tier: PriceTier;
    priceCents: number;
    checkoutExpiresAt: Date;
    /** `false` for the pre-launch preview with Stripe test cards. */
    livemode: boolean;
}

/** The result of looking a registration up by its reference. */
export type ReturnPageLookup =
    | { kind: "found"; registration: ReturnPageRegistration }
    | { kind: "not_found" }
    /** The database couldn't be reached; the page retries on its own. */
    | { kind: "unavailable" };

/** Which page the person landed on: Stripe's success URL or its cancel URL. */
export type ReturnPage = "success" | "cancelled";

export type ReturnPageState =
    /** Paid on Stripe, waiting for the webhook. Refreshes itself. */
    | "processing"
    /** Never paid: cancelled, abandoned, or the checkout window has passed. */
    | "not_completed"
    /** Came back from a difference link without paying it (P2-23b). */
    | "difference_not_paid"
    /** A non-member who has paid. */
    | "confirmed"
    /** A member who has paid; GANZ are checking the membership. */
    | "membership_check"
    /** A member whose membership GANZ have confirmed. */
    | "approved"
    | "membership_not_verified"
    | "refunded"
    | "cancelled"
    | "not_found"
    | "unavailable";

/**
 * Decides what to show.
 *
 * @remarks
 * A pending registration on the success page is `processing` while its checkout window (plus the
 * grace period) is open, since the person has just paid and the webhook is on its way. On the
 * cancelled page the person chose not to pay, so it's `not_completed`. Either way, once the
 * registration is paid the real status is shown, wherever they landed.
 *
 * Coming back from a difference link, a registration still awaiting the membership check is
 * `processing` on the success page (the webhook converts it to `confirmed`) and
 * `difference_not_paid` on the cancelled page.
 */
export function toReturnPageState(
    lookup: ReturnPageLookup,
    page: ReturnPage,
    now: Date,
    options: { isDifference?: boolean } = {},
): ReturnPageState {
    if (lookup.kind !== "found") return lookup.kind;
    const { status, checkoutExpiresAt } = lookup.registration;

    if (options.isDifference && status === "awaiting_verification") {
        return page === "success" ? "processing" : "difference_not_paid";
    }

    switch (status) {
        case "pending_payment": {
            const isWindowOpen = checkoutExpiresAt.getTime() + CHECKOUT_HOLD_GRACE_MINUTES * 60_000 > now.getTime();
            return page === "success" && isWindowOpen ? "processing" : "not_completed";
        }
        case "abandoned":
            return "not_completed";
        case "confirmed":
            return "confirmed";
        case "awaiting_verification":
            return "membership_check";
        case "approved":
            return "approved";
        case "rejected":
            return "membership_not_verified";
        case "refunded":
            return "refunded";
        case "cancelled":
            return "cancelled";
    }
}

/** What the person can do next. */
export type ReturnPageAction = "try_again" | "contact" | "home";

export interface ReturnPageCopy {
    /** Small label above the heading. */
    eyebrow: string;
    heading: string;
    paragraphs: readonly string[];
    actions: readonly ReturnPageAction[];
    /** Whether to show the ticket summary (only once there's a registration worth summarising). */
    showsSummary: boolean;
}

/** The wording for every state. */
export const RETURN_PAGE_COPY = {
    processing: {
        eyebrow: "Payment",
        heading: "Finishing your payment…",
        paragraphs: [
            "Stripe is confirming your payment with us. This page updates by itself, usually within a few seconds.",
            "Please keep this page open and don't pay again.",
        ],
        actions: [],
        showsSummary: true,
    },
    not_completed: {
        eyebrow: "Payment not completed",
        heading: "Your payment didn't go through",
        paragraphs: [
            "You haven't been charged, and your registration isn't confirmed yet.",
            "You can try again whenever you're ready. If you fill in the same details within a few minutes, you'll go straight back to the same payment page.",
        ],
        actions: ["try_again", "contact"],
        showsSummary: false,
    },
    difference_not_paid: {
        eyebrow: "Payment not completed",
        heading: "You haven't paid the difference yet",
        paragraphs: [
            "You haven't been charged, and your registration is still waiting for GANZ to confirm your membership.",
            "You can use the link GANZ sent you again until it expires. If you've joined GANZ instead, let them know.",
        ],
        actions: ["contact"],
        showsSummary: false,
    },
    confirmed: {
        eyebrow: "Registration confirmed",
        heading: "You're registered!",
        paragraphs: [
            "Thank you. Your payment has gone through and your place at GANZ Conference 2027 is confirmed.",
            "We'll email your confirmation and conference information to the address you registered with.",
        ],
        actions: ["home"],
        showsSummary: true,
    },
    membership_check: {
        eyebrow: "Payment received",
        heading: "Thank you, your payment has gone through",
        paragraphs: [
            `GANZ will now check your membership, which usually takes ${APPROVAL_TURNAROUND.label}. Your registration is confirmed once they have.`,
            "We'll email you either way, to the address you registered with.",
        ],
        actions: ["home"],
        showsSummary: true,
    },
    approved: {
        eyebrow: "Registration confirmed",
        heading: "You're registered!",
        paragraphs: [
            "GANZ have confirmed your membership, so your place at GANZ Conference 2027 is confirmed at the member price.",
        ],
        actions: ["home"],
        showsSummary: true,
    },
    membership_not_verified: {
        eyebrow: "Membership not verified",
        heading: "GANZ couldn't confirm your membership",
        paragraphs: [
            "We've emailed you about what happens next with this registration. If you have any questions, please get in touch.",
        ],
        actions: ["contact"],
        showsSummary: false,
    },
    refunded: {
        eyebrow: "Refunded",
        heading: "This registration has been refunded",
        paragraphs: ["The refund goes back to the card you paid with. If you have any questions, please get in touch."],
        actions: ["contact"],
        showsSummary: false,
    },
    cancelled: {
        eyebrow: "Cancelled",
        heading: "This registration has been cancelled",
        paragraphs: ["If you think this is a mistake, please get in touch."],
        actions: ["contact"],
        showsSummary: false,
    },
    not_found: {
        eyebrow: "Registration",
        heading: "We couldn't find that registration",
        paragraphs: [
            "The link may be incomplete. If you've just paid, check your email for your confirmation, or get in touch and we'll look it up.",
        ],
        actions: ["contact", "home"],
        showsSummary: false,
    },
    unavailable: {
        eyebrow: "Registration",
        heading: "We couldn't load your registration just now",
        paragraphs: ["This page will try again by itself. If you've just paid, your payment is safe - please don't pay again."],
        actions: [],
        showsSummary: false,
    },
} as const satisfies Record<ReturnPageState, ReturnPageCopy>;

/** The states that keep checking the database until something changes. */
export function refreshesItself(state: ReturnPageState): boolean {
    return state === "processing" || state === "unavailable";
}

/** How often, and for how long, a refreshing page checks again. */
export const RETURN_PAGE_REFRESH = {
    intervalMs: 3_000,
    maxWaitMs: 90_000,
    checking: "Checking for your payment…",
    timedOut:
        "This is taking longer than usual. If your payment went through, you'll get an email once it's confirmed - there's no need to pay again. You can also refresh this page later.",
} as const;

/** Shown on test registrations made during the pre-launch preview. */
export const TEST_REGISTRATION_NOTE = "Test registration: paid with a Stripe test card, so no real money was taken.";
