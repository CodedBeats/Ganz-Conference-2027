"use client";

import { useState, useTransition } from "react";
import { BadgeCheck, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { HandledError } from "@/lib/errors";
import { approveMembership } from "@/lib/registration/adminActions";
import type { RegistrationActionResult } from "@/lib/registration/adminActions.shared";

interface ApproveMembershipButtonProps {
    registrationId: string;
    name: string;
    membershipName: string;
    membershipEmail: string;
    /** A link to pay the difference is waiting; approving closes it. */
    hasOpenDifferenceLink?: boolean;
    /** Called once the server has answered (applied or not), after the dialog closes. */
    onDone: (result: Extract<RegistrationActionResult, { ok: true }>) => void;
}

/**
 * The "Approve membership" button and its confirmation.
 *
 * @remarks
 * The confirmation repeats the membership details so GANZ approve the person they actually looked
 * up. The button is disabled while the request is in flight, and `approve_membership` turns a
 * second approval into a no-op anyway. An error keeps the dialog open with the message; nothing
 * changed in that case.
 */
export const ApproveMembershipButton = ({
    registrationId,
    name,
    membershipName,
    membershipEmail,
    hasOpenDifferenceLink = false,
    onDone,
}: ApproveMembershipButtonProps) => {
    const [isOpen, setIsOpen] = useState(false);
    const [error, setError] = useState<HandledError | null>(null);
    const [isApproving, startApproving] = useTransition();

    const close = () => {
        if (isApproving) return;
        setError(null);
        setIsOpen(false);
    };

    const confirm = () => {
        startApproving(async () => {
            const result = await approveMembership({ registrationId });
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setError(null);
            setIsOpen(false);
            onDone(result);
        });
    };

    return (
        <>
            <button type="button" className="btn-pill-dark btn-dark" onClick={() => setIsOpen(true)}>
                <BadgeCheck className="size-4" aria-hidden="true" />
                Approve membership
            </button>

            <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
                <DialogContent className="gap-5 rounded-3xl bg-cream p-7 text-teal-dark sm:max-w-md">
                    <DialogTitle className="text-xl leading-snug font-medium">Approve {name}&apos;s membership?</DialogTitle>
                    <DialogDescription render={<div />} className="space-y-3 text-base leading-relaxed text-teal-dark">
                        <p>Only approve once you&apos;ve found this membership in GANZ&apos;s records:</p>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-2xl bg-white px-4 py-3 text-sm">
                            <dt className="text-teal-dark/60">Name</dt>
                            <dd className="font-medium wrap-break-word">{membershipName}</dd>
                            <dt className="text-teal-dark/60">Email</dt>
                            <dd className="font-medium break-all">{membershipEmail}</dd>
                        </dl>
                        {hasOpenDifferenceLink && (
                            <p>The link you sent them to pay the difference will be closed, so they can&apos;t pay it as well.</p>
                        )}
                        {/* Reword when P2-19 starts sending the "membership approved" email */}
                        <p>
                            Their registration will be confirmed. Registration emails aren&apos;t switched on yet, so let them know
                            yourself for now.
                        </p>
                    </DialogDescription>

                    {error && (
                        <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-900">
                            <p className="font-medium">{error.message}</p>
                            {error.hint && <p className="mt-1">{error.hint}</p>}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-3 pt-1">
                        <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={close} disabled={isApproving}>
                            Cancel
                        </button>
                        <button type="button" className="btn-pill btn-dark" onClick={confirm} disabled={isApproving}>
                            {isApproving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                            Approve
                        </button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};
