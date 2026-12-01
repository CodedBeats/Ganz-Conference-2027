import { Children, type ReactNode } from "react";
import { DetailSection } from "./DetailList";

/**
 * Where the buttons for this registration go (approve, the price difference, reject and refund).
 *
 * @remarks
 * The page only passes the buttons that apply to the registration's current status, so an empty
 * slot means there's nothing to do.
 */
export const AttendeeActions = ({ children }: { children?: ReactNode }) => {
    const hasActions = Children.toArray(children).length > 0;

    return (
        <DetailSection title="Actions" headingId="actions">
            {hasActions ? (
                <div className="flex flex-wrap gap-3">{children}</div>
            ) : (
                <p className="text-sm text-teal-dark/60">There&apos;s nothing to do for a registration in this status.</p>
            )}
        </DetailSection>
    );
};
