import Link from "next/link";
import { cn } from "@/lib/utils";
import { sortHref, type AttendeeListItem, type AttendeeQuery, type AttendeeSortKey } from "@/lib/registration/attendees";
import { attendeeHref } from "@/lib/registration/attendeeDetail";
import { StatusBadge, TestBadge } from "./AttendeeBadges";

interface AttendeeTableProps {
    attendees: AttendeeListItem[];
    query: AttendeeQuery;
}

const HIGHLIGHT = "bg-gold/25";

/**
 * The attendee list: a table from `md` up, a stacked card per attendee on phones.
 *
 * @remarks
 * Rows awaiting a membership check are tinted gold, so they stand out in any sort order. Sorting is
 * plain links, so it works without JavaScript and the sorted view can be bookmarked.
 */
export const AttendeeTable = ({ attendees, query }: AttendeeTableProps) => (
    <>
        <div className="hidden overflow-x-auto rounded-2xl border border-teal-dark/10 md:block">
            <table className="w-full text-left text-sm">
                <thead className="bg-teal-pale text-teal-dark/70">
                    <tr>
                        <SortHeader query={query} sort="full_name" label="Name" />
                        <SortHeader query={query} sort="email" label="Email" />
                        <th scope="col" className="px-4 py-3 font-medium">
                            Ticket
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                            Member
                        </th>
                        <th scope="col" className="px-4 py-3 font-medium">
                            Tier
                        </th>
                        <SortHeader query={query} sort="amount_paid_cents" label="Paid" isNumeric />
                        <SortHeader query={query} sort="status" label="Status" />
                        <SortHeader query={query} sort="created_at" label="Registered" />
                    </tr>
                </thead>
                <tbody className="divide-y divide-teal-dark/10">
                    {attendees.map((attendee) => (
                        <tr key={attendee.id} className={cn("align-top", attendee.isAwaitingVerification && HIGHLIGHT)}>
                            <td className="px-4 py-3 font-medium">
                                <span className="flex flex-wrap items-center gap-2">
                                    <AttendeeLink attendee={attendee} />
                                    {attendee.isTest && <TestBadge />}
                                </span>
                            </td>
                            <td className="px-4 py-3 break-all">{attendee.email}</td>
                            <td className="px-4 py-3">{attendee.ticketLabel}</td>
                            <td className="px-4 py-3">{attendee.membershipLabel}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{attendee.tierLabel}</td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                                <Amount attendee={attendee} />
                            </td>
                            <td className="px-4 py-3">
                                <StatusBadge status={attendee.status} label={attendee.statusLabel} />
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-teal-dark/70">
                                <time dateTime={attendee.registeredAtIso}>{attendee.registeredAt}</time>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>

        <ul className="space-y-3 md:hidden">
            {attendees.map((attendee) => (
                <li
                    key={attendee.id}
                    className={cn(
                        "rounded-2xl border border-teal-dark/10 px-4 py-3 text-sm",
                        attendee.isAwaitingVerification && HIGHLIGHT,
                    )}
                >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-2 text-base font-medium">
                            <AttendeeLink attendee={attendee} />
                            {attendee.isTest && <TestBadge />}
                        </span>
                        <StatusBadge status={attendee.status} label={attendee.statusLabel} />
                    </div>
                    <p className="mb-2 break-all text-teal-dark/70">{attendee.email}</p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                        <dt className="text-teal-dark/60">Ticket</dt>
                        <dd>
                            {attendee.ticketLabel} · {attendee.tierLabel}
                        </dd>
                        <dt className="text-teal-dark/60">Member</dt>
                        <dd>{attendee.membershipLabel}</dd>
                        <dt className="text-teal-dark/60">Paid</dt>
                        <dd>
                            <Amount attendee={attendee} />
                        </dd>
                        <dt className="text-teal-dark/60">Registered</dt>
                        <dd>
                            <time dateTime={attendee.registeredAtIso}>{attendee.registeredAt}</time>
                        </dd>
                    </dl>
                </li>
            ))}
        </ul>
    </>
);

/** The attendee's name, linking to their detail page. */
const AttendeeLink = ({ attendee }: { attendee: AttendeeListItem }) => (
    <Link href={attendeeHref(attendee.id)} className="text-teal-dark underline-offset-4 hover:text-teal hover:underline">
        {attendee.name}
    </Link>
);

const Amount = ({ attendee }: { attendee: AttendeeListItem }) => (
    <>
        <span className={cn(attendee.amountPaid === null && "text-teal-dark/50")}>{attendee.amountPaidText}</span>
        {attendee.refundedText && <span className="block text-xs text-teal-dark/60">{attendee.refundedText}</span>}
    </>
);

interface SortHeaderProps {
    query: AttendeeQuery;
    sort: AttendeeSortKey;
    label: string;
    isNumeric?: boolean;
}

const SortHeader = ({ query, sort, label, isNumeric = false }: SortHeaderProps) => {
    const isSorted = query.sort === sort;
    const ariaSort = isSorted ? (query.direction === "asc" ? "ascending" : "descending") : undefined;

    return (
        <th scope="col" aria-sort={ariaSort} className={cn("px-4 py-3 font-medium", isNumeric && "text-right")}>
            <Link
                href={sortHref(query, sort)}
                scroll={false}
                className={cn("inline-flex items-center gap-1 hover:text-teal", isSorted && "text-teal-dark")}
            >
                {label}
                <span aria-hidden="true" className={cn("text-xs", !isSorted && "opacity-30")}>
                    {isSorted && query.direction === "asc" ? "▲" : "▼"}
                </span>
            </Link>
        </th>
    );
};
