/**
 * What each registration email says (P2-19).
 *
 * @remarks
 * Each template turns an {@link EmailContent} into an {@link EmailDocument}; `layout.ts` renders it.
 * The wording that depends on an open GANZ question comes from `config.ts`
 * ({@link APPROVAL_TURNAROUND}, {@link MEMBERSHIP_FOLLOWUP_HOURS}, {@link JOIN_GANZ_URL}), so it's
 * changed in one place.
 *
 * Only the columns in {@link EMAIL_REGISTRATION_COLUMNS} are ever used: never the private details
 * (dietary, access), which don't belong in an email.
 *
 * Client-safe, so the admin preview page can render them with sample data.
 *
 * @module
 */
import type { Tables } from "@/types/database";
import { attendeeHref } from "../attendeeDetail";
import {
    APPROVAL_TURNAROUND,
    EARLY_BIRD_TIMEZONE,
    GANZ_ORGANISATION,
    GANZ_RECEIPT_DETAILS,
    JOIN_GANZ_URL,
    REGISTER_EVENT_DETAILS,
} from "../config";
import type { EmailTemplate } from "../emails";
import { formatCents, formatCentsExact, toCents, type Cents } from "../money";
import { PRICE_TIER_LABELS, TICKET_OPTION_LABELS, type Audience, type PriceTier, type TicketOption } from "../options";
import type { ReceiptPayment } from "../receipt";
import { renderEmailDocument, type EmailBlock, type EmailDocument, type RenderedEmail } from "./layout";

/** The `registrations` columns an email may use. */
export const EMAIL_REGISTRATION_COLUMNS =
    "id, full_name, email, ticket_option, audience, tier, price_cents, amount_paid_cents, refunded_amount_cents, paid_at, livemode";

export type EmailRegistrationRow = Pick<
    Tables<"registrations">,
    | "id"
    | "full_name"
    | "email"
    | "ticket_option"
    | "audience"
    | "tier"
    | "price_cents"
    | "amount_paid_cents"
    | "refunded_amount_cents"
    | "paid_at"
    | "livemode"
>;

/** A registration as the templates see it. */
export interface EmailRegistration {
    id: string;
    fullName: string;
    email: string;
    ticketOption: TicketOption;
    audience: Audience;
    tier: PriceTier;
    price: Cents;
    /** Everything paid so far (the original payment, plus a paid difference); `null` before payment. */
    amountPaid: Cents | null;
    refunded: Cents;
    paidAt: string | null;
    livemode: boolean;
}

export function toEmailRegistration(row: EmailRegistrationRow): EmailRegistration {
    return {
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        ticketOption: row.ticket_option,
        audience: row.audience,
        tier: row.tier,
        price: toCents(row.price_cents),
        amountPaid: row.amount_paid_cents === null ? null : toCents(row.amount_paid_cents),
        refunded: toCents(row.refunded_amount_cents),
        paidAt: row.paid_at,
        livemode: row.livemode,
    };
}

/** A "pay the difference" link (P2-23b), as the email shows it. */
export interface DifferenceLinkEmail {
    url: string;
    expiresAt: string;
    amount: Cents;
    /** The non-member price the difference makes it up to. */
    fullPrice: Cents;
}

/** Everything one email needs, by template. */
export type EmailContent =
    | {
          template: Exclude<EmailTemplate, "membership_difference_requested" | "membership_not_verified" | "payment_receipt">;
          registration: EmailRegistration;
      }
    | { template: "membership_difference_requested"; registration: EmailRegistration; link: DifferenceLinkEmail }
    /** `reason`: GANZ's note when they rejected the membership, if they wrote one. */
    | { template: "membership_not_verified"; registration: EmailRegistration; reason: string | null }
    /** `receipt`: the one payment this receipt is for (`receipt.ts`). */
    | { template: "payment_receipt"; registration: EmailRegistration; receipt: ReceiptPayment };

// Shared pieces ------------------------------------------------------------------------------------

