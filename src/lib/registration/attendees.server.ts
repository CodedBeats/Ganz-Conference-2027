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
import { unstable_rethrow } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { describeError } from "@/lib/errors";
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
import { ATTENDEE_EXPORT_COLUMNS, type AttendeeExportRow } from "./attendeeExport";
import type { RegistrationStatus } from "./status";

type Client = SupabaseClient<Database>;

export type AttendeeListResult = { ok: true; attendees: AttendeeListItem[]; total: number } | { ok: false };

/** PostgREST's answer to a range past the last row (e.g. `?page=99`). */
const RANGE_NOT_SATISFIABLE = "PGRST103";

/** Applies the list's filters (not its sorting or paging) to a `registrations` query. */
function applyFilters(client: Client, query: AttendeeQuery, options: { head: boolean }) {
    return withFilters(client.from("registrations").select(ATTENDEE_COLUMNS, { count: "exact", head: options.head }), query);
}

/** The list's filters (status, ticket, audience, test, search) on any `registrations` select. */
function withFilters<Builder extends FilterableBuilder<Builder>>(start: Builder, query: AttendeeQuery): Builder {
    let builder = start;
    const statuses = statusesForFilter(query.status);
    if (statuses) builder = builder.in("status", [...statuses]);
    if (query.ticketOption) builder = builder.eq("ticket_option", query.ticketOption);
    if (query.audience) builder = builder.eq("audience", query.audience);
    if (!query.includeTest) builder = builder.eq("livemode", true);

    const search = toSearchOrFilter(query.search);
    if (search) builder = builder.or(search);

    return builder;
}

/** The query-builder methods {@link withFilters} uses, so it works with any column list. */
interface FilterableBuilder<Self> {
    in(column: "status", values: RegistrationStatus[]): Self;
    eq(column: "ticket_option" | "audience", value: string): Self;
    eq(column: "livemode", value: boolean): Self;
    or(filters: string): Self;
}

/** PostgREST returns at most this many rows per request (Supabase's default `max_rows`). */
const EXPORT_PAGE_SIZE = 1000;

export type AttendeeExportResult = { ok: true; rows: AttendeeExportRow[] } | { ok: false };

/**
 * Every attendee the list's filters match, in the list's order, for the CSV and "Copy emails"
 * (P2-24b).
 *
 * @remarks
 * Reads in pages of {@link EXPORT_PAGE_SIZE}, so it never stops at PostgREST's row limit. Uses the
 * caller's client, so the admin RLS policy still decides what comes back. Never throws.
 */
export async function selectAttendeesForExport(client: Client, query: AttendeeQuery): Promise<AttendeeExportResult> {
    try {
        const rows: AttendeeExportRow[] = [];
        for (let from = 0; ; from += EXPORT_PAGE_SIZE) {
            const { data, error } = await withFilters(client.from("registrations").select(ATTENDEE_EXPORT_COLUMNS), query)
                .order(query.sort, { ascending: query.direction === "asc", nullsFirst: false })
                .order("id")
                .range(from, from + EXPORT_PAGE_SIZE - 1);
            if (error) throw error;
            rows.push(...data);
            if (data.length < EXPORT_PAGE_SIZE) return { ok: true, rows };
        }
    } catch (error) {
        // code only: a parse error's message could repeat the search text
        console.error(`[attendees] couldn't load the export (${describeError(error, { withMessage: false })})`);
        return { ok: false };
    }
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
        // code only: a parse error's message could repeat the search text
        console.error(`[attendees] couldn't load the list (${describeError(error, { withMessage: false })})`);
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
 * the page share one count. Real registrations only, like the list's default view it links to: test
 * ones only come from staging since go-live.
 *
 * @returns `null` when it can't be loaded (the navigation then shows no badge).
 */
export const getAwaitingVerificationCount = cache(async (): Promise<number | null> => {
    try {
        const supabase = await createClient();
        const { count, error } = await supabase
            .from("registrations")
            .select("id", { count: "exact", head: true })
            .eq("status", "awaiting_verification")
            .eq("livemode", true);

        if (error) {
            console.error(`[attendees] couldn't count awaiting verification (${describeError(error)})`);
            return null;
        }
        return count;
    } catch (error) {
        unstable_rethrow(error); // Next's own signals, e.g. reading cookies while prerendering
        console.error(`[attendees] couldn't count awaiting verification (${describeError(error)})`);
        return null;
    }
});
