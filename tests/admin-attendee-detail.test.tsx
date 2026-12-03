import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ retryRegistrationEmail: vi.fn() }));
// The Emails section's Retry button calls this server action
vi.mock("@/lib/registration/adminActions", () => ({ retryRegistrationEmail: mocks.retryRegistrationEmail }));

import {
    attendeeHref,
    isRegistrationId,
    stripePaymentUrl,
    toAttendeeDetail,
    toEmailHistoryEntry,
    toReviewFlag,
    toTimelineEntry,
    type AttendeeDetailRow,
    type AuditEntryRow,
    type EmailLogRow,
    type PrivateDetailRow,
} from "../src/lib/registration/attendeeDetail";
import { AttendeeDetailView } from "../src/components/admin/attendee-detail/AttendeeDetailView";
import { REDACTED } from "../src/lib/registration/audit";

const ID = "6f1c2b9e-1d2a-4c3b-9a8e-0b1c2d3e4f50";

const row = (overrides: Partial<AttendeeDetailRow> = {}): AttendeeDetailRow => ({
    id: ID,
    public_ref: "a".repeat(32),
    status: "awaiting_verification",
    membership_choice: "current_member",
    ticket_option: "conference_workshop",
    tier: "early_bird",
    price_cents: 108500,
    full_name: "Sam Example",
    pronouns: "they/them",
    email: "sam@example.com",
    phone: null,
    connection_to_gestalt: "gestalt_practitioner",
    heard_about: null,
    membership_name: "Samantha Example",
    membership_email: "sam@work.example.com",
    policy_version: "v1",
    policy_accepted_at: "2026-12-01T04:00:00Z",
    stripe_payment_intent_id: "pi_123",
    amount_paid_cents: 108500,
    paid_at: "2026-12-01T04:05:00Z",
    refunded_amount_cents: 0,
    refunded_at: null,
    membership_decided_at: null,
    cancelled_at: null,
    converted_to_non_member_at: null,
    created_at: "2026-12-01T04:00:00Z",
    livemode: true,
    ...overrides,
});

const privateRow: PrivateDetailRow = {
    dietary: ["vegan", "gluten_free"],
    dietary_details: "No nuts please",
    access_requirements: "Step-free access",
};

const audit = (overrides: Partial<AuditEntryRow>): AuditEntryRow => ({
    id: 1,
    actor: "system",
    action: "registration_created",
    from_status: null,
    to_status: "pending_payment",
    before: {},
    after: {},
    reason: null,
    created_at: "2026-12-01T04:00:00Z",
    ...overrides,
});

describe("attendee detail helpers", () => {
    it("links to the detail page and only accepts uuids as ids", () => {
        expect(attendeeHref(ID)).toBe(`/admin/attendees/${ID}`);
        expect(isRegistrationId(ID)).toBe(true);
        expect(isRegistrationId("not-a-uuid")).toBe(false);
        expect(isRegistrationId(`${ID}x`)).toBe(false);
    });

    it("links test payments to Stripe's test dashboard", () => {
        expect(stripePaymentUrl("pi_123", true)).toBe("https://dashboard.stripe.com/payments/pi_123");
        expect(stripePaymentUrl("pi_123", false)).toBe("https://dashboard.stripe.com/test/payments/pi_123");
    });

    it("lays out the membership check and points out differences", () => {
        const detail = toAttendeeDetail(row(), privateRow);
        expect(detail.membershipCheck).toMatchObject({
            choice: "current_member",
            membershipName: "Samantha Example",
            membershipEmail: "sam@work.example.com",
            isNameDifferent: true,
            isEmailDifferent: true,
        });

        const same = toAttendeeDetail(row({ membership_name: "  sam   EXAMPLE ", membership_email: "sam@example.com" }), privateRow);
        expect(same.membershipCheck).toMatchObject({ isNameDifferent: false, isEmailDifferent: false });
    });

    it("has no membership check for non-members", () => {
        const detail = toAttendeeDetail(
            row({ membership_choice: "non_member", membership_name: null, membership_email: null, status: "confirmed" }),
            privateRow,
        );
        expect(detail.membershipCheck).toBeNull();
    });

    it("summarises payment, refunds and the private answers", () => {
        const detail = toAttendeeDetail(row({ refunded_amount_cents: 20000, refunded_at: "2026-12-02T00:00:00Z", livemode: false }), privateRow);
        expect(detail.isTest).toBe(true);
        expect(detail.payment).toMatchObject({
            priceText: "$1,085",
            amountPaidText: "$1,085",
            refundedText: "$200",
            paymentIntentId: "pi_123",
            stripeUrl: "https://dashboard.stripe.com/test/payments/pi_123",
        });
        expect(detail.privateAnswers?.dietary).toEqual(["Vegan", "Gluten-free"]);

        const unpaid = toAttendeeDetail(
            row({ status: "pending_payment", stripe_payment_intent_id: null, amount_paid_cents: null, paid_at: null }),
            null,
        );
        expect(unpaid.payment).toMatchObject({ amountPaidText: "Not paid", stripeUrl: null, paidAt: null });
        expect(unpaid.privateAnswers).toBeNull();
    });

    it("shows the numbers on GANZ's receipts: none before payment, one more after a paid difference", () => {
        expect(toAttendeeDetail(row(), null).payment.receiptNumbers).toEqual(["GANZ27-AAAAAAAA"]);
        expect(toAttendeeDetail(row({ amount_paid_cents: null, paid_at: null }), null).payment.receiptNumbers).toEqual([]);
        const converted = row({
            membership_choice: "non_member",
            converted_to_non_member_at: "2026-12-02T00:00:00Z",
        });
        expect(toAttendeeDetail(converted, null).payment.receiptNumbers).toEqual(["GANZ27-AAAAAAAA", "GANZ27-AAAAAAAA-D"]);
    });
});

