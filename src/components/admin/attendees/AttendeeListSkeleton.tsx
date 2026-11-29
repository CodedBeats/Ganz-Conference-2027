const ROWS = 6;

/** Placeholder rows while the list loads (first visit, and each filter, sort or page change). */
export const AttendeeListSkeleton = () => (
    <div role="status" aria-live="polite" className="space-y-3">
        <span className="sr-only">Loading attendees…</span>
        <div aria-hidden="true" className="h-4 w-40 animate-pulse rounded-full bg-teal-dark/10" />
        {Array.from({ length: ROWS }, (_, index) => (
            <div
                key={index}
                aria-hidden="true"
                className="h-12 animate-pulse rounded-2xl bg-teal-dark/5 motion-reduce:animate-none"
            />
        ))}
    </div>
);
