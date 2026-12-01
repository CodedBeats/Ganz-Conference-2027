import type { TimelineChange, TimelineEntry } from "@/lib/registration/attendeeDetail";
import { DetailSection } from "./DetailList";

/** Everything that has happened to the registration, oldest first, from the audit log. */
export const StatusTimeline = ({ entries }: { entries: TimelineEntry[] }) => (
    <DetailSection title="History" headingId="history">
        {entries.length === 0 ? (
            <p className="text-sm text-teal-dark/60">Nothing has been recorded yet.</p>
        ) : (
            <ol className="relative space-y-4 border-l border-teal-dark/15 pl-5">
                {entries.map((entry) => (
                    <TimelineItem key={entry.id} entry={entry} />
                ))}
            </ol>
        )}
    </DetailSection>
);

const TimelineItem = ({ entry }: { entry: TimelineEntry }) => {
    const changes = entry.changes;

    return (
        <li className="relative text-sm">
            <span aria-hidden="true" className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full bg-teal" />
            <p className="font-medium">
                {entry.title}
                {entry.statusChange && (
                    <span className="font-normal text-teal-dark/70">
                        {" "}
                        · {entry.statusChange.from ? `${entry.statusChange.from} → ` : ""}
                        {entry.statusChange.to}
                    </span>
                )}
            </p>
            <p className="text-teal-dark/60">
                <time dateTime={entry.atIso}>{entry.at}</time> · {entry.actorLabel}
            </p>
            {entry.reason && (
                <p className="mt-1 rounded-lg bg-teal-pale px-3 py-2 whitespace-pre-line">
                    <span className="font-medium">Reason:</span> {entry.reason}
                </p>
            )}
            {changes.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-teal-dark/70">
                    {changes.map((change) => (
                        <ChangeLine key={change.field} change={change} />
                    ))}
                </ul>
            )}
        </li>
    );
};

const ChangeLine = ({ change }: { change: TimelineChange }) => {
    if (change.isRedacted) return <li>{change.label} changed (not shown in the history)</li>;
    if (change.before === null) {
        return (
            <li>
                {change.label}: {change.after}
            </li>
        );
    }
    return (
        <li>
            {change.label}: {change.before} → {change.after}
        </li>
    );
};
