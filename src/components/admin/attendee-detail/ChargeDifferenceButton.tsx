"use client";

import { useState, useTransition } from "react";
import { Link2, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MEMBERSHIP_FOLLOWUP_HOURS } from "@/lib/registration/config";
import type { HandledError } from "@/lib/errors";
import { requestMembershipDifference } from "@/lib/registration/adminActions";
import type { DifferenceQuote } from "@/lib/registration/difference";

interface ChargeDifferenceButtonProps {
    registrationId: string;
    name: string;
    quote: DifferenceQuote;
    /** "Make a new link" once an earlier one has expired. */
    isNewLink?: boolean;
    /** Called after the link has been made and the dialog has closed. */
    onDone: () => void;
}

/**
 * The "Charge the difference" button and its confirmation (P2-23b).
 *
 * @remarks
 * For a member whose membership GANZ couldn't find. The amount shown is the server's quote, and the
 * server works it out again when the link is made, so nothing typed here decides the price.
 */
export const ChargeDifferenceButton = ({ registrationId, name, quote, isNewLink = false, onDone }: ChargeDifferenceButtonProps) => {
    const [isOpen, setIsOpen] = useState(false);
    const [error, setError] = useState<HandledError | null>(null);
    const [isCreating, startCreating] = useTransition();

    const close = () => {
        if (isCreating) return;
        setError(null);
        setIsOpen(false);
    };

    const confirm = () => {
        startCreating(async () => {
            const result = await requestMembershipDifference({ registrationId });
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setError(null);
            setIsOpen(false);
            onDone();
        });
    };

    return (
        <>
            <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={() => setIsOpen(true)}>
                <Link2 className="size-4" aria-hidden="true" />
                {isNewLink ? "Make a new link to pay the difference" : `Charge the difference (${quote.amountText})`}
            </button>

            <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
                <DialogContent className="gap-5 rounded-3xl bg-cream p-7 text-teal-dark sm:max-w-md">
                    <DialogTitle className="text-xl leading-snug font-medium">Make a link for {name} to pay the difference?</DialogTitle>
                    <DialogDescription render={<div />} className="space-y-3 text-base leading-relaxed text-teal-dark">
                        <p>
                            Use this when you couldn&apos;t find their membership. They pay{" "}
                            <span className="font-medium">{quote.amountText}</span>, the difference between what they paid and the
                            non-member price ({quote.fullPriceText}), and their registration is then confirmed at the non-member price.
                        </p>
                        <p>
                            The link works for {MEMBERSHIP_FOLLOWUP_HOURS} hours, which is also their deadline. It&apos;s emailed to
                            them straight away with the deadline and the option to join GANZ instead, and you can also copy it from this
                            page. If they join GANZ, approve the membership and the link is closed.
                        </p>
                    </DialogDescription>

                    {error && (
                        <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-900">
                            <p className="font-medium">{error.message}</p>
                            {error.hint && <p className="mt-1">{error.hint}</p>}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-3 pt-1">
                        <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={close} disabled={isCreating}>
                            Cancel
                        </button>
                        <button type="button" className="btn-pill btn-dark" onClick={confirm} disabled={isCreating}>
                            {isCreating && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                            Make the link
                        </button>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};
