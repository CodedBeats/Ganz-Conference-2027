import type { ReactNode } from "react";
import Link from "next/link";
import { ATTENDEES_PATH } from "@/lib/registration/attendees";
import type { AttendeeDetail, EmailHistoryEntry, ReviewFlag, TimelineEntry } from "@/lib/registration/attendeeDetail";
import { StatusBadge, TestBadge } from "@/components/admin/attendees/AttendeeBadges";
import { AttendeeActions } from "./AttendeeActions";
import { EmailHistory } from "./EmailHistory";
import { FormAnswers } from "./FormAnswers";
import { MembershipCheckPanel } from "./MembershipCheckPanel";
import { PaymentPanel } from "./PaymentPanel";
import { StatusTimeline } from "./StatusTimeline";

interface AttendeeDetailViewProps {
    detail: AttendeeDetail;
    timeline: TimelineEntry[];
    reviewFlags: ReviewFlag[];
    /** Every email sent or tried for the registration, newest first. */
    emails?: EmailHistoryEntry[];
    /** The action buttons that apply to the current status. */
    actions?: ReactNode;
    /** The resend buttons, shown in the Emails section (P2-24). */
    emailActions?: ReactNode;
    /** The "Edit name or email" control, shown in the form answers (P2-24). */
    editAttendee?: ReactNode;
}

/**
 * One registration: who, what they bought, the membership check, payment, answers and history.
 *
 * @remarks
 * Split from the page so it can be tested without a database. The membership check and the
 * actions come first, since checking and acting on a member is what GANZ open this page for.
 */
export const AttendeeDetailView = ({ detail, timeline, reviewFlags, emails = [], actions, emailActions, editAttendee }: AttendeeDetailViewProps) => (
    <section className="card bg-white">
        <Link href={ATTENDEES_PATH} className="mb-4 inline-block text-sm font-medium text-teal underline-offset-4 hover:underline">
            ← All attendees
        </Link>

        <header className="mb-6 space-y-2">
            <h2 className="flex flex-wrap items-center gap-3 text-2xl leading-tight font-heading sm:text-3xl">
                {detail.name}
                {detail.isTest && <TestBadge />}
            </h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-teal-dark/70">
                <StatusBadge status={detail.status} label={detail.statusLabel} />
                <span>{detail.ticketLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{detail.membershipLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{detail.tierLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                    Registered <time dateTime={detail.registeredAtIso}>{detail.registeredAt}</time>
                </span>
            </p>
            <p className="max-w-3xl text-sm text-teal-dark/70">
                {detail.statusDescription}
                {detail.membershipDecidedAt && ` Membership decided ${detail.membershipDecidedAt}.`}
                {detail.cancelledAt && ` Cancelled ${detail.cancelledAt}.`}
                {detail.convertedAt && ` Paid the difference and became a non-member registration ${detail.convertedAt}.`}
            </p>
        </header>

        <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-5">
                {detail.membershipCheck && <MembershipCheckPanel check={detail.membershipCheck} />}
                <AttendeeActions>{actions}</AttendeeActions>
                <PaymentPanel payment={detail.payment} reviewFlags={reviewFlags} />
                <EmailHistory emails={emails} actions={emailActions} />
                <StatusTimeline entries={timeline} />
            </div>
            <FormAnswers answers={detail.answers} privateAnswers={detail.privateAnswers} policy={detail.policy} editAction={editAttendee} />
        </div>

        <p className="mt-6 text-xs text-teal-dark/50">
            Reference <span className="font-mono">{detail.publicRef}</span>
        </p>
    </section>
);
