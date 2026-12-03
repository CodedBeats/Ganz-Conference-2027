import { describe, expect, it } from "vitest";
import { CONFERENCE_CAPACITY_MAX, WORKSHOP_CAPACITY_MAX } from "../src/lib/registration/config";
import {
    capacityFormSchema,
    checkCapacity,
    checkDollars,
    pricingFormSchema,
    salesPausedFormSchema,
} from "../src/lib/registration/pricingForm";

const PRICE_ID = "4f1c2f6e-6b39-4b8a-9d55-1b9c0a8c2e11";

const form = (overrides: Record<string, unknown> = {}) => ({
    prices: [{ id: PRICE_ID, dollars: "1,085" }],
    currentTier: "early_bird",
    earlyBirdClosesOn: "2027-03-05",
    ...overrides,
});

describe("checkDollars", () => {
    it("accepts a price", () => {
        expect(checkDollars("1,085.50")).toEqual({ ok: true, cents: 108550 });
    });

    it.each([
        ["", "Enter a price."],
        ["   ", "Enter a price."],
        ["-485", "Enter a price in dollars, e.g. 1085 or 1,085.50."],
        ["abc", "Enter a price in dollars, e.g. 1085 or 1,085.50."],
        ["0", "A price must be more than $0."],
        ["0.00", "A price must be more than $0."],
    ])("refuses %j", (text, message) => {
        expect(checkDollars(text)).toEqual({ ok: false, message });
    });
});

describe("pricingFormSchema", () => {
    it("converts dollars to cents", () => {
        expect(pricingFormSchema.parse(form())).toEqual({
            prices: [{ id: PRICE_ID, amountCents: 108500 }],
            currentTier: "early_bird",
            earlyBirdClosesOn: "2027-03-05",
        });
    });

    it("treats a cleared date as no date", () => {
        expect(pricingFormSchema.parse(form({ earlyBirdClosesOn: "" })).earlyBirdClosesOn).toBeNull();
    });

    it.each([
        ["a blank price", { prices: [{ id: PRICE_ID, dollars: "" }] }],
        ["a negative price", { prices: [{ id: PRICE_ID, dollars: "-5" }] }],
        ["a price id that isn't a UUID", { prices: [{ id: "1", dollars: "485" }] }],
        ["no prices", { prices: [] }],
        ["an unknown tier", { currentTier: "super_early" }],
        ["a malformed date", { earlyBirdClosesOn: "5 March 2027" }],
        ["an extra field (e.g. capacity)", { workshopCapacity: 30 }],
        ["an amount sent directly in cents", { prices: [{ id: PRICE_ID, dollars: "485", amountCents: 1 }] }],
    ])("rejects %s", (_label, overrides) => {
        expect(pricingFormSchema.safeParse(form(overrides)).success).toBe(false);
    });
});
describe("checkCapacity", () => {
    it("accepts a whole number, with spaces around it", () => {
        expect(checkCapacity(" 56 ")).toEqual({ ok: true, capacity: 56 });
    });

    it("accepts exactly the places taken, and the max", () => {
        expect(checkCapacity("12", 12)).toEqual({ ok: true, capacity: 12 });
        expect(checkCapacity(String(WORKSHOP_CAPACITY_MAX))).toEqual({ ok: true, capacity: WORKSHOP_CAPACITY_MAX });
    });

    it.each([
        ["", "Enter the number of places."],
        ["-1", "Enter a whole number, e.g. 56."],
        ["56.5", "Enter a whole number, e.g. 56."],
        ["fifty", "Enter a whole number, e.g. 56."],
        [String(WORKSHOP_CAPACITY_MAX + 1), `The most this can be set to is ${WORKSHOP_CAPACITY_MAX}.`],
    ])("refuses %j", (text, message) => {
        expect(checkCapacity(text)).toEqual({ ok: false, message });
    });

    it("refuses fewer places than are taken", () => {
        expect(checkCapacity("11", 12)).toEqual({ ok: false, message: "12 places are already taken, so it can't go below 12." });
        expect(checkCapacity("0", 1)).toEqual({ ok: false, message: "1 place is already taken, so it can't go below 1." });
    });
});

describe("capacityFormSchema", () => {
    it("parses the typed number for either cap", () => {
        expect(capacityFormSchema.parse({ setting: "workshop", capacity: "60" })).toEqual({ setting: "workshop", capacity: 60 });
        expect(capacityFormSchema.parse({ setting: "conference", capacity: "182" })).toEqual({ setting: "conference", capacity: 182 });
    });

    it("checks each cap against its own maximum", () => {
        expect(capacityFormSchema.safeParse({ setting: "workshop", capacity: String(WORKSHOP_CAPACITY_MAX + 1) }).success).toBe(false);
        expect(capacityFormSchema.safeParse({ setting: "conference", capacity: String(WORKSHOP_CAPACITY_MAX + 1) }).success).toBe(true);
        expect(capacityFormSchema.safeParse({ setting: "conference", capacity: String(CONFERENCE_CAPACITY_MAX + 1) }).success).toBe(false);
    });

    it.each([
        ["a non-number", { setting: "workshop", capacity: "lots" }],
        ["a number sent as a number", { setting: "workshop", capacity: 60 }],
        ["no setting", { capacity: "60" }],
        ["an unknown setting", { setting: "venue", capacity: "60" }],
        ["an extra field", { setting: "workshop", capacity: "60", currentTier: "full" }],
    ])("rejects %s", (_label, input) => {
        expect(capacityFormSchema.safeParse(input).success).toBe(false);
    });
});

describe("salesPausedFormSchema", () => {
    it("takes a boolean only", () => {
        expect(salesPausedFormSchema.parse({ paused: true })).toEqual({ paused: true });
        expect(salesPausedFormSchema.safeParse({ paused: "true" }).success).toBe(false);
        expect(salesPausedFormSchema.safeParse({}).success).toBe(false);
    });
});
