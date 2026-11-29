import Link from "next/link";
import { attendeesHref, pageCount, type AttendeeQuery } from "@/lib/registration/attendees";

const PAGE_LINK = "rounded-full px-4 py-2 text-sm font-medium text-teal transition-colors hover:bg-teal-light";

/** Previous / next links and "Page x of y". Hidden when everything fits on one page. */
export const AttendeePagination = ({ query, total }: { query: AttendeeQuery; total: number }) => {
    const pages = pageCount(total);
    if (pages <= 1) return null;

    const hasPrevious = query.page > 1;
    const hasNext = query.page < pages;

    return (
        <nav aria-label="Attendee pages" className="flex flex-wrap items-center justify-between gap-3">
            {hasPrevious ? (
                <Link href={attendeesHref(query, { page: query.page - 1 })} scroll={false} className={PAGE_LINK}>
                    ← Previous
                </Link>
            ) : (
                <span />
            )}
            <span className="text-sm text-teal-dark/70">
                Page {Math.min(query.page, pages)} of {pages}
            </span>
            {hasNext ? (
                <Link href={attendeesHref(query, { page: query.page + 1 })} scroll={false} className={PAGE_LINK}>
                    Next →
                </Link>
            ) : (
                <span />
            )}
        </nav>
    );
};
