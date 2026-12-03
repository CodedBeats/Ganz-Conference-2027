"use client";

import { useState, useTransition } from "react";
import { Loader2, RotateCw } from "lucide-react";
import type { HandledError } from "@/lib/errors";
import { retryRegistrationEmail } from "@/lib/registration/adminActions";

type Outcome = { kind: "idle" } | { kind: "sent" } | { kind: "still_failed" } | { kind: "error"; error: HandledError };

/**
 * Retries one email now (P2-19).
 *
 * @remarks
 * The server action revalidates the page, so the row's status updates by itself; the note here
 * covers the moment in between and says when it still couldn't be sent.
 */
export const RetryEmailButton = ({ emailId }: { emailId: string }) => {
    const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
    const [isRetrying, startRetrying] = useTransition();

    const retry = () => {
        startRetrying(async () => {
            const result = await retryRegistrationEmail({ emailId });
            if (!result.ok) {
                setOutcome({ kind: "error", error: result.error });
                return;
            }
            setOutcome(result.status === "sent" ? { kind: "sent" } : { kind: "still_failed" });
        });
    };

    return (
        <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="button" onClick={retry} disabled={isRetrying} className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                {isRetrying ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <RotateCw className="size-4" aria-hidden="true" />}
                Retry now
            </button>
            {outcome.kind === "sent" && (
                <p role="status" className="text-teal-dark">
                    Sent.
                </p>
            )}
            {outcome.kind === "still_failed" && (
                <p role="status" className="text-red-800">
                    It still couldn&apos;t be sent. It&apos;s tried again automatically once a day.
                </p>
            )}
            {outcome.kind === "error" && (
                <div role="alert" className="text-red-800">
                    <p className="font-medium">{outcome.error.message}</p>
                    {outcome.error.hint && <p>{outcome.error.hint}</p>}
                </div>
            )}
        </div>
    );
};