describe("toTimelineEntry", () => {
    it("shows the status change separately from the other changes", () => {
        const entry = toTimelineEntry(
            audit({
                actor: "stripe_webhook",
                action: "payment_received",
                from_status: "pending_payment",
                to_status: "awaiting_verification",
                before: { status: "pending_payment" },
                after: { status: "awaiting_verification" },
            }),
        );
        expect(entry.title).toBe("Payment received");
        expect(entry.actorLabel).toBe("Stripe");
        expect(entry.statusChange).toEqual({ from: "Awaiting payment", to: "Awaiting membership check" });
        expect(entry.changes).toEqual([]);
    });

    it("formats the creation snapshot with labels", () => {
        const entry = toTimelineEntry(audit({ after: { ticket_option: "conference_only", tier: "full", price_cents: 63500 } }));
        expect(entry.statusChange).toEqual({ from: null, to: "Awaiting payment" });
        expect(entry.changes.map(({ label, before, after }) => ({ label, before, after }))).toEqual([
            { label: "Ticket", before: null, after: "Conference only" },
            { label: "Tier", before: null, after: "Full Registration" },
            { label: "Price", before: null, after: "$635" },
        ]);
    });

    it("never shows a redacted value, and keeps the admin's reason", () => {
        const entry = toTimelineEntry(
            audit({
                actor: "admin",
                action: "attendee_details_corrected",
                from_status: "confirmed",
                to_status: "confirmed",
                before: { email: "old@example.com", dietary: REDACTED },
                after: { email: "new@example.com", dietary: REDACTED },
                reason: "Typo in email",
            }),
        );
        expect(entry.statusChange).toBeNull();
        expect(entry.reason).toBe("Typo in email");
        expect(entry.changes).toContainEqual(
            expect.objectContaining({ label: "Email", before: "old@example.com", after: "new@example.com", isRedacted: false }),
        );
        expect(entry.changes).toContainEqual(expect.objectContaining({ field: "dietary", isRedacted: true }));
    });
});

describe("toReviewFlag", () => {
    it("explains known reasons and falls back for unknown ones", () => {
        const known = toReviewFlag({ id: "evt_1", type: "charge.refunded", detail: "partial_refund", stripe_created_at: "2026-12-01T00:00:00Z" });
        expect(known.message).toMatch(/Part of the payment was refunded/);
        const unknown = toReviewFlag({ id: "evt_2", type: "x", detail: "something_new", stripe_created_at: "2026-12-01T00:00:00Z" });
        expect(unknown.message).toBe("Stripe reported something that needs checking.");
    });
});

const emailRow = (overrides: Partial<EmailLogRow> = {}): EmailLogRow => ({
    id: "4d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a",
    template: "member_payment_received",
    trigger: "automatic",
    to_address: "sam@example.com",
    status: "sent",
    attempts: 1,
    last_error: null,
    sent_at: "2026-12-01T00:00:30Z",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:30Z",
    ...overrides,
});

