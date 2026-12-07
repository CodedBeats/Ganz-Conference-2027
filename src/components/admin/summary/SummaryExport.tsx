"use client";

import { useState, useTransition } from "react";
import { Copy, Download, Loader2 } from "lucide-react";
import { getAttendeeEmails } from "@/lib/registration/adminActions";
import { attendeeExportHref, attendeeQueryString } from "@/lib/registration/attendeeExport";
import { SUMMARY_EXPORT_LISTS, summaryExportQuery, type SummaryExportList } from "@/lib/registration/summary";

type Outcome = { kind: "idle" } | { kind: "copied"; count: number } | { kind: "error"; message: string; hint: string | null };

const BUTTON = "btn-pill btn-cream border border-teal-dark/20 text-sm";

/**
 * One list's "Download CSV" and "Copy emails".
 *
 * @remarks
 * Both read every matching attendee on the server with the admin's own session. The emails are
 * copied one per line, which MailChimp's paste import takes as it is.
 */
const ExportRow = ({ list, includeTest }: { list: SummaryExportList; includeTest: boolean }) => {
    const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
    const [isCopying, startCopying] = useTransition();
    const query = summaryExportQuery(list.ticketOption, includeTest);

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
        <li className="flex flex-wrap items-center gap-3 py-4 text-sm">
            <h4 className="w-full font-medium text-teal-dark sm:w-56">{list.label}</h4>
            <a href={attendeeExportHref(query)} download className={BUTTON} aria-label={`Download CSV: ${list.label}`}>
                <Download className="size-4" aria-hidden="true" />
                Download CSV
            </a>
            <button type="button" onClick={copy} disabled={isCopying} className={BUTTON} aria-label={`Copy emails: ${list.label}`}>
                {isCopying ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                Copy emails
            </button>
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
        </li>
    );
};

/**
 * The Summary page's exports (P2-24b, moved here in P2-24d): everyone, then one list per ticket
 * (Michelle's two MailChimp lists). Each covers the people who are coming, sorted by name, and
 * follows the page's test toggle.
 */
export const SummaryExport = ({ includeTest }: { includeTest: boolean }) => (
    <ul className="divide-y divide-teal-dark/10">
        {SUMMARY_EXPORT_LISTS.map((list) => (
            // keyed on the toggle too, so a "Copied 12" note from the other view doesn't linger
            <ExportRow key={`${list.id}-${includeTest}`} list={list} includeTest={includeTest} />
        ))}
    </ul>
);
