"use client";

import { useState, useTransition } from "react";
import { Loader2, PauseCircle, PlayCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { HandledError } from "@/lib/errors";
import { setSalesPaused } from "@/lib/registration/actions";
import { CHECKOUT_SESSION_MINUTES } from "@/lib/registration/config";

interface SalesSwitchProps {
    isPaused: boolean;
}

/**
 * Admin -> Tickets: stop all ticket sales, or turn them back on (P2-15c).
 *
 * @remarks
 * Saved with {@link setSalesPaused}; the database refuses every new registration while sales are
 * paused, so hiding the buttons on the public pages is only the friendly part. Both directions ask
 * for confirmation, since either one changes what every visitor sees straight away.
 */
export const SalesSwitch = ({ isPaused: initialIsPaused }: SalesSwitchProps) => {
    const [isPaused, setIsPaused] = useState(initialIsPaused);
    const [isOpen, setIsOpen] = useState(false);
    const [error, setError] = useState<HandledError | null>(null);
    const [isSaving, startSaving] = useTransition();

    const close = () => {
        if (isSaving) return;
        setError(null);
        setIsOpen(false);
    };

    const confirm = () => {
        startSaving(async () => {
            const result = await setSalesPaused({ paused: !isPaused });
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setIsPaused(!isPaused);
            setError(null);
            setIsOpen(false);
        });
    };

    return (
        <div className="space-y-4">
            <p
                role="status"
                className={cn(
                    "flex items-center gap-3 rounded-2xl px-4 py-3 font-medium",
                    isPaused ? "bg-red-50 text-red-900" : "bg-white text-teal-dark",
                )}
            >
                <span className={cn("size-2.5 rounded-full", isPaused ? "bg-red-600" : "bg-teal")} aria-hidden="true" />
                {isPaused ? "Ticket sales are paused. Nobody can register." : "Ticket sales are on."}
            </p>

            <p className="text-sm text-teal-dark/70">
                Pausing stops every new registration straight away, whatever the places left. The ticket cards and the form
                tell visitors that sales are paused. Turn sales back on here at any time.
            </p>

            <button type="button" className={cn("btn-pill", isPaused ? "btn-dark" : "btn-cream border border-red-700/40 text-red-800")} onClick={() => setIsOpen(true)}>
                {isPaused ? <PlayCircle className="size-4" aria-hidden="true" /> : <PauseCircle className="size-4" aria-hidden="true" />}
                {isPaused ? "Turn ticket sales back on" : "Pause all ticket sales"}
            </button>

            <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
                <DialogContent className="gap-5 rounded-3xl bg-cream p-7 text-teal-dark sm:max-w-md">
                    <DialogTitle className="text-xl leading-snug font-medium">
                        {isPaused ? "Turn ticket sales back on?" : "Pause all ticket sales?"}
                    </DialogTitle>
                    <DialogDescription render={<div />} className="space-y-3 text-base leading-relaxed text-teal-dark">
                        {isPaused ? (
                            <p>People will be able to register again straight away, for any tickets that still have places left.</p>
                        ) : (
                            <>
                                <p>Nobody will be able to start a new registration until you turn sales back on.</p>
                                <p>
                                    Anyone already on the payment page can still finish paying (for up to {CHECKOUT_SESSION_MINUTES}{" "}
                                    minutes), and their place is kept.
                                </p>
                            </>
                        )}
                    </DialogDescription>

                    {error && (
                        <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-900">
                            <p className="font-medium">{error.message}</p>
                            {error.hint && <p className="mt-1">{error.hint}</p>}
                        </div>
                    )}

                    <div className="flex flex-wrap justify-end gap-3 pt-1">
                        <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={close} disabled={isSaving}>
                            Cancel
                        </button>
                        <button type="button" className="btn-pill btn-dark" onClick={confirm} disabled={isSaving}>
                            {isSaving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                            {isPaused ? "Turn sales on" : "Pause sales"}
                        </button>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
};