describe("toEmailHistoryEntry", () => {
    const NOW = new Date("2026-12-01T01:00:00Z");

    it("labels a sent email and hides any old error", () => {
        const entry = toEmailHistoryEntry(emailRow({ last_error: "HTTP 500" }), NOW);
        expect(entry).toMatchObject({ label: "Payment received, membership being checked", statusLabel: "Sent", lastError: null, canRetry: false });
        expect(entry.atIso).toBe("2026-12-01T00:00:30Z");
    });

    it("offers a retry for a failed email, or one stuck sending", () => {
        expect(toEmailHistoryEntry(emailRow({ status: "failed", sent_at: null, last_error: "HTTP 500" }), NOW)).toMatchObject({
            canRetry: true,
            lastError: "HTTP 500",
        });
        const stuck = emailRow({ status: "queued", sent_at: null, updated_at: "2026-12-01T00:30:00Z" });
        expect(toEmailHistoryEntry(stuck, NOW).canRetry).toBe(true);
        const sending = emailRow({ status: "queued", sent_at: null, updated_at: "2026-12-01T00:59:00Z" });
        expect(toEmailHistoryEntry(sending, NOW).canRetry).toBe(false);
    });

    it("marks an admin's resend", () => {
        expect(toEmailHistoryEntry(emailRow({ trigger: "manual" }), NOW).isManual).toBe(true);
    });
});

describe("AttendeeDetailView", () => {
    afterEach(cleanup);

    it("lists the emails, with a Retry button only on a failed one", () => {
        const now = new Date("2026-12-01T01:00:00Z");
        render(
            <AttendeeDetailView
                detail={toAttendeeDetail(row(), privateRow)}
                timeline={[]}
                reviewFlags={[]}
                emails={[
                    toEmailHistoryEntry(emailRow({ id: "1d3c2b1a-0f9e-4d8c-8b7a-6f5e4d3c2b1a", template: "membership_approved", status: "failed", sent_at: null, last_error: "HTTP 500", attempts: 3 }), now),
                    toEmailHistoryEntry(emailRow(), now),
                ]}
            />,
        );
        const emails = screen.getByRole("region", { name: "Emails" });
        expect(within(emails).getByText("Membership approved")).toBeTruthy();
        expect(within(emails).getByText(/3 tries so far · last error: HTTP 500/)).toBeTruthy();
        expect(within(emails).getAllByRole("button", { name: "Retry now" })).toHaveLength(1);
    });

    it("says when no emails have been sent", () => {
        render(<AttendeeDetailView detail={toAttendeeDetail(row(), privateRow)} timeline={[]} reviewFlags={[]} />);
        expect(screen.getByRole("region", { name: "Emails" }).textContent).toContain("No emails have been sent");
    });

    const renderView = (detailRow = row(), privateDetails: PrivateDetailRow | null = privateRow, actions?: React.ReactNode) =>
        render(
            <AttendeeDetailView
                detail={toAttendeeDetail(detailRow, privateDetails)}
                timeline={[toTimelineEntry(audit({}))]}
                reviewFlags={[]}
                actions={actions}
            />,
        );

    it("shows a member's membership check, payment link and private answers", () => {
        renderView();
        const check = screen.getByRole("region", { name: "Membership check" });
        expect(within(check).getByText("Samantha Example")).toBeTruthy();
        expect(within(check).getByText("sam@work.example.com")).toBeTruthy();

        const stripeLink = screen.getByRole("link", { name: /pi_123/ });
        expect(stripeLink.getAttribute("href")).toBe("https://dashboard.stripe.com/payments/pi_123");
        expect(stripeLink.getAttribute("target")).toBe("_blank");

        expect(screen.getByText("Vegan, Gluten-free")).toBeTruthy();
        expect(screen.getByText("Step-free access")).toBeTruthy();
        expect(screen.getByRole("region", { name: "History" }).textContent).toContain("Registration started");
    });

    it("has no membership check for a non-member, and says when there's nothing to do", () => {
        renderView(row({ membership_choice: "non_member", membership_name: null, membership_email: null, status: "confirmed" }));
        expect(screen.queryByRole("region", { name: "Membership check" })).toBeNull();
        expect(within(screen.getByRole("region", { name: "Actions" })).getByText(/nothing to do/)).toBeTruthy();
    });

    it("renders the actions it's given", () => {
        renderView(row(), privateRow, <button type="button">Approve</button>);
        expect(within(screen.getByRole("region", { name: "Actions" })).getByRole("button", { name: "Approve" })).toBeTruthy();
    });

    it("says when the private answers have been deleted", () => {
        renderView(row(), null);
        expect(screen.getByText("These answers have been deleted.")).toBeTruthy();
    });
});
