/**
 * Getting attendees out of the dashboard (P2-24b): a CSV download and "Copy emails", both for an
 * attendee query (filters and sort, every page).
 *
 * @remarks
 * Both live on the Summary page (P2-24d), one pair per list (`SUMMARY_EXPORT_LISTS` in
 * `summary.ts`): Michelle keeps two MailChimp lists (conference only, and conference + workshop),
 * and Zoë uses the names for the register and badges. Only the columns in
 * {@link ATTENDEE_EXPORT_COLUMNS} go out: never the private details. The rows are read on the server
 * for an admin (`attendees.server.ts`); this module only shapes them. Client-safe.
 *
 * @module
 */
import type { Tables } from "@/types/database";
import { adminStatusLabel, attendeesHref, TICKET_OPTION_SHORT_LABELS, type AttendeeQuery } from "./attendees";
import { EARLY_BIRD_TIMEZONE } from "./config";
import { formatCentsExact, toCents } from "./money";
import { PRICE_TIER_LABELS, type Audience } from "./options";
import { SUMMARY_PATH } from "./summary";

/** Which price they paid, as a column value. */
const AUDIENCE_EXPORT_LABELS = {
    member: "Member",
    non_member: "Non-member",
} as const satisfies Record<Audience, string>;

/** The CSV route (`src/app/admin/summary/export/route.ts`), on the Summary page since P2-24d. */
export const ATTENDEE_EXPORT_PATH = `${SUMMARY_PATH}/export`;

/** A query's filters and sort as a query string (e.g. `status=coming&option=conference_only`), for "Copy emails". */
export function attendeeQueryString(query: AttendeeQuery): string {
    const href = attendeesHref(query, { page: 1 });
    const start = href.indexOf("?");
    return start === -1 ? "" : href.slice(start + 1);
}

/** The CSV link for a query (every page, not just one). */
export function attendeeExportHref(query: AttendeeQuery): string {
    const search = attendeeQueryString(query);
    return search ? `${ATTENDEE_EXPORT_PATH}?${search}` : ATTENDEE_EXPORT_PATH;
}

/** The `registrations` columns an export reads. */
export const ATTENDEE_EXPORT_COLUMNS =
    "id, full_name, pronouns, email, ticket_option, audience, tier, status, amount_paid_cents, refunded_amount_cents, created_at, livemode";

export type AttendeeExportRow = Pick<
    Tables<"registrations">,
    | "id"
    | "full_name"
    | "pronouns"
    | "email"
    | "ticket_option"
    | "audience"
    | "tier"
    | "status"
    | "amount_paid_cents"
    | "refunded_amount_cents"
    | "created_at"
    | "livemode"
>;

const DATE = new Intl.DateTimeFormat("en-CA", { timeZone: EARLY_BIRD_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * One CSV cell: quoted when it needs to be, and with a leading `'` on anything a spreadsheet would
 * run as a formula (`=`, `+`, `-`, `@`, tab, carriage return), since names are typed by the public.
 */
export function csvCell(value: string): string {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const HEADER = ["Name", "Pronouns", "Email", "Ticket", "Member / non-member", "Price tier", "Status", "Amount paid (AUD)", "Registered", "Test"];

/**
 * The CSV file, one row per attendee in the order given.
 *
 * @remarks
 * Starts with a byte-order mark so Excel opens it as UTF-8 (names with accents), and uses CRLF line
 * endings, as the CSV spec does.
 */
export function toAttendeesCsv(rows: readonly AttendeeExportRow[]): string {
    const lines = rows.map((row) =>
        [
            row.full_name,
            row.pronouns ?? "",
            row.email,
            TICKET_OPTION_SHORT_LABELS[row.ticket_option],
            AUDIENCE_EXPORT_LABELS[row.audience],
            PRICE_TIER_LABELS[row.tier],
            adminStatusLabel(row),
            row.amount_paid_cents === null ? "" : formatCentsExact(toCents(row.amount_paid_cents)).replace("$", ""),
            DATE.format(new Date(row.created_at)),
            row.livemode ? "" : "Test",
        ]
            .map(csvCell)
            .join(","),
    );
    return `﻿${[HEADER.join(","), ...lines].join("\r\n")}\r\n`;
}

/** e.g. `ganz-2027-attendees-conference-only-2027-01-12.csv`. */
export function attendeeExportFileName(query: AttendeeQuery, now: Date): string {
    const ticket = query.ticketOption ? `-${query.ticketOption.replaceAll("_", "-")}` : "";
    return `ganz-2027-attendees${ticket}-${DATE.format(now)}.csv`;
}

/** Each address once, in list order (someone may have registered twice). */
export function uniqueEmails(rows: readonly Pick<AttendeeExportRow, "email">[]): string[] {
    return [...new Set(rows.map((row) => row.email))];
}
