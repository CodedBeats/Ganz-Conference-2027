import { describe, expect, it } from "vitest";
import {
    ALL_PRICE_KEYS,
    availableOptions,
    buildPriceTable,
    earlyBirdClosesAt,
    getCurrentTier,
    getPrice,
    isPastEarlyBirdClose,
    placesLeft,
    priceKeyId,
    ticketAvailability,
    type PriceKey,
    type PriceTable,
    type TicketPriceRow,
} from "../src/lib/registration/pricing";
import { AUDIENCES, PRICE_TIERS } from "../src/lib/registration/options";

describe("placesLeft (182 conference places, 56 workshop)", () => {
    const caps = { conference_capacity: 182, workshop_capacity: 56 };

    it("gives the workshop its own places while the conference has more left", () => {
        expect(placesLeft(caps, { conference: 20, workshop: 6 })).toEqual({ conference_only: 162, conference_workshop: 50 });
    });

    // Michelle's example: 140 Conference only sold leaves 42 for the bundle
    it("shrinks the workshop places to what's left of the conference", () => {
        expect(placesLeft(caps, { conference: 140, workshop: 0 })).toEqual({ conference_only: 42, conference_workshop: 42 });
    });

    it("never goes below 0, even after a cap is lowered", () => {
        expect(placesLeft({ conference_capacity: 10, workshop_capacity: 2 }, { conference: 12, workshop: 3 })).toEqual({
            conference_only: 0,
            conference_workshop: 0,
        });
    });
});

describe("ticketAvailability", () => {
    const left = (conference: number, workshop: number) => ({ conference_only: conference, conference_workshop: workshop });

    it("is on sale with places left", () => {
        expect(ticketAvailability("conference_only", left(5, 5), false)).toBe("on_sale");
        expect(ticketAvailability("conference_workshop", left(5, 1), false)).toBe("on_sale");
    });

    it("sells out only the workshop when its own places are gone", () => {
        expect(ticketAvailability("conference_workshop", left(5, 0), false)).toBe("sold_out");
        expect(ticketAvailability("conference_only", left(5, 0), false)).toBe("on_sale");
    });

    it("sells out both options once the conference is full", () => {
        expect(ticketAvailability("conference_only", left(0, 0), false)).toBe("conference_sold_out");
        expect(ticketAvailability("conference_workshop", left(0, 0), false)).toBe("conference_sold_out");
    });

    it("puts a pause ahead of everything else", () => {
        expect(ticketAvailability("conference_only", left(5, 5), true)).toBe("paused");
        expect(ticketAvailability("conference_workshop", left(0, 0), true)).toBe("paused");
    });
});

/** The 8 final prices (Michelle, 23 Oct), in cents - the same values the migration seeds. */
const EXPECTED_CENTS: Record<string, number> = {
    "conference_only:member:early_bird": 48500,
    "conference_only:member:full": 58500,
    "conference_workshop:member:early_bird": 108500,
    "conference_workshop:member:full": 118500,
    "conference_only:non_member:early_bird": 63500,
    "conference_only:non_member:full": 73500,
    "conference_workshop:non_member:early_bird": 123500,
    "conference_workshop:non_member:full": 133500,
};

const row = (key: PriceKey, overrides: Partial<TicketPriceRow> = {}): TicketPriceRow => ({
    id: priceKeyId(key),
    ticket_option: key.option,
    audience: key.audience,
    tier: key.tier,
    amount_cents: EXPECTED_CENTS[priceKeyId(key)],
    is_active: true,
    ...overrides,
});

const tableFrom = (rows: TicketPriceRow[]): PriceTable => {
    const result = buildPriceTable(rows);
    if (!result.ok) throw new Error(`unexpected duplicates: ${result.duplicates.join(", ")}`);
    return result.table;
};

const fullTable = () => tableFrom(ALL_PRICE_KEYS.map((key) => row(key)));