const PRICE_NAMES = {
    member: "GANZ member price",
    non_member: "non-member price",
} as const satisfies Record<Audience, string>;

const DATE_TIME = new Intl.DateTimeFormat("en-AU", {
    timeZone: EARLY_BIRD_TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
});

const DATE = new Intl.DateTimeFormat("en-AU", { timeZone: EARLY_BIRD_TIMEZONE, day: "numeric", month: "long", year: "numeric" });

/** e.g. "Friday 4 December 2026 at 3:30 pm (Brisbane time)". */
export function formatEmailDateTime(iso: string): string {
    const parts = DATE_TIME.formatToParts(new Date(iso));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
    const time = `${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}`;
    return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")} at ${time} (Brisbane time)`;
}

const firstName = (registration: EmailRegistration) => registration.fullName.split(/\s+/)[0] || registration.fullName;

const greeting = (registration: EmailRegistration): EmailBlock => ({ kind: "paragraph", text: `Hi ${firstName(registration)},` });

/** What they registered for and what they paid, as label/value rows. */
function registrationRows(registration: EmailRegistration): { label: string; value: string }[] {
    const rows = [
        { label: "Name", value: registration.fullName },
        { label: "Registration", value: TICKET_OPTION_LABELS[registration.ticketOption] },
        { label: "Price", value: `${PRICE_TIER_LABELS[registration.tier]}, ${PRICE_NAMES[registration.audience]}` },
    ];
    if (registration.amountPaid !== null) rows.push({ label: "Amount paid", value: `${formatCents(registration.amountPaid)} AUD` });
    if (registration.paidAt) rows.push({ label: "Paid on", value: DATE.format(new Date(registration.paidAt)) });
    return rows;
}

const registrationDetails = (registration: EmailRegistration): EmailBlock => ({ kind: "details", rows: registrationRows(registration) });

/** When and where, with the workshop dates for the bundle. */
function eventDetails(registration: EmailRegistration): EmailBlock {
    const items: string[] = [];
    if (registration.ticketOption === "conference_workshop") items.push(REGISTER_EVENT_DETAILS.workshop);
    items.push(REGISTER_EVENT_DETAILS.conference, `Venue: ${REGISTER_EVENT_DETAILS.venue}`);
    return { kind: "list", items };
}

const QUESTIONS: EmailBlock = {
    kind: "paragraph",
    text: "If you have any questions, or anything in your registration needs changing, just reply to this email.",
};

const RECEIPTS: EmailBlock = {
    kind: "paragraph",
    text: "Your GANZ tax receipt comes in a separate email, and Stripe also emails a receipt for the card payment.",
};

// Templates ----------------------------------------------------------------------------------------

type Content<T extends EmailTemplate> = Extract<EmailContent, { template: T }>;

/** The templates that need nothing but the registration. */
interface PlainContent {
    registration: EmailRegistration;
}

function nonMemberConfirmation({ registration }: PlainContent): EmailDocument {
    return {
        subject: "Your GANZ Conference 2027 registration is confirmed",
        preheader: "Thank you for registering. Here are your registration details.",
        heading: "You're registered for GANZ Conference 2027",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            { kind: "paragraph", text: "Thank you for registering. Your payment has been received and your place is confirmed." },
            registrationDetails(registration),
            eventDetails(registration),
            RECEIPTS,
            { kind: "paragraph", text: "We'll be in touch closer to the conference with the programme and everything you need to know on the day." },
            QUESTIONS,
        ],
    };
}

function memberPaymentReceived({ registration }: PlainContent): EmailDocument {
    return {
        subject: "Payment received: we're checking your GANZ membership",
        preheader: `GANZ will confirm your membership, usually within ${APPROVAL_TURNAROUND.label}.`,
        heading: "Thank you, your payment has been received",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            {
                kind: "paragraph",
                text: "Thank you for registering for GANZ Conference 2027 at the member price. Before your registration is confirmed, GANZ will check your membership using the name and email you joined with.",
            },
            {
                kind: "note",
                title: "What happens next",
                text: `This usually takes ${APPROVAL_TURNAROUND.label}. We'll email you as soon as your membership is confirmed. If GANZ can't find your membership, we'll be in touch to sort it out.`,
            },
            registrationDetails(registration),
            eventDetails(registration),
            RECEIPTS,
            QUESTIONS,
        ],
    };
}

