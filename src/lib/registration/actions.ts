"use server";

/**
 * Admin mutations for registration pricing, the places caps and the stop-sales switch.
 *
 * @remarks
 * Every export is a Server Action, which makes it a public POST endpoint: each one re-checks the
 * caller is an admin on the server, whatever the UI showed. The database checks again
 * (`save_ticket_pricing` raises `not_admin`), so neither check alone is load-bearing.
 */

import { revalidatePath } from "next/cache";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { handleError, type HandledError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import {
    CAPACITY_MAX,
    capacityFormSchema,
    pricingFormSchema,
    salesPausedFormSchema,
    type CapacityFormInput,
    type CapacitySetting,
    type PricingFormInput,
    type SalesPausedFormInput,
    type SaveCapacityResult,
    type SavePricingResult,
    type SaveSalesPausedResult,
} from "./pricingForm";

const failure = (message: string, hint: string | null): SavePricingResult => ({
    ok: false,
    error: { message, hint, code: null, codeMeaning: null },
});

const SIGNED_OUT = failure(
    "Your session has expired, so you're no longer signed in.",
    "Sign in again in a new tab at /login, then come back to this tab and click save - your changes are still here.",
);
const NO_PERMISSION = failure(
    "Your account doesn't have permission to change prices.",
    "Sign in with the admin account, then try again.",
);
const OUT_OF_DATE = failure(
    "The prices on this page are out of date.",
    "Refresh the page to load the current prices, then make your change again.",
);

/** Copy for the refusals `save_ticket_pricing` raises; anything else goes through {@link handleError}. */
function toSaveError(error: { code?: string; message: string }): SavePricingResult {
    switch (error.message) {
        case "not_admin":
            return NO_PERMISSION;
        case "invalid_prices":
        case "unknown_price":
            return OUT_OF_DATE;
        case "invalid_amount":
            return failure("Every price must be more than $0.", "Fix the price and save again.");
        default: {
            const handled: HandledError = handleError(error, "tickets:saveTicketPricing");
            return { ok: false, error: handled };
        }
    }
}

/**
 * Saves the Admin -> Tickets form: the 8 prices, the current tier and the Early Bird close date.
 *
 * @remarks
 * Only what changed is written, each change with an audit row (see `save_ticket_pricing`). The public
 * pages are revalidated with the same blanket `revalidatePath("/", "layout")` as the CMS.
 *
 * @returns The number of changes saved (0 when nothing differed), or a user-facing error.
 */
export async function saveTicketPricing(input: PricingFormInput): Promise<SavePricingResult> {
    const user = await getCurrentUser();
    if (!user) return SIGNED_OUT;
    if (!isAdminUser(user)) {
        console.warn(`[tickets:saveTicketPricing] rejected non-admin caller ${user.email}`);
        return NO_PERMISSION;
    }

    const parsed = pricingFormSchema.safeParse(input);
    if (!parsed.success) {
        return failure(parsed.error.issues[0]?.message ?? "Check the prices and try again.", "Fix the field and save again.");
    }

    const { prices, currentTier, earlyBirdClosesOn } = parsed.data;

    try {
        const supabase = await createClient();
        const { data, error } = await supabase.rpc("save_ticket_pricing", {
            p_price_ids: prices.map((price) => price.id),
            p_amounts_cents: prices.map((price) => price.amountCents),
            p_current_tier: currentTier,
            // Omitted means "no date" (the parameter defaults to null)
            ...(earlyBirdClosesOn && { p_early_bird_closes_on: earlyBirdClosesOn }),
        });
        if (error) return toSaveError(error);

        console.log(`[tickets] saveTicketPricing by ${user.email}: ${data} change(s)`);
        if (data > 0) revalidatePath("/", "layout");
        return { ok: true, changes: data };
    } catch (error) {
        return { ok: false, error: handleError(error, "tickets:saveTicketPricing") };
    }
}

const NO_CAPACITY_PERMISSION = failure(
    "Your account doesn't have permission to change the number of places.",
    "Sign in with the admin account, then try again.",
);

/** The RPC that saves each cap. */
const SAVE_CAPACITY_RPC = {
    conference: "save_conference_capacity",
    workshop: "save_workshop_capacity",
} as const satisfies Record<CapacitySetting, string>;

/** Copy for the refusals the `save_*_capacity` RPCs raise; anything else goes through {@link handleError}. */
function toCapacityError(error: { code?: string; message: string }, setting: CapacitySetting): SaveCapacityResult {
    switch (error.message) {
        case "not_admin":
            return NO_CAPACITY_PERMISSION;
        case "invalid_capacity":
            return failure(
                `The number of places must be a whole number from 0 to ${CAPACITY_MAX[setting]}.`,
                "Fix the number and save again.",
            );
        case "capacity_below_taken":
            return failure(
                "That's fewer places than people already hold.",
                "Someone may have just registered. Refresh the page to see how many places are taken, then choose a number at least that high.",
            );
        default:
            return { ok: false, error: handleError(error, "tickets:saveCapacity") };
    }
}

/**
 * Saves one of the caps in Admin -> Tickets: every conference ticket, or Conference + Workshop.
 *
 * @remarks
 * The `save_*_capacity` RPC does the real checks under a lock (admin, 0 to the max, not below the
 * places already taken) and writes the audit row. Raising a cap after a sell-out reopens sales
 * straight away: the ticket cards, the form and checkout all read the caps live.
 *
 * @returns The number of changes saved (0 when the cap was already that number), or a user-facing error.
 */
export async function saveCapacity(input: CapacityFormInput): Promise<SaveCapacityResult> {
    const user = await getCurrentUser();
    if (!user) return SIGNED_OUT;
    if (!isAdminUser(user)) {
        console.warn(`[tickets:saveCapacity] rejected non-admin caller ${user.email}`);
        return NO_CAPACITY_PERMISSION;
    }

    const parsed = capacityFormSchema.safeParse(input);
    if (!parsed.success) {
        return failure(parsed.error.issues[0]?.message ?? "Check the number of places.", "Fix the number and save again.");
    }
    const { setting, capacity } = parsed.data;

    try {
        const supabase = await createClient();
        const { data, error } = await supabase.rpc(SAVE_CAPACITY_RPC[setting], { p_capacity: capacity });
        if (error) return toCapacityError(error, setting);

        console.log(`[tickets] saveCapacity (${setting}) by ${user.email}: ${capacity} (${data} change(s))`);
        if (data > 0) revalidatePath("/", "layout");
        return { ok: true, changes: data };
    } catch (error) {
        return { ok: false, error: handleError(error, "tickets:saveCapacity") };
    }
}

const NO_SALES_PERMISSION = failure(
    "Your account doesn't have permission to pause or resume ticket sales.",
    "Sign in with the admin account, then try again.",
);

/**
 * Pauses or resumes every ticket sale (the stop-sales switch in Admin -> Tickets, P2-15c).
 *
 * @remarks
 * `save_sales_paused` checks the caller is an admin and writes the audit row. While paused,
 * `create_pending_registration` refuses every new registration (and won't hand back an open
 * Checkout Session either); anyone already on Stripe's page can still finish paying.
 *
 * @returns The number of changes saved (0 when it was already in that state), or a user-facing error.
 */
export async function setSalesPaused(input: SalesPausedFormInput): Promise<SaveSalesPausedResult> {
    const user = await getCurrentUser();
    if (!user) return SIGNED_OUT;
    if (!isAdminUser(user)) {
        console.warn(`[tickets:setSalesPaused] rejected non-admin caller ${user.email}`);
        return NO_SALES_PERMISSION;
    }

    const parsed = salesPausedFormSchema.safeParse(input);
    if (!parsed.success) return failure("Something went wrong with the switch.", "Refresh the page and try again.");
    const { paused } = parsed.data;

    try {
        const supabase = await createClient();
        const { data, error } = await supabase.rpc("save_sales_paused", { p_paused: paused });
        if (error) {
            if (error.message === "not_admin") return NO_SALES_PERMISSION;
            return { ok: false, error: handleError(error, "tickets:setSalesPaused") };
        }

        console.log(`[tickets] setSalesPaused by ${user.email}: ${paused} (${data} change(s))`);
        if (data > 0) revalidatePath("/", "layout");
        return { ok: true, changes: data };
    } catch (error) {
        return { ok: false, error: handleError(error, "tickets:setSalesPaused") };
    }
}