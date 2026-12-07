import Link from "next/link";
import { cn } from "@/lib/utils";
import { summaryHref, type SummaryQuery } from "@/lib/registration/summary";

const OPTIONS = [
    { includeTest: true, label: "Include test registrations" },
    { includeTest: false, label: "Real registrations only" },
] as const;

/**
 * Whether test registrations count on the Summary page and in its exports, as two links (no
 * JavaScript needed). Included by default: until go-live every registration is a test one.
 */
export const TestToggle = ({ query }: { query: SummaryQuery }) => (
    <nav aria-label="Test registrations" className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => {
            const isCurrent = option.includeTest === query.includeTest;
            return (
                <Link
                    key={option.label}
                    href={summaryHref({ includeTest: option.includeTest })}
                    scroll={false}
                    aria-current={isCurrent ? "page" : undefined}
                    className={cn("btn-pill border text-sm", isCurrent ? "btn-dark border-teal-dark" : "btn-cream border-teal-dark/20")}
                >
                    {option.label}
                </Link>
            );
        })}
    </nav>
);
