"use client";

import { useState, useTransition } from "react";
import { Copy, Download, Loader2 } from "lucide-react";
import { getAttendeeEmails } from "@/lib/registration/adminActions";
import type { AttendeeQuery } from "@/lib/registration/attendees";
import { attendeeExportHref, attendeeQueryString } from "@/lib/registration/attendeeExport";

type Outcome = { kind: "idle" } | { kind: "copied"; count: number } | { kind: "error"; message: string; hint: string | null };

/**
 * "Download CSV" and "Copy emails" for the list as it's filtered now (P2-24b), e.g. one MailChimp
 * list per ticket.
 *
 * @remarks
 * Both read every matching attendee on the server (not just the page showing), with the admin's
 * own session. The emails are copied one per line, which MailChimp's paste import takes as it is.
 */
export const AttendeeExport = ({ query }: { query: AttendeeQuery }) => {
    const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
    const [isCopying, startCopying] = useTransition();

    const copy = () => {
        startCopying(async () => {
            const result = await getAttendeeEmails({ query: attendeeQueryString(query) });
            if (!result.ok) {
                setOutcome({ kind: "error", message: result.error.message, hint: result.error.hint });
                return;
            }
            try {
                await navigator.clipboard.writeText(result.emails.join("\n"));
                setOutcome({ kind: "copied", count: result.emails.length });
            } catch {
                setOutcome({ kind: "error", message: "Your browser didn't allow copying.", hint: "Download the CSV instead." });
            }
        });
    };

    return (
        <div className="flex flex-wrap items-center gap-3 text-sm">
            <a href={attendeeExportHref(query)} download className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                <Download className="size-4" aria-hidden="true" />
                Download CSV
            </a>
            <button type="button" onClick={copy} disabled={isCopying} className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                {isCopying ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                Copy emails
            </button>
            <span className="text-teal-dark/60">Both use the filters above, across every page. Choose a ticket to get one list per ticket.</span>
            {outcome.kind === "copied" && (
                <p role="status" className="w-full text-teal-dark">
                    Copied {outcome.count} email {outcome.count === 1 ? "address" : "addresses"}, one per line.
                </p>
            )}
            {outcome.kind === "error" && (
                <div role="alert" className="w-full text-red-800">
                    <p className="font-medium">{outcome.message}</p>
                    {outcome.hint && <p>{outcome.hint}</p>}
                </div>
            )}
        </div>
    );
};
