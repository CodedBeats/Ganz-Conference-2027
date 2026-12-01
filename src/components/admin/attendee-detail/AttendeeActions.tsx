import type { ReactNode } from "react";
import { NO_ACTIONS_MESSAGE } from "@/lib/registration/adminActions.shared";
import { DetailSection } from "./DetailList";

/**
 * The actions area on the attendee detail page (approve, the price difference, reject and refund).
 *
 * @remarks
 * The page passes `RegistrationActions`, which picks the buttons for the current status and
 * shows the outcome of the last action. Without children it just says there's nothing to do.
 */
export const AttendeeActions = ({ children }: { children?: ReactNode }) => (
    <DetailSection title="Actions" headingId="actions">
        {children ?? <p className="text-sm text-teal-dark/60">{NO_ACTIONS_MESSAGE}</p>}
    </DetailSection>
);
