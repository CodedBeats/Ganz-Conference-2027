"use client";

import { useState, useTransition } from "react";
import { Loader2, Send } from "lucide-react";
import type { HandledError } from "@/lib/errors";
import { resendReceipts, resendStatusEmail } from "@/lib/registration/adminActions";
import type { ResendResult } from "@/lib/registration/adminActions.shared";

interface ResendEmailButtonsProps {
    registrationId: string;
    /** Labels of the emails "Resend" sends for the current status; empty hides the button. */
    statusEmailLabels: string[];
    /** Whether there's a GANZ receipt to resend (the registration has been paid). */
    hasReceipt: boolean;
}

type Outcome = { kind: "idle" } | { kind: "done"; message: string; isProblem: boolean } | { kind: "error"; error: HandledError };

function toOutcome(result: ResendResult): Outcome {
    if (!result.ok) return { kind: "error", error: result.error };
    if (result.failed === 0) return { kind: "done", message: "Sent to their current email address.", isProblem: false };
    return {
        kind: "done",
        message: `${result.sent} sent, ${result.failed} couldn't be sent. ${result.failed === 1 ? "It's" : "They're"} listed below with a Retry button.`,
        isProblem: true,
    };
}

/**
 * Resend the status email or the receipt (P2-24), e.g. after a transfer, or when someone says it
 * never arrived. Each resend is a new email, logged with who asked, so it shows in the list below.
 */
export const ResendEmailButtons = ({ registrationId, statusEmailLabels, hasReceipt }: ResendEmailButtonsProps) => {
    const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
    const [pending, setPending] = useState<"status" | "receipt" | null>(null);
    const [isResending, startResending] = useTransition();

    if (statusEmailLabels.length === 0 && !hasReceipt) return null;

    const resend = (which: "status" | "receipt") => {
        setPending(which);
        startResending(async () => {
            const action = which === "status" ? resendStatusEmail : resendReceipts;
            setOutcome(toOutcome(await action({ registrationId })));
            setPending(null);
        });
    };

    const icon = (which: "status" | "receipt") =>
        pending === which && isResending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />;

    return (
        <div className="mb-4 space-y-2">
            <div className="flex flex-wrap gap-3">
                {statusEmailLabels.length > 0 && (
                    <button type="button" onClick={() => resend("status")} disabled={isResending} className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                        {icon("status")}
                        Resend &ldquo;{statusEmailLabels.join("” and “")}&rdquo;
                    </button>
                )}
                {hasReceipt && (
                    <button type="button" onClick={() => resend("receipt")} disabled={isResending} className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                        {icon("receipt")}
                        Resend tax receipt
                    </button>
                )}
            </div>
            {outcome.kind === "done" && (
                <p role="status" className={outcome.isProblem ? "text-sm text-red-800" : "text-sm text-teal-dark"}>
                    {outcome.message}
                </p>
            )}
            {outcome.kind === "error" && (
                <div role="alert" className="text-sm text-red-800">
                    <p className="font-medium">{outcome.error.message}</p>
                    {outcome.error.hint && <p>{outcome.error.hint}</p>}
                </div>
            )}
        </div>
    );
};
