import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A titled block on the attendee detail page. */
export const DetailSection = ({
    title,
    children,
    className,
    headingId,
}: {
    title: string;
    children: ReactNode;
    className?: string;
    headingId?: string;
}) => (
    <section aria-labelledby={headingId} className={cn("rounded-2xl border border-teal-dark/10 px-5 py-4", className)}>
        <h3 id={headingId} className="mb-3 text-lg leading-tight font-heading">
            {title}
        </h3>
        {children}
    </section>
);

/** Label/value pairs, stacked on phones and side by side from `sm` up. */
export const DetailList = ({ children }: { children: ReactNode }) => (
    <dl className="space-y-2 text-sm sm:grid sm:grid-cols-[12rem_1fr] sm:gap-x-4 sm:gap-y-2 sm:space-y-0">{children}</dl>
);

/** One row of a {@link DetailList}. An empty answer shows as a muted "Not answered". */
export const DetailRow = ({ label, children }: { label: string; children: ReactNode }) => {
    const isEmpty = children === null || children === undefined || children === "";

    return (
        <div className="sm:contents">
            <dt className="text-teal-dark/60">{label}</dt>
            <dd className={cn("break-words", isEmpty && "text-teal-dark/50")}>{isEmpty ? "Not answered" : children}</dd>
        </div>
    );
};
