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
import type { EmailContent, EmailRegistration } from "./templates";

const PAID_AT = "2027-01-12T03:30:00.000Z";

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
    };
}

/** The templates in the order the preview page shows them: the attendee's journey, then GANZ's alert. */
export const EMAIL_PREVIEW_ORDER: readonly EmailTemplate[] = [
    "non_member_confirmation",
    "member_payment_received",
    "membership_approved",
    "membership_difference_requested",
    "membership_not_verified",
    "refund_processed",
    "admin_new_registration_alert",
];
