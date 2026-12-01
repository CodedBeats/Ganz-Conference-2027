"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import {
    alreadyMovedOnMessage,
    availableActions,
    NO_ACTIONS_MESSAGE,
    type RegistrationActionResult,
} from "@/lib/registration/adminActions.shared";
import type { MembershipCheck } from "@/lib/registration/attendeeDetail";
import { REGISTRATION_STATUS_LABELS, type RegistrationStatus } from "@/lib/registration/status";
import { ApproveMembershipButton } from "./ApproveMembershipButton";

interface RegistrationActionsProps {
    registrationId: string;
    name: string;
    status: RegistrationStatus;
    membershipCheck: MembershipCheck | null;
}

interface Notice {
    tone: "success" | "info";
    message: string;
}

/**
 * The buttons that apply to the registration's current status, and the outcome of the last action.
 *
 * @remarks
 * The outcome lives here rather than in each button because a successful action refreshes the page
 * (`revalidatePath`) and the button that was clicked no longer applies, so it disappears. This
 * component stays mounted across that refresh, so the note survives it.
 */
export const RegistrationActions = ({ registrationId, name, status, membershipCheck }: RegistrationActionsProps) => {
    const [notice, setNotice] = useState<Notice | null>(null);
    const actions = availableActions(status);

    const showOutcome = (result: Extract<RegistrationActionResult, { ok: true }>) => {
        setNotice(
            result.applied
                ? { tone: "success", message: `Done. The registration is now "${REGISTRATION_STATUS_LABELS[result.status]}".` }
                : { tone: "info", message: alreadyMovedOnMessage(result.status) },
        );
    };

    return (
        <div className="space-y-3">
            {notice && (
                <p
                    role="status"
                    className={cn("rounded-2xl px-4 py-3 text-sm", notice.tone === "success" ? "bg-teal-light text-teal-dark" : "bg-gold/40 text-teal-dark")}
                >
                    {notice.message}
                </p>
            )}

            {actions.length === 0 && !notice && <p className="text-sm text-teal-dark/60">{NO_ACTIONS_MESSAGE}</p>}

            {actions.length > 0 && (
                <div className="flex flex-wrap gap-3">
                    {actions.includes("approve") && membershipCheck && (
                        <ApproveMembershipButton
                            registrationId={registrationId}
                            name={name}
                            membershipName={membershipCheck.membershipName}
                            membershipEmail={membershipCheck.membershipEmail}
                            onDone={showOutcome}
                        />
                    )}
                </div>
            )}
        </div>
    );
};
