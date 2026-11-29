import "server-only";

/**
 * Reads for the admin attendee list (P2-20).
 *
 * @remarks
 * Uses the cookie client, so the "Admins can read registrations" RLS policy decides what comes
 * back: the admin sees every registration, anyone else sees none. Never the secret key, and never
 * `registration_private_details`.
 *
 * @module
 */
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
import {
    ATTENDEE_COLUMNS,
    pageRange,
    statusesForFilter,
    toAttendeeListItem,
    toSearchOrFilter,
    type AttendeeListItem,
    type AttendeeQuery,
} from "./attendees";

type Client = SupabaseClient<Database>;

export type AttendeeListResult = { ok: true; attendees: AttendeeListItem[]; total: number } | { ok: false };

/** PostgREST's answer to a range past the last row (e.g. `?page=99`). */
const RANGE_NOT_SATISFIABLE = "PGRST103";

/** Applies the list's filters (not its sorting or paging) to a `registrations` query. */
function applyFilters(client: Client, query: AttendeeQuery, options: { head: boolean }) {
    let builder = client.from("registrations").select(ATTENDEE_COLUMNS, { count: "exact", head: options.head });

    const statuses = statusesForFilter(query.status);
    if (statuses) builder = builder.in("status", [...statuses]);
    if (query.ticketOption) builder = builder.eq("ticket_option", query.ticketOption);
    if (query.audience) builder = builder.eq("audience", query.audience);

    const search = toSearchOrFilter(query.search);
    if (search) builder = builder.or(search);

    return builder;
}

/**
 * One page of the attendee list, and how many rows match in total.
 *
 * @remarks
 * Takes the client so the DB tests can run it as the admin and as other users. A page past the
 * end comes back empty with the real total, so the page can offer a link back.
 *
 * Never throws: a failure is logged (without the search text) and reported as `ok: false`.
 */
export async function selectAttendees(client: Client, query: AttendeeQuery): Promise<AttendeeListResult> {
    try {
        const { from, to } = pageRange(query.page);
        const { data, count, error } = await applyFilters(client, query, {
            head: false,
        })
            .order(query.sort, {
                ascending: query.direction === "asc",
                nullsFirst: false,
            })
            .order("id")
            .range(from, to);

        if (error?.code === RANGE_NOT_SATISFIABLE) {
            const counted = await applyFilters(client, query, { head: true });
            if (counted.error || counted.count === null) throw counted.error ?? new Error("no count");
            return { ok: true, attendees: [], total: counted.count };
        }
        if (error || count === null) throw error ?? new Error("no count");

        return { ok: true, attendees: data.map(toAttendeeListItem), total: count };
    } catch (error) {
        const detail = error instanceof Error ? error.message : JSON.stringify(error);
        console.error(`[attendees] couldn't load the list (${detail})`);
        return { ok: false };
    }
}

/** {@link selectAttendees} as the signed-in user. */
export async function getAttendees(query: AttendeeQuery): Promise<AttendeeListResult> {
    return selectAttendees(await createClient(), query);
}

/**
 * How many members are waiting for GANZ to check their membership.
 *
 * @remarks
 * Shown in the admin navigation and on the attendees page. Cached per request, so the layout and
 * the page share one count. Includes test registrations, which GANZ check like any other.
 *
 * @returns `null` when it can't be loaded (the navigation then shows no badge).
 */
export const getAwaitingVerificationCount = cache(async (): Promise<number | null> => {
    try {
        const supabase = await createClient();
        const { count, error } = await supabase
            .from("registrations")
            .select("id", { count: "exact", head: true })
            .eq("status", "awaiting_verification");

        if (error) {
            console.error(`[attendees] couldn't count awaiting verification (${error.code}: ${error.message})`);
            return null;
        }
        return count;
    } catch (error) {
        console.error("[attendees] couldn't count awaiting verification", error);
        return null;
    }
});
