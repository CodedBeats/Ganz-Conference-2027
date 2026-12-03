/**
 * Sample content for every email, for the admin preview page (`/admin/emails`) and the tests.
 *
 * @remarks
 * Made-up people and amounts at the seeded prices, so GANZ can review the wording without a real
 * registration. Client-safe.
 *
 * @module
 */
import type { EmailTemplate } from "../emails";
import { toCents } from "../money";
import { receiptNumber } from "../receipt";
import type { EmailContent, EmailRegistration } from "./templates";

const PAID_AT = "2027-01-12T03:30:00.000Z";
const SAMPLE_PUBLIC_REF = "3f9a0c1b7e2d4a6f8b1c3d5e7f9a0b2c";

const NON_MEMBER: EmailRegistration = {
    id: "00000000-0000-4000-8000-000000000001",
    fullName: "Sam Taylor",
    email: "sam.taylor@example.com",
    ticketOption: "conference_workshop",
    audience: "non_member",
    tier: "early_bird",
    price: toCents(123500),
    amountPaid: toCents(123500),
    refunded: toCents(0),
    paidAt: PAID_AT,
    livemode: true,
};

const MEMBER: EmailRegistration = {
    ...NON_MEMBER,
    id: "00000000-0000-4000-8000-000000000002",
    fullName: "Alex Nguyen",
    email: "alex.nguyen@example.com",
    ticketOption: "conference_only",
    audience: "member",
    price: toCents(48500),
    amountPaid: toCents(48500),
};

/** One sample per template, each typed as that template's content. */
export type EmailPreviews = { [T in EmailTemplate]: EmailContent & { template: T } };

/**
 * One sample per template.
 *
 * @param now - The difference link's deadline is 24 hours after this.
 */
export function emailPreviewContent(now: Date = new Date()): EmailPreviews {
    return {
        non_member_confirmation: { template: "non_member_confirmation", registration: NON_MEMBER },
        member_payment_received: { template: "member_payment_received", registration: MEMBER },
        membership_approved: { template: "membership_approved", registration: MEMBER },
        membership_difference_requested: {
            template: "membership_difference_requested",
            registration: MEMBER,
            link: {
                url: "https://checkout.stripe.com/c/pay/cs_test_example",
                expiresAt: new Date(now.getTime() + 24 * 60 * 60_000).toISOString(),
                amount: toCents(15000),
                fullPrice: toCents(63500),
            },
        },
        membership_not_verified: {
            template: "membership_not_verified",
            registration: MEMBER,
            reason: "We couldn't find a current membership under this name or email.",
        },
        refund_processed: { template: "refund_processed", registration: { ...NON_MEMBER, refunded: toCents(123500) } },
        admin_new_registration_alert: { template: "admin_new_registration_alert", registration: MEMBER },
        payment_receipt: {
            template: "payment_receipt",
            registration: NON_MEMBER,
            receipt: {
                kind: "registration",
                number: receiptNumber(SAMPLE_PUBLIC_REF, "registration"),
                amount: toCents(123500),
                paidAt: PAID_AT,
                description: "GANZ Conference 2027 - Conference + two-day pre-conference workshop, Early Bird, non-member price",
                paymentReference: "pi_3QExample1234567",
            },
        },
    };
}

/** A receipt for a paid difference (P2-19b), shown on the preview page after the registration's own. */
export const DIFFERENCE_RECEIPT_PREVIEW: EmailContent & { template: "payment_receipt" } = {
    template: "payment_receipt",
    registration: MEMBER,
    receipt: {
        kind: "difference",
        number: receiptNumber(SAMPLE_PUBLIC_REF, "difference"),
        amount: toCents(15000),
        paidAt: PAID_AT,
        description: "Difference to the Early Bird non-member price: GANZ Conference 2027 - Three-day conference only",
        paymentReference: "pi_3QExample7654321",
    },
};

/** The templates in the order the preview page shows them: the attendee's journey, then GANZ's alert. */
export const EMAIL_PREVIEW_ORDER: readonly EmailTemplate[] = [
    "non_member_confirmation",
    "payment_receipt",
    "member_payment_received",
    "membership_approved",
    "membership_difference_requested",
    "membership_not_verified",
    "refund_processed",
    "admin_new_registration_alert",
];
