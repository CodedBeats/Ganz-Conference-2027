"use client";

import { useId, useState, useTransition } from "react";
import { Loader2, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { HandledError } from "@/lib/errors";
import { rejectMembership } from "@/lib/registration/adminActions";
import { REJECT_REASON_MAX_LENGTH, type RegistrationActionResult } from "@/lib/registration/adminActions.shared";
import { MEMBERSHIP_FOLLOWUP_HOURS } from "@/lib/registration/config";

interface RejectMembershipButtonProps {
    registrationId: string;
    name: string;
    /** What will be refunded, e.g. "$635". */
    refundText: string;
    /** A link to pay the difference is waiting; rejecting closes it. */
    hasOpenDifferenceLink?: boolean;
    /** The deadline has passed without a payment, so this is the expected next step. */
    isSuggested?: boolean;
    onDone: (result: Extract<RegistrationActionResult, { ok: true }>) => void;
}

/**
 * The "Reject and refund" button and its confirmation, with an optional reason (P2-23a).
 *
 * @remarks
 * Refunding can't be undone, so the confirmation spells out the amount and what happens next.
 * While the request is in flight both buttons are disabled; the refund's idempotency key means a
 * repeat can't refund twice anyway. A Stripe error keeps the dialog open: nothing changed.
 */
export const RejectMembershipButton = ({
    registrationId,
    name,
    refundText,
    hasOpenDifferenceLink = false,
    isSuggested = false,
    onDone,
}: RejectMembershipButtonProps) => {
    const reasonId = useId();
    const [isOpen, setIsOpen] = useState(false);
    const [reason, setReason] = useState("");
    const [error, setError] = useState<HandledError | null>(null);
    const [isRejecting, startRejecting] = useTransition();

    const close = () => {
        if (isRejecting) return;
        setError(null);
        setIsOpen(false);
    };

    const confirm = () => {
        startRejecting(async () => {
            const result = await rejectMembership({ registrationId, reason });
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setError(null);
            setReason("");
            setIsOpen(false);
            onDone(result);
        });
    };

    return (
        <>
            <button
                type="button"
                className={cn("btn-pill", isSuggested ? "bg-red-700 text-white hover:bg-red-800" : "border border-red-700/40 bg-white text-red-800 hover:bg-red-50")}
                onClick={() => setIsOpen(true)}
            >
                <Undo2 className="size-4" aria-hidden="true" />
                Reject and refund
            </button>

            <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
                <DialogContent className="gap-5 rounded-3xl bg-cream p-7 text-teal-dark sm:max-w-md">
                    <DialogTitle className="text-xl leading-snug font-medium">Reject {name}&apos;s membership and refund {refundText}?</DialogTitle>
                    <DialogDescription render={<div />} className="space-y-3 text-base leading-relaxed text-teal-dark">
                        <p>
                            Use this when their membership couldn&apos;t be confirmed and they haven&apos;t joined GANZ or paid the
                            difference within {MEMBERSHIP_FOLLOWUP_HOURS} hours.
                        </p>
                        <p>
                            <span className="font-medium">{refundText}</span> goes back to the card they paid with. This can&apos;t be
                            undone, and their place is released.
                            {hasOpenDifferenceLink && " The link you sent them to pay the difference will be closed."}
                        </p>
                        <p>
                            They&apos;re emailed to say their membership couldn&apos;t be confirmed and the refund is on its way. Any
                            reason you write below is included in that email.
                        </p>
                    </DialogDescription>

                    <div className="space-y-1">
                        <label htmlFor={reasonId} className="text-sm font-medium">
                            Reason <span className="font-normal text-teal-dark/60">(optional, kept in the history and shown to them in the email)</span>
                        </label>
                        <textarea
                            id={reasonId}
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            maxLength={REJECT_REASON_MAX_LENGTH}
                            rows={3}
                            disabled={isRejecting}
                            className="w-full rounded-2xl border border-teal-dark/20 bg-white px-4 py-2 text-sm"
                        />
                        <p className="text-right text-xs text-teal-dark/60">
                            {reason.length}/{REJECT_REASON_MAX_LENGTH}
                        </p>
                    </div>

                    {error && (
                        <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-900">
                            <p className="font-medium">{error.message}</p>
                            {error.hint && <p className="mt-1">{error.hint}</p>}
                            {error.codeMeaning && <p className="mt-1 text-red-900/70">Details: {error.codeMeaning}</p>}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-3 pt-1">
                        <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={close} disabled={isRejecting}>
                            Cancel
                        </button>
                        <button type="button" className="btn-pill bg-red-700 text-white hover:bg-red-800" onClick={confirm} disabled={isRejecting}>
                            {isRejecting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                            Reject and refund
                        </button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};
