import { describe, expect, it } from "vitest";
import {
    receiptNumber,
    toDifferenceReceipt,
    toRegistrationReceipt,
    type ReceiptLinkRow,
    type ReceiptRegistrationRow,
} from "../src/lib/registration/receipt";

const REF = "3f9a0c1b7e2d4a6f8b1c3d5e7f9a0b2c";

const registration = (overrides: Partial<ReceiptRegistrationRow> = {}): ReceiptRegistrationRow => ({
    public_ref: REF,
    ticket_option: "conference_only",
    audience: "member",
    tier: "early_bird",
    amount_paid_cents: 48500,
    paid_at: "2027-01-12T03:30:00Z",
    stripe_payment_intent_id: "pi_original",
    converted_to_non_member_at: null,
    ...overrides,
});

const link = (overrides: Partial<ReceiptLinkRow> = {}): ReceiptLinkRow => ({
    id: "link-1",
    amount_cents: 15000,
    paid_at: "2027-01-14T01:00:00Z",
    payment_intent_id: "pi_difference",
    status: "paid",
    ...overrides,
});

describe("receiptNumber", () => {
    it("shortens the registration's reference, with -D for a difference", () => {
        expect(receiptNumber(REF, "registration")).toBe("GANZ27-3F9A0C1B");
        expect(receiptNumber(REF, "difference")).toBe("GANZ27-3F9A0C1B-D");
    });
});

describe("toRegistrationReceipt", () => {
    it("is for what was paid, at the price it was paid at", () => {
        expect(toRegistrationReceipt(registration(), [])).toEqual({
            kind: "registration",
            number: "GANZ27-3F9A0C1B",
            amount: 48500,
            paidAt: "2027-01-12T03:30:00Z",
            description: "GANZ Conference 2027 – Three-day conference only, Early Bird, GANZ member price",
            paymentReference: "pi_original",
        });
    });

    it("leaves a paid difference out, and keeps the member price, after a member converted", () => {
        const converted = registration({ audience: "non_member", amount_paid_cents: 63500, converted_to_non_member_at: "2027-01-14T01:00:00Z" });
        expect(toRegistrationReceipt(converted, [link(), link({ id: "link-0", status: "expired", paid_at: null, payment_intent_id: null })])).toMatchObject({
            amount: 48500,
            description: expect.stringContaining("GANZ member price"),
        });
    });

    it("has nothing to show before payment", () => {
        expect(toRegistrationReceipt(registration({ amount_paid_cents: null, paid_at: null }), [])).toBeNull();
    });
});

describe("toDifferenceReceipt", () => {
    it("is for the difference only", () => {
        expect(toDifferenceReceipt(registration(), link())).toEqual({
            kind: "difference",
            number: "GANZ27-3F9A0C1B-D",
            amount: 15000,
            paidAt: "2027-01-14T01:00:00Z",
            description: "Difference to the Early Bird non-member price: GANZ Conference 2027 – Three-day conference only",
            paymentReference: "pi_difference",
        });
    });

    it("has nothing to show for a link that wasn't paid", () => {
        expect(toDifferenceReceipt(registration(), link({ status: "open", paid_at: null, payment_intent_id: null }))).toBeNull();
    });
});
