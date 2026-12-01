import "server-only";

/**
 * Reads for the admin attendee detail page (P2-21).
 *
 * @remarks
 * Uses the cookie client, so the admin read policies on each table decide what comes back: the
 * admin sees the registration, its private details, audit log and Stripe flags, and anyone else
 * sees nothing (which reads as "not found"). Never the secret key.
 *
 * @module
 */
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
import {
    ATTENDEE_DETAIL_COLUMNS,
    AUDIT_ENTRY_COLUMNS,
    isRegistrationId,
    PRIVATE_DETAIL_COLUMNS,
    REVIEW_EVENT_COLUMNS,
    toAttendeeDetail,
    toReviewFlag,
    toTimelineEntry,
    type AttendeeDetail,
    type ReviewFlag,
    type TimelineEntry,
} from "./attendeeDetail";

type Client = SupabaseClient<Database>;

export type AttendeeDetailResult =
    | { ok: true; detail: AttendeeDetail; timeline: TimelineEntry[]; reviewFlags: ReviewFlag[] }
    | { ok: false; reason: "not_found" | "error" };

/**
 * One registration with everything the detail page shows.
 *
 * @remarks
 * Takes the client so the DB tests can run it as the admin and as other users. The four reads run
 * in parallel; the registration decides "not found", and a failure in any of them is an error
 * (logged by code and message only, never row values).
 */
export async function selectAttendeeDetail(client: Client, id: string): Promise<AttendeeDetailResult> {
    if (!isRegistrationId(id)) return { ok: false, reason: "not_found" };

    try {
        const [registration, privateDetails, audit, reviews] = await Promise.all([
            client.from("registrations").select(ATTENDEE_DETAIL_COLUMNS).eq("id", id).maybeSingle(),
            client.from("registration_private_details").select(PRIVATE_DETAIL_COLUMNS).eq("registration_id", id).maybeSingle(),
            client
                .from("registration_audit_log")
                .select(AUDIT_ENTRY_COLUMNS)
                .eq("registration_id", id)
                .order("created_at")
                .order("id"),
            client
                .from("stripe_events")
                .select(REVIEW_EVENT_COLUMNS)
                .eq("registration_id", id)
                .eq("outcome", "needs_review")
                .order("stripe_created_at"),
        ]);

        const error = registration.error ?? privateDetails.error ?? audit.error ?? reviews.error;
        if (error) throw error;
        if (!registration.data) return { ok: false, reason: "not_found" };

        return {
            ok: true,
            detail: toAttendeeDetail(registration.data, privateDetails.data),
            timeline: (audit.data ?? []).map(toTimelineEntry),
            reviewFlags: (reviews.data ?? []).map(toReviewFlag),
        };
    } catch (error) {
        const code = typeof error === "object" && error && "code" in error ? String(error.code) : "no code";
        const message = typeof error === "object" && error && "message" in error ? String(error.message) : "unknown error";
        const detail = `${code}: ${message}`;
        console.error(`[attendee-detail] couldn't load ${id} (${detail})`);
        return { ok: false, reason: "error" };
    }
}

/** {@link selectAttendeeDetail} as the signed-in user, cached per request. */
export const getAttendeeDetail = cache(async (id: string): Promise<AttendeeDetailResult> => selectAttendeeDetail(await createClient(), id));
