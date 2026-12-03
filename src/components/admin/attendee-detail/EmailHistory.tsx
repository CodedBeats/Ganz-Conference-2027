import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { EmailHistoryEntry } from "@/lib/registration/attendeeDetail";
import { DetailSection } from "./DetailList";
import { RetryEmailButton } from "./RetryEmailButton";

const STATUS_CLASS = {
    sent: "bg-teal-light text-teal-dark",
    queued: "bg-gold/40 text-teal-dark",
    failed: "bg-red-100 text-red-900",
} as const satisfies Record<EmailHistoryEntry["status"], string>;

/**
 * Every email sent (or tried) for the registration, newest first (P2-19).
 *
 * @remarks
 * A failed email (or one stuck sending) has a Retry button; the daily retry would get to it
 * anyway, so this is for when someone's waiting on it. `actions` holds the resend buttons (P2-24).
 */
export const EmailHistory = ({ emails, actions }: { emails: EmailHistoryEntry[]; actions?: ReactNode }) => (
    <DetailSection title="Emails" headingId="emails">
        {actions}
        {emails.length === 0 ? (
            <p className="text-sm text-teal-dark/60">No emails have been sent for this registration yet.</p>
        ) : (
            <ul className="space-y-3">
                {emails.map((email) => (
                    <li key={email.id} className="space-y-1 text-sm">
                        <p className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{email.label}</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLASS[email.status])}>{email.statusLabel}</span>
                            {email.isManual && <span className="text-xs text-teal-dark/60">Resent by an admin</span>}
                        </p>
                        <p className="text-teal-dark/60">
                            <time dateTime={email.atIso}>{email.at}</time> · to <span className="break-all">{email.toAddress}</span>
                        </p>
                        {email.status !== "sent" && (
                            <p className="text-teal-dark/70">
                                {email.attempts} {email.attempts === 1 ? "try" : "tries"} so far
                                {email.lastError && ` · last error: ${email.lastError}`}
                            </p>
                        )}
                        {email.canRetry && <RetryEmailButton emailId={email.id} />}
                    </li>
                ))}
            </ul>
        )}
    </DetailSection>
);
