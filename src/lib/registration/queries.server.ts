import "server-only";

/**
 * Server-side reads for prices, settings and the pricing history.
 *
 * @remarks
 * Uses the cookie client, so RLS applies: prices, settings and the places-left count are public,
 * and the history is admin-only.
 *
 * @module
 */
import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import { describeError } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { buildPriceTable, placesLeft, type Pricing } from "./pricing";
import type { PricingAuditRow } from "./pricingHistory";

/**
 * Loads the settings, the 8 prices and the places taken, in parallel.
 *
 * @remarks
 * Never throws for its own failures: they're logged and reported as `isAvailable: false`. Next's
 * internal signals (e.g. "this page reads cookies, so it's dynamic" during the build) are rethrown
 * with `unstable_rethrow`, not swallowed. Cached per request, so the page and its components share
 * one load.
 */
export const getPricing = cache(async (): Promise<Pricing> => {
    try {
        const supabase = await createClient();
        const [settings, prices, taken] = await Promise.all([
            supabase
                .from("registration_settings")
                .select("current_tier, early_bird_closes_on, workshop_capacity, conference_capacity, sales_paused")
                .single(),
            supabase.from("ticket_prices").select("id, ticket_option, audience, tier, amount_cents, is_active"),
            supabase.rpc("places_taken").single(),
        ]);

        const error = settings.error ?? prices.error ?? taken.error;
        if (error || !settings.data || !prices.data || !taken.data) {
            console.error(`[getPricing] couldn't load pricing (${describeError(error)})`);
            return { isAvailable: false };
        }

        const built = buildPriceTable(prices.data);
        if (!built.ok) {
            console.error("[getPricing] duplicate price rows", built.duplicates);
            return { isAvailable: false };
        }

        return {
            isAvailable: true,
            settings: settings.data,
            table: built.table,
            placesTaken: taken.data,
            placesLeft: placesLeft(settings.data, taken.data),
        };
    } catch (error) {
        // let Next's own signals through (reading cookies while prerendering marks the page dynamic)
        unstable_rethrow(error);
        console.error(`[getPricing] couldn't load pricing (${describeError(error)})`);
        return { isAvailable: false };
    }
});

/**
 * The most recent price and tier changes, newest first. Admin-only (RLS returns nothing otherwise).
 *
 * @returns An empty list if the history can't be loaded; the editor still works without it.
 */
export async function getPricingHistory(limit = 10): Promise<PricingAuditRow[]> {
    const supabase = await createClient();
    const { data, error } = await supabase
        .from("pricing_audit_log")
        .select("id, before, after, changed_by, created_at, ticket_price:ticket_prices(ticket_option, audience, tier)")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);

    if (error) {
        console.error(`[getPricingHistory] ${describeError(error)}`);
        return [];
    }
    return data;
}