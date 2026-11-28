"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RETURN_PAGE_REFRESH } from "@/lib/registration/returnPage";

export interface PaymentStatusRefresherProps {
    /** Defaults to {@link RETURN_PAGE_REFRESH}; tests pass shorter ones. */
    intervalMs?: number;
    maxWaitMs?: number;
}

/**
 * Re-renders the page from the server every few seconds while a payment is being confirmed.
 *
 * @remarks
 * Stripe's webhook can land a few seconds after the person is redirected back. `router.refresh()`
 * fetches the page again, so the status always comes from the database. When it changes, the page
 * stops rendering this component and the timer goes with it. After `maxWaitMs` it stops and says
 * so, rather than polling forever. The effect is deliberate: it keeps in step with time, which
 * nothing else in the page can do.
 */
export const PaymentStatusRefresher = ({
    intervalMs = RETURN_PAGE_REFRESH.intervalMs,
    maxWaitMs = RETURN_PAGE_REFRESH.maxWaitMs,
}: PaymentStatusRefresherProps) => {
    const router = useRouter();
    const [hasTimedOut, setHasTimedOut] = useState(false);

    useEffect(() => {
        const startedAt = Date.now();
        const timer = setInterval(() => {
            if (Date.now() - startedAt >= maxWaitMs) {
                clearInterval(timer);
                setHasTimedOut(true);
                return;
            }
            router.refresh();
        }, intervalMs);
        return () => clearInterval(timer);
    }, [router, intervalMs, maxWaitMs]);

    return (
        <p role="status" aria-live="polite" className="flex items-start gap-3 rounded-2xl bg-teal-pale px-5 py-4 text-base text-teal-dark">
            {!hasTimedOut && <span aria-hidden className="mt-2 size-2.5 shrink-0 animate-pulse rounded-full bg-teal" />}
            <span>{hasTimedOut ? RETURN_PAGE_REFRESH.timedOut : RETURN_PAGE_REFRESH.checking}</span>
        </p>
    );
};
