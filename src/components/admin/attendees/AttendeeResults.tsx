import Link from "next/link";
import {
    ATTENDEES_PAGE_SIZE,
    ATTENDEES_PATH,
    attendeesHref,
    DEFAULT_ATTENDEE_QUERY,
    isFiltered,
    pageCount,
    type AttendeeListItem,
    type AttendeeQuery,
} from "@/lib/registration/attendees";
import { getAttendees } from "@/lib/registration/attendees.server";
import { AttendeePagination } from "./AttendeePagination";
import { AttendeeTable } from "./AttendeeTable";

const LINK = "font-medium text-teal underline-offset-4 hover:underline";

/** Loads one page of the list (inside the page's Suspense boundary) and picks what to show. */
export const AttendeeResults = async ({ query }: { query: AttendeeQuery }) => {
    const result = await getAttendees(query);

    if (!result.ok) {
        return (
            <p role="alert" className="rounded-2xl bg-teal-light px-5 py-4 text-teal-dark">
                The attendee list couldn&apos;t be loaded. Refresh the page to try again - if it keeps happening, sign out and
                back in.
            </p>
        );
    }

    return <AttendeeResultsView query={query} attendees={result.attendees} total={result.total} />;
};

interface AttendeeResultsViewProps {
    query: AttendeeQuery;
    attendees: AttendeeListItem[];
    total: number;
}

/** The list, or the right empty state. Split from the loader so it can be tested without a database. */
export const AttendeeResultsView = ({ query, attendees, total }: AttendeeResultsViewProps) => {
    if (total === 0) return <EmptyState query={query} />;

    if (attendees.length === 0) {
        const lastPage = pageCount(total);
        return (
            <p className="rounded-2xl bg-teal-light px-5 py-4">
                There&apos;s no page {query.page}.{" "}
                <Link href={attendeesHref(query, { page: lastPage })} className={LINK}>
                    Go to the last page ({lastPage})
                </Link>
            </p>
        );
    }

    const first = (query.page - 1) * ATTENDEES_PAGE_SIZE + 1;
    const last = first + attendees.length - 1;

    return (
        <div className="space-y-4">
            <p aria-live="polite" className="text-sm text-teal-dark/70">
                Showing {first === last ? first : `${first}-${last}`} of {total} {total === 1 ? "registration" : "registrations"}
            </p>
            <AttendeeTable attendees={attendees} query={query} />
            <AttendeePagination query={query} total={total} />
        </div>
    );
};

const EmptyState = ({ query }: { query: AttendeeQuery }) => {
    // The plain list: nobody has paid yet, but someone may have started and not finished
    if (!isFiltered(query)) {
        return (
            <div className="rounded-2xl bg-teal-light px-5 py-6">
                <p className="mb-1 font-medium">No one has paid for a registration yet.</p>
                <p className="text-sm text-teal-dark/70">
                    People appear here once they&apos;ve paid.{" "}
                    <Link href={attendeesHref(DEFAULT_ATTENDEE_QUERY, { status: "all" })} className={LINK}>
                        Show unpaid registrations too
                    </Link>
                </p>
            </div>
        );
    }

    if (query.status === "all" && !query.ticketOption && !query.audience && !query.search) {
        return (
            <div className="rounded-2xl bg-teal-light px-5 py-6">
                <p className="font-medium">No one has registered yet.</p>
            </div>
        );
    }

    return (
        <div className="rounded-2xl bg-teal-light px-5 py-6">
            <p className="mb-1 font-medium">No registrations match these filters.</p>
            <Link href={ATTENDEES_PATH} className={`${LINK} text-sm`}>
                Clear filters
            </Link>
        </div>
    );
};
