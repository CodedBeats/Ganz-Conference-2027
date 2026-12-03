// @vitest-environment node
/**
 * Rejecting a membership with a refund (P2-23a): the order of the steps, the refund's idempotency
 * key, what happens when Stripe refuses, and the "Refund processing" label.
 *
 * `reject_membership` itself is covered in `tests/db/reject-membership.db.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import Stripe from "stripe";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    rpc: vi.fn(),
    registrationRow: vi.fn(),
    revalidatePath: vi.fn(),
    getStripe: vi.fn(),
    createRefund: vi.fn(),
    closeOpenDifferenceLink: vi.fn(),
}));

vi.mock("server-only", () => ({}));
// Emails are sent after the response; here they're only checked as asked for (emailDelivery has its own tests)
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({
    createClient: async () => ({
        rpc: mocks.rpc,
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.registrationRow }) }) }),
    }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("@/lib/stripe/server", () => ({ getStripe: mocks.getStripe }));
vi.mock("@/lib/registration/difference.server", () => ({ closeOpenDifferenceLink: mocks.closeOpenDifferenceLink }));

import { rejectMembership } from "../src/lib/registration/adminActions";
import { adminStatusLabel, isRefundProcessing, REFUND_PROCESSING_LABEL } from "../src/lib/registration/attendees";
import { membershipRefundIdempotencyKey } from "../src/lib/registration/stripe";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";
const AWAITING = {
    data: { status: "awaiting_verification", stripe_payment_intent_id: "pi_test_1", amount_paid_cents: 63500, refunded_amount_cents: 0, livemode: false },
    error: null,
};

let log: MockInstance<typeof console.log>;
const emailLogs = () => log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("sending"));

beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", app_metadata: { role: "admin" } } satisfies Partial<User>);
    mocks.getStripe.mockReturnValue({ stripe: { refunds: { create: mocks.createRefund } }, mode: "test" });
    mocks.registrationRow.mockResolvedValue(AWAITING);
    mocks.closeOpenDifferenceLink.mockResolvedValue({ kind: "closed" });
    mocks.createRefund.mockResolvedValue({ id: "re_test_1" });
    mocks.rpc.mockResolvedValue({ data: [{ applied: true, status: "rejected" }], error: null });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const stripeError = (raw: { type: string; code?: string; message: string }) => Stripe.errors.StripeError.generate(raw as Parameters<typeof Stripe.errors.StripeError.generate>[0]);

describe("rejectMembership", () => {
    it("closes any open link, refunds in full with an idempotency key, then records the rejection", async () => {
        const result = await rejectMembership({ registrationId: ID, reason: "  Not found under either email  " });

        expect(result).toEqual({ ok: true, applied: true, status: "rejected" });
        expect(mocks.createRefund).toHaveBeenCalledWith(
            {
                payment_intent: "pi_test_1",
                amount: 63500,
                reason: "requested_by_customer",
                metadata: { source: "ganz-conference-2027", registration_id: ID },
            },
            { idempotencyKey: `membership-refund:${ID}` },
        );
        expect(mocks.rpc).toHaveBeenCalledWith("reject_membership", {
            p_registration_id: ID,
            p_reason: "Not found under either email",
            p_refund_id: "re_test_1",
        });
        const order = [mocks.closeOpenDifferenceLink, mocks.createRefund, mocks.rpc].map((mock) => mock.mock.invocationCallOrder[0]);
        expect(order).toEqual([...order].sort((a, b) => a - b));
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
        expect(emailLogs()).toEqual([expect.stringMatching(/now rejected; sending .*membership_not_verified/)]);
    });

    it("uses one refund key per registration, so a retry can't refund twice", () => {
        expect(membershipRefundIdempotencyKey(ID)).toBe(membershipRefundIdempotencyKey(ID));
    });

    it("leaves everything unchanged and sends no email when Stripe refuses the refund", async () => {
        mocks.createRefund.mockRejectedValue(stripeError({ type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds." }));

        const result = await rejectMembership({ registrationId: ID });

        expect(result).toMatchObject({
            ok: false,
            error: { message: expect.stringMatching(/nothing was changed and no email was sent/), code: "balance_insufficient", codeMeaning: "Insufficient funds." },
        });
        expect(mocks.rpc).not.toHaveBeenCalled();
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
        expect(emailLogs()).toEqual([]);
    });

    it("explains a key without refund permission", async () => {
        mocks.createRefund.mockRejectedValue(new Stripe.errors.StripePermissionError({ type: "invalid_request_error", message: "no permission" }));

        const result = await rejectMembership({ registrationId: ID });

        expect(result).toMatchObject({ ok: false, error: { hint: expect.stringMatching(/Refunds: Write/) } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("treats a charge Stripe says is already refunded as done", async () => {
        mocks.createRefund.mockRejectedValue(stripeError({ type: "invalid_request_error", code: "charge_already_refunded", message: "already refunded" }));

        expect(await rejectMembership({ registrationId: ID })).toMatchObject({ ok: true, applied: true });
        expect(mocks.rpc).toHaveBeenCalledWith("reject_membership", expect.objectContaining({ p_refund_id: undefined }));
    });

    it("refunds nothing for a registration that isn't awaiting the check", async () => {
        mocks.registrationRow.mockResolvedValue({ ...AWAITING, data: { ...AWAITING.data, status: "approved" } });

        expect(await rejectMembership({ registrationId: ID })).toEqual({ ok: true, applied: false, status: "approved" });
        expect(mocks.createRefund).not.toHaveBeenCalled();
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("refunds nothing when they've just paid the difference", async () => {
        mocks.closeOpenDifferenceLink.mockResolvedValue({ kind: "paid" });

        expect(await rejectMembership({ registrationId: ID })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/just paid the difference/) } });
        expect(mocks.createRefund).not.toHaveBeenCalled();
    });

    it("won't refund a test registration with a live key", async () => {
        mocks.getStripe.mockReturnValue({ stripe: { refunds: { create: mocks.createRefund } }, mode: "live" });
        expect(await rejectMembership({ registrationId: ID })).toMatchObject({ ok: false });
        expect(mocks.createRefund).not.toHaveBeenCalled();
    });

    it("says the refund went through when only saving the rejection failed", async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "08006", message: "connection failure" } });

        const result = await rejectMembership({ registrationId: ID });

        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/refund was sent to Stripe/), hint: expect.stringMatching(/Don't refund again/) } });
        expect(mocks.revalidatePath).toHaveBeenCalled();
        expect(emailLogs()).toEqual([]);
    });

    it("still asks for the 'not verified' email when the refund webhook got there first", async () => {
        mocks.rpc.mockResolvedValue({ data: [{ applied: true, status: "refunded" }], error: null });
        expect(await rejectMembership({ registrationId: ID })).toEqual({ ok: true, applied: true, status: "refunded" });
        expect(emailLogs()).toEqual([expect.stringMatching(/membership_not_verified/)]);
    });

    it("refuses a reason that's too long, and a non-admin, before touching Stripe", async () => {
        expect(await rejectMembership({ registrationId: ID, reason: "x".repeat(501) })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/500 characters/) } });

        mocks.getCurrentUser.mockResolvedValue({ id: "user-2", app_metadata: {} });
        expect(await rejectMembership({ registrationId: ID })).toMatchObject({ ok: false });
        expect(mocks.createRefund).not.toHaveBeenCalled();
    });
});

describe("the Refund processing label", () => {
    it("shows while a rejected registration's refund hasn't been confirmed", () => {
        const rejected = { status: "rejected" as const, amount_paid_cents: 63500, refunded_amount_cents: 0 };
        expect(isRefundProcessing(rejected)).toBe(true);
        expect(adminStatusLabel(rejected)).toBe(REFUND_PROCESSING_LABEL);

        // a partial refund made in the dashboard is still processing until it's all back
        expect(isRefundProcessing({ ...rejected, refunded_amount_cents: 1000 })).toBe(true);
        expect(adminStatusLabel({ status: "refunded", amount_paid_cents: 63500, refunded_amount_cents: 63500 })).toBe("Refunded");
        expect(adminStatusLabel({ status: "awaiting_verification", amount_paid_cents: 63500, refunded_amount_cents: 0 })).toBe("Awaiting membership check");
    });
});
