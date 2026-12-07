import "server-only";

/**
 * The read for the admin Summary page (P2-24d).
 *
 * @remarks
 * Calls the `attendee_summary` SQL function with the caller's client: it checks `is_admin()` itself,
 * counts in the database (never by loading rows) and never reads the free-text answers.
 *
 * @module
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
import { toAttendeeSummary, type AttendeeSummary } from "./summary";

type Client = SupabaseClient<Database>;

export type AttendeeSummaryResult = { ok: true; summary: AttendeeSummary } | { ok: false };

/**
 * The grouped counts of the people who are coming.
 *
 * @remarks
 * Takes the client so the DB tests can run it as the admin and as other users. Never throws: a
 * failure (including a non-admin, whom the function refuses) is logged and reported as `ok: false`.
 *
 * @param includeTest - whether registrations made with a Stripe test card count.
 */
export async function selectAttendeeSummary(client: Client, includeTest: boolean): Promise<AttendeeSummaryResult> {
    try {
        const { data, error } = await client.rpc("attendee_summary", { p_include_test: includeTest });
        if (error) throw error;
        return { ok: true, summary: toAttendeeSummary(data) };
    } catch (error) {
        const detail = error instanceof Error ? error.message : JSON.stringify(error);
        console.error(`[summary] couldn't load the attendee summary (${detail})`);
        return { ok: false };
    }
}

/** {@link selectAttendeeSummary} as the signed-in user. */
export async function getAttendeeSummary(includeTest: boolean): Promise<AttendeeSummaryResult> {
    return selectAttendeeSummary(await createClient(), includeTest);
}
