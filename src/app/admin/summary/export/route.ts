/**
 * `GET /admin/summary/export`: attendees as a CSV file (P2-24b), filtered and sorted by the query in
 * the URL. The Summary page links here once per list (P2-24d), e.g. for MailChimp, the register and
 * name badges.
 *
 * @remarks
 * Checks the caller is an admin itself (a route handler can't use `requireAdmin`'s `notFound()`),
 * and reads with the cookie client, so the admin RLS policy applies too. Anyone else gets a plain
 * 404. Only the export columns go out, never the private details, and the file is never cached.
 *
 * @module
 */
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { parseAttendeeSearchParams } from "@/lib/registration/attendees";
import { attendeeExportFileName, toAttendeesCsv } from "@/lib/registration/attendeeExport";
import { selectAttendeesForExport } from "@/lib/registration/attendees.server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request): Promise<Response> {
    const user = await getCurrentUser();
    if (!user || !isAdminUser(user)) return new Response("Not found", { status: 404 });

    const query = parseAttendeeSearchParams(Object.fromEntries(new URL(request.url).searchParams));
    const result = await selectAttendeesForExport(await createClient(), query);
    if (!result.ok) return new Response("The attendee list couldn't be loaded. Go back and try again.", { status: 500 });

    console.log(`[attendees] ${user.id} exported ${result.rows.length} attendee(s)`);
    return new Response(toAttendeesCsv(result.rows), {
        headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${attendeeExportFileName(query, new Date())}"`,
            "Cache-Control": "no-store",
        },
    });
}