describe("ALL_PRICE_KEYS", () => {
    it("has exactly the 8 option x audience x tier combinations, once each", () => {
        const ids = ALL_PRICE_KEYS.map(priceKeyId);
        expect(ids).toHaveLength(8);
        expect(new Set(ids).size).toBe(8);
        expect([...ids].sort()).toEqual(Object.keys(EXPECTED_CENTS).sort());
    });
});

describe("getPrice", () => {
    it.each(ALL_PRICE_KEYS.map((key) => [priceKeyId(key), key] as const))("returns the price for %s", (id, key) => {
        const result = getPrice(fullTable(), key);
        expect(result).toMatchObject({ ok: true, price: { ...key, amount: EXPECTED_CENTS[id] } });
    });

    it("reports a missing price row", () => {
        const [missing, ...rest] = ALL_PRICE_KEYS;
        const table = tableFrom(rest.map((key) => row(key)));
        expect(getPrice(table, missing)).toEqual({ ok: false, reason: "missing" });
    });

    it("treats an inactive price as unavailable", () => {
        const [inactive, ...rest] = ALL_PRICE_KEYS;
        const table = tableFrom([row(inactive, { is_active: false }), ...rest.map((key) => row(key))]);
        expect(getPrice(table, inactive)).toEqual({ ok: false, reason: "inactive" });
    });
});

describe("buildPriceTable", () => {
    it("reports duplicate rows instead of letting one overwrite the other", () => {
        const [first] = ALL_PRICE_KEYS;
        const result = buildPriceTable([row(first), row(first, { id: "other", amount_cents: 1 })]);
        expect(result).toEqual({ ok: false, duplicates: [priceKeyId(first)] });
    });

    it("rejects an amount that isn't whole cents", () => {
        const [first] = ALL_PRICE_KEYS;
        expect(() => buildPriceTable([row(first, { amount_cents: 485.5 })])).toThrow(RangeError);
    });
});

describe("availableOptions", () => {
    it.each(AUDIENCES.flatMap((audience) => PRICE_TIERS.map((tier) => [audience, tier] as const)))(
        "offers both ticket options for %s at %s",
        (audience, tier) => {
            expect(availableOptions(audience, tier)).toEqual([
                { option: "conference_only", audience, tier },
                { option: "conference_workshop", audience, tier },
            ]);
        },
    );
});

describe("getCurrentTier", () => {
    it("uses the manual setting, even after the close date", () => {
        expect(getCurrentTier({ current_tier: "early_bird" })).toBe("early_bird");
        expect(getCurrentTier({ current_tier: "full" })).toBe("full");
    });
});

describe("Early Bird close (Friday 5 March 2027, Brisbane)", () => {
    const settings = { early_bird_closes_on: "2027-03-05" };

    it("closes at the end of 5 March in Brisbane", () => {
        expect(earlyBirdClosesAt("2027-03-05").toISOString()).toBe("2027-03-05T14:00:00.000Z");
    });

    it("is still open in the last second of 5 March", () => {
        expect(isPastEarlyBirdClose(settings, new Date("2027-03-05T13:59:59.999Z"))).toBe(false);
        // 11:59:59pm on Friday in Brisbane
        expect(isPastEarlyBirdClose(settings, new Date("2027-03-05T23:59:59+10:00"))).toBe(false);
    });

    it("has passed from midnight on 6 March in Brisbane", () => {
        expect(isPastEarlyBirdClose(settings, new Date("2027-03-05T14:00:00.000Z"))).toBe(true);
        expect(isPastEarlyBirdClose(settings, new Date("2027-03-06T00:00:00+10:00"))).toBe(true);
    });

    it("never passes when no date is set", () => {
        expect(isPastEarlyBirdClose({ early_bird_closes_on: null }, new Date("2030-01-01"))).toBe(false);
    });

    it("rejects a malformed date", () => {
        expect(() => earlyBirdClosesAt("5 March 2027")).toThrow(RangeError);
    });
});