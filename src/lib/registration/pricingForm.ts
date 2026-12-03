/**
 * The Admin -> Tickets form: what it submits, how it is validated, and what saving returns.
 *
 * @remarks
 * Shared by the editor (client, for inline errors) and `saveTicketPricing` (server, which re-checks
 * everything). Prices are typed in dollars and stored in cents.
 *
 * Client-safe.
 *
 * @module
 */
import { z } from "zod";
import type { HandledError } from "@/lib/errors";
import { CONFERENCE_CAPACITY_MAX, WORKSHOP_CAPACITY_MAX } from "./config";
import { parseDollarsToCents, type Cents } from "./money";
import { PRICE_TIERS } from "./options";

export type DollarsCheck = { ok: true; cents: Cents } | { ok: false; message: string };

/**
 * Checks one typed price.
 *
 * @remarks
 * Zero is refused as well as blanks and negatives: a free ticket isn't something the dashboard
 * should be able to create by accident (the DB checks `amount_cents > 0` too).
 */
export function checkDollars(text: string): DollarsCheck {
    if (text.trim() === "") return { ok: false, message: "Enter a price." };

    const cents = parseDollarsToCents(text);
    if (cents === null) return { ok: false, message: "Enter a price in dollars, e.g. 1085 or 1,085.50." };
    if (cents === 0) return { ok: false, message: "A price must be more than $0." };
    return { ok: true, cents };
}

const dollarsSchema = z.string().transform((text, context) => {
    const check = checkDollars(text);
    if (check.ok) return check.cents;
    context.addIssue({ code: "custom", message: check.message });
    return z.NEVER;
});

/** What the editor submits. `earlyBirdClosesOn` is `""` when the date input is cleared. */
export const pricingFormSchema = z.strictObject({
    prices: z
        .array(
            z
                .strictObject({ id: z.uuid(), dollars: dollarsSchema })
                .transform(({ id, dollars }) => ({ id, amountCents: dollars })),
        )
        .min(1),
    currentTier: z.enum(PRICE_TIERS),
    earlyBirdClosesOn: z.preprocess((value) => (value === "" ? null : value), z.iso.date().nullable()),
});

export type PricingFormInput = z.input<typeof pricingFormSchema>;
export type PricingFormValues = z.output<typeof pricingFormSchema>;

/** The result of saving the Tickets form. `changes` is 0 when nothing differed from what was saved. */
export type SavePricingResult = { ok: true; changes: number } | { ok: false; error: HandledError };

// Places ------------------------------------------------------------------------------------------

/**
 * The two caps in Admin -> Tickets: every conference ticket (P2-15c), and Conference + Workshop
 * (P2-15b), each saved by its own `save_*_capacity` RPC.
 */
export const CAPACITY_SETTINGS = ["conference", "workshop"] as const;
export type CapacitySetting = (typeof CAPACITY_SETTINGS)[number];

/** The most each cap accepts, mirrored by the limit in its `save_*_capacity` RPC. */
export const CAPACITY_MAX = {
    conference: CONFERENCE_CAPACITY_MAX,
    workshop: WORKSHOP_CAPACITY_MAX,
} as const satisfies Record<CapacitySetting, number>;

export type CapacityCheck = { ok: true; capacity: number } | { ok: false; message: string };

const WHOLE_NUMBER = /^\d+$/;

/**
 * Checks a typed cap.
 *
 * @remarks
 * The floor and the max are checked again by the `save_*_capacity` RPC, which also counts the places
 * taken itself, so a stale `placesTaken` here can only make the inline message out of date.
 *
 * @param placesTaken - Places currently held (paid, or in an open checkout). Omit on the server,
 *   where the database does that check.
 * @param max - The cap's {@link CAPACITY_MAX}.
 */
export function checkCapacity(text: string, placesTaken = 0, max: number = WORKSHOP_CAPACITY_MAX): CapacityCheck {
    const trimmed = text.trim();
    if (trimmed === "") return { ok: false, message: "Enter the number of places." };
    if (!WHOLE_NUMBER.test(trimmed)) return { ok: false, message: "Enter a whole number, e.g. 56." };

    const capacity = Number(trimmed);
    if (capacity > max) {
        return { ok: false, message: `The most this can be set to is ${max}.` };
    }
    if (capacity < placesTaken) {
        return {
            ok: false,
            message: `${placesTaken} ${placesTaken === 1 ? "place is" : "places are"} already taken, so it can't go below ${placesTaken}.`,
        };
    }
    return { ok: true, capacity };
}

/** What a places control submits: which cap, and the typed number. */
export const capacityFormSchema = z
    .strictObject({ setting: z.enum(CAPACITY_SETTINGS), capacity: z.string() })
    .transform(({ setting, capacity: text }, context) => {
        const check = checkCapacity(text, 0, CAPACITY_MAX[setting]);
        if (check.ok) return { setting, capacity: check.capacity };
        context.addIssue({ code: "custom", message: check.message, path: ["capacity"] });
        return z.NEVER;
    });

export type CapacityFormInput = z.input<typeof capacityFormSchema>;

/** The result of saving a cap. `changes` is 0 when it was already that number. */
export type SaveCapacityResult = SavePricingResult;

/** What the stop-sales switch submits. */
export const salesPausedFormSchema = z.strictObject({ paused: z.boolean() });

export type SalesPausedFormInput = z.input<typeof salesPausedFormSchema>;

/** The result of pausing or resuming sales. `changes` is 0 when it was already in that state. */
export type SaveSalesPausedResult = SavePricingResult;