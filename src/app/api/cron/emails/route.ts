/**
 * `GET /api/cron/emails`: the daily retry of registration emails that couldn't be sent (P2-19).
 *
 * @remarks
 * Called by Vercel Cron (`vercel.json`; the Hobby plan allows one run a day), authorised with
 * `CRON_SECRET`. Each email is already tried three times when it's first sent, and an admin can
 * retry one at any time from the attendee page, so this only mops up what's left: at most
 * {@link RETRY_BATCH} emails per run, oldest first (see `retryUnsentEmails`).
 *
 * `src/proxy.ts` skips this path, so no Supabase session work runs before it.
 *
 * @module
 */
import { isAuthorizedCronRequest } from "@/lib/cron";
import { retryUnsentEmails } from "@/lib/registration/emailDelivery.server";

export const runtime = "nodejs";
// A failing email waits a few seconds between its tries, so give the batch room
export const maxDuration = 60;

/** Emails retried per run, so a run stays well inside {@link maxDuration}. */
const RETRY_BATCH = 10;

export async function GET(request: Request): Promise<Response> {
    if (!isAuthorizedCronRequest(request.headers.get("authorization"))) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
    }

    const result = await retryUnsentEmails(RETRY_BATCH);
    console.log(`[cron:emails] retried ${result.found}: ${result.sent} sent, ${result.failed} still unsent`);
    return Response.json(result);
}