function membershipApproved({ registration }: PlainContent): EmailDocument {
    return {
        subject: "Membership confirmed: you're registered for GANZ Conference 2027",
        preheader: "GANZ have confirmed your membership, so your registration is confirmed.",
        heading: "Your registration is confirmed",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            { kind: "paragraph", text: "Good news: GANZ have confirmed your membership, so your place at GANZ Conference 2027 is confirmed." },
            registrationDetails(registration),
            eventDetails(registration),
            { kind: "paragraph", text: "We'll be in touch closer to the conference with the programme and everything you need to know on the day." },
            QUESTIONS,
        ],
    };
}

function membershipDifferenceRequested({ registration, link }: Content<"membership_difference_requested">): EmailDocument {
    const deadline = formatEmailDateTime(link.expiresAt);
    const amount = formatCents(link.amount);
    return {
        subject: "Action needed: we couldn't confirm your GANZ membership",
        preheader: `Please join GANZ or pay the ${amount} difference by ${deadline}.`,
        heading: "We couldn't confirm your GANZ membership",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            {
                kind: "paragraph",
                text: "Thank you for registering for GANZ Conference 2027. You registered at the member price, but GANZ couldn't find an active membership under the name and email you joined with.",
            },
            { kind: "note", title: "Please choose one of these by:", text: deadline },
            {
                kind: "list",
                items: [
                    "Join GANZ (or renew your membership), then reply to this email to let us know, and we'll confirm your registration.",
                    `Or pay the difference of ${amount} to the ${PRICE_TIER_LABELS[registration.tier]} non-member price (${formatCents(link.fullPrice)}), using the button below.`,
                ],
            },
            { kind: "button", label: `Pay the difference (${amount})`, href: link.url },
            { kind: "link", label: "Join GANZ", href: JOIN_GANZ_URL },
            {
                kind: "paragraph",
                text: "If we haven't heard from you by then, your registration will be cancelled and your payment refunded.",
            },
            {
                kind: "paragraph",
                text: "If you think your membership should have been found (for example, you joined under a different name or email), just reply to this email and we'll check again.",
            },
        ],
    };
}

function membershipNotVerified({ registration, reason }: Content<"membership_not_verified">): EmailDocument {
    const amount = registration.amountPaid === null ? null : formatCents(registration.amountPaid);
    return {
        subject: "Your GANZ Conference 2027 registration has been refunded",
        preheader: "We couldn't confirm your GANZ membership, so your payment is being refunded.",
        heading: "Your registration has been refunded",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            {
                kind: "paragraph",
                text: "We're sorry, but GANZ couldn't confirm your membership, so your registration at the member price has been cancelled.",
            },
            ...(reason ? [{ kind: "note", title: "A note from GANZ", text: reason } as const] : []),
            {
                kind: "paragraph",
                text: `${amount ? `Your payment of ${amount} AUD` : "Your payment"} is being refunded to the card you paid with. Refunds usually take 5 to 10 business days to appear, depending on your bank.`,
            },
            { kind: "paragraph", text: "If you'd still like to come, you're welcome to register again at the non-member price." },
            QUESTIONS,
        ],
    };
}

function refundProcessed({ registration }: PlainContent): EmailDocument {
    return {
        subject: "Your GANZ Conference 2027 refund",
        preheader: `We've refunded ${formatCents(registration.refunded)} to your card.`,
        heading: "Your refund has been processed",
        isTest: !registration.livemode,
        blocks: [
            greeting(registration),
            {
                kind: "paragraph",
                text: `We've refunded ${formatCents(registration.refunded)} AUD for your GANZ Conference 2027 registration to the card you paid with, so your registration is now cancelled.`,
            },
            { kind: "paragraph", text: "Refunds usually take 5 to 10 business days to appear, depending on your bank." },
            QUESTIONS,
        ],
    };
}

