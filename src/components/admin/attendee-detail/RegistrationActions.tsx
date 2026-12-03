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
import { openDifferenceLink, type DifferenceSummary } from "@/lib/registration/difference";
import { REGISTRATION_STATUS_LABELS, type RegistrationStatus } from "@/lib/registration/status";
import { ApproveMembershipButton } from "./ApproveMembershipButton";
import { ChargeDifferenceButton } from "./ChargeDifferenceButton";
import { DifferenceLinks } from "./DifferenceLinks";
import { RejectMembershipButton } from "./RejectMembershipButton";

interface RegistrationActionsProps {
    registrationId: string;
    name: string;
    status: RegistrationStatus;
    membershipCheck: MembershipCheck | null;
    difference: DifferenceSummary;
    /** What rejecting would refund, e.g. "$635". */
    refundText: string;
}

interface Notice {
    tone: "success" | "info";
    message: string;
}

/**
 * The buttons that apply to the registration's current status, the "pay the difference" links,
 * and the outcome of the last action.
 *
 * @remarks
 * The outcome lives here rather than in each button because a successful action refreshes the page
 * (`revalidatePath`) and the button that was clicked may no longer apply, so it disappears. This
 * component stays mounted across that refresh, so the note survives it.
 *
 * Only one difference link can be open at a time, so "Charge the difference" is hidden while one
 * is waiting (including one past its deadline whose expiry Stripe hasn't reported yet). Once the
 * latest link has run out without being paid, "Reject and refund" is the suggested next step.
 */
export const RegistrationActions = ({ registrationId, name, status, membershipCheck, difference, refundText }: RegistrationActionsProps) => {
    const [notice, setNotice] = useState<Notice | null>(null);
    const actions = availableActions(status);
    const openLink = openDifferenceLink(difference);
    const latestLink = difference.links[0] ?? null;
    const hasDeadlinePassed = latestLink !== null && (latestLink.status === "expired" || latestLink.isPastDeadline);

    const canApprove = actions.includes("approve") && membershipCheck !== null;
    const canChargeDifference = actions.includes("charge_difference") && difference.quote !== null && openLink === null;
    const canReject = actions.includes("reject");
    const isQuoteMissing = actions.includes("charge_difference") && difference.quote === null;
    const hasButtons = canApprove || canChargeDifference || canReject;
    const hasContent = hasButtons || isQuoteMissing || difference.links.length > 0;

    const showOutcome = (result: Extract<RegistrationActionResult, { ok: true }>) => {
        setNotice(
            result.applied
                ? { tone: "success", message: `Done. The registration is now "${REGISTRATION_STATUS_LABELS[result.status]}".` }
                : { tone: "info", message: alreadyMovedOnMessage(result.status) },
        );
    };

    const showRejectOutcome = (result: Extract<RegistrationActionResult, { ok: true }>) => {
        if (!result.applied) return showOutcome(result);
        setNotice({
            tone: "success",
            message:
                result.status === "refunded"
                    ? `Rejected, and the refund of ${refundText} is confirmed.`
                    : `Rejected. The refund of ${refundText} has been sent to Stripe; the registration shows as Refunded once Stripe confirms it.`,
        });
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

            {!hasContent && !notice && <p className="text-sm text-teal-dark/60">{NO_ACTIONS_MESSAGE}</p>}

            {hasButtons && (
                <div className="flex flex-wrap gap-3">
                    {canApprove && membershipCheck && (
                        <ApproveMembershipButton
                            registrationId={registrationId}
                            name={name}
                            membershipName={membershipCheck.membershipName}
                            membershipEmail={membershipCheck.membershipEmail}
                            hasOpenDifferenceLink={openLink !== null}
                            onDone={showOutcome}
                        />
                    )}
                    {canChargeDifference && difference.quote && (
                        <ChargeDifferenceButton
                            registrationId={registrationId}
                            name={name}
                            quote={difference.quote}
                            isNewLink={difference.links.length > 0}
                            onDone={() => setNotice({ tone: "success", message: `Link made and emailed to ${name}. You can also copy it below.` })}
                        />
                    )}
                    {canReject && (
                        <RejectMembershipButton
                            registrationId={registrationId}
                            name={name}
                            refundText={refundText}
                            hasOpenDifferenceLink={openLink !== null}
                            isSuggested={hasDeadlinePassed}
                            onDone={showRejectOutcome}
                        />
                    )}
                </div>
            )}

            {isQuoteMissing && (
                <p className="text-sm text-teal-dark/70">
                    The difference to the non-member price can&apos;t be worked out right now. Check the prices in Admin → Tickets.
                </p>
            )}

            <DifferenceLinks links={difference.links} />
        </div>
    );
};