/**
 * GANZ's tax receipt for one payment (P2-19b), laid out like their webinar receipt: who paid whom,
 * when, what for, the total and the GST note.
 */
function paymentReceipt({ registration, receipt }: Content<"payment_receipt">): EmailDocument {
    const ganz = GANZ_ORGANISATION;
    const amount = formatCentsExact(receipt.amount);
    const rows = [
        { label: "Receipt number", value: receipt.number },
        { label: "Date", value: DATE.format(new Date(receipt.paidAt)) },
        { label: "Received from", value: registration.fullName },
        { label: "Received by", value: GANZ_RECEIPT_DETAILS.receivedBy },
        { label: "ABN", value: ganz.abn },
        { label: "Paid by", value: receipt.paymentReference ? `Card (payment reference ${receipt.paymentReference})` : "Card" },
    ];
    return {
        subject: `Your GANZ tax receipt ${receipt.number}`,
        preheader: `Receipt for ${amount} AUD paid to ${ganz.name}.`,
        heading: GANZ_RECEIPT_DETAILS.title,
        isTest: !registration.livemode,
        hasSignOff: false,
        blocks: [
            { kind: "details", rows },
            { kind: "items", rows: [{ description: receipt.description, quantity: 1, amount }], total: `${amount} AUD` },
            { kind: "paragraph", text: GANZ_RECEIPT_DETAILS.gstNote },
            { kind: "paragraph", text: GANZ_RECEIPT_DETAILS.thanks },
            { kind: "paragraph", text: `Please contact us at ${ganz.contactEmail} if you have any questions.` },
        ],
    };
}

function adminNewRegistrationAlert({ registration }: PlainContent, origin: string): EmailDocument {
    const isMember = registration.audience === "member";
    return {
        subject: `New registration: ${registration.fullName}, ${TICKET_OPTION_LABELS[registration.ticketOption]}`,
        preheader: isMember ? "A member registration is waiting for its membership check." : "A non-member registration is confirmed.",
        heading: "New conference registration",
        isTest: !registration.livemode,
        hasSignOff: false,
        blocks: [
            {
                kind: "paragraph",
                text: isMember
                    ? `${registration.fullName} has registered and paid at the member price. Their membership needs checking in the admin dashboard.`
                    : `${registration.fullName} has registered and paid. Their registration is confirmed.`,
            },
            { kind: "details", rows: [...registrationRows(registration), { label: "Email", value: registration.email }] },
            { kind: "button", label: isMember ? "Check their membership" : "View the registration", href: `${origin}${attendeeHref(registration.id)}` },
            { kind: "paragraph", text: `Sent automatically by the ${GANZ_ORGANISATION.shortName} Conference 2027 website.` },
        ],
    };
}

/**
 * Renders one email in HTML and plain text.
 *
 * @param origin - The site's origin (`siteOrigin()`), for the logo and admin links.
 */
export function renderEmail(content: EmailContent, origin: string): RenderedEmail {
    return renderEmailDocument(toDocument(content, origin), origin);
}

function toDocument(content: EmailContent, origin: string): EmailDocument {
    switch (content.template) {
        case "non_member_confirmation":
            return nonMemberConfirmation(content);
        case "member_payment_received":
            return memberPaymentReceived(content);
        case "membership_approved":
            return membershipApproved(content);
        case "refund_processed":
            return refundProcessed(content);
        case "admin_new_registration_alert":
            return adminNewRegistrationAlert(content, origin);
        case "membership_difference_requested":
            return membershipDifferenceRequested(content);
        case "membership_not_verified":
            return membershipNotVerified(content);
        case "payment_receipt":
            return paymentReceipt(content);
    }
}
