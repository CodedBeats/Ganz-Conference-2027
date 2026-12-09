import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import {
    attendeesHref,
    DEFAULT_ATTENDEE_QUERY,
    parseAttendeeSearchParams,
    REGISTRATION_STATUS_DESCRIPTIONS,
} from "@/lib/registration/attendees";
import { getAwaitingVerificationCount } from "@/lib/registration/attendees.server";
import { REGISTRATION_STATUS_LABELS, REGISTRATION_STATUSES } from "@/lib/registration/status";
import { SUMMARY_PATH } from "@/lib/registration/summary";
import { AttendeeFilters } from "@/components/admin/attendees/AttendeeFilters";
import { AttendeeListSkeleton } from "@/components/admin/attendees/AttendeeListSkeleton";
import { AttendeeResults } from "@/components/admin/attendees/AttendeeResults";
import { StatusBadge, TestBadge } from "@/components/admin/attendees/AttendeeBadges";

export const metadata: Metadata = {
    title: "Attendees",
};

const AttendeesIntro = () => (
    <div className="mb-6 max-w-3xl space-y-3 text-teal-dark/70">
        <p>
            Everyone who has registered through the registration form, one row per attendee. By default this shows the people who
            have paid; choose &ldquo;All, including unpaid&rdquo; to also see people who started the form but didn&apos;t finish
            paying.
        </p>
        <p>
            Members (and people joining GANZ) pay the member price, then wait at{" "}
            <span className="font-medium text-teal-dark">{REGISTRATION_STATUS_LABELS.awaiting_verification}</span> until GANZ
            check their membership. Those rows are highlighted. Click a name to see everything they entered, the details to
            check against GANZ&apos;s membership records, their payment and what has happened so far. Approve the membership
            there once you&apos;ve found it, or, if you can&apos;t, send them a link to pay the difference to the non-member price.
        </p>
        <p>
            Test registrations, made on the staging site with a Stripe test card, are hidden unless you tick &ldquo;Include
            test registrations&rdquo;; they&apos;re marked <TestBadge />. Dietary and access answers aren&apos;t shown in this
            list, only on each attendee&apos;s own page.
        </p>
        <p>
            For the numbers at a glance, the spreadsheet download and copying email addresses, go to{" "}
            <Link href={SUMMARY_PATH} className="font-medium text-teal underline-offset-4 hover:underline">
                Summary
            </Link>
            .
        </p>

        <details className="rounded-2xl bg-teal-pale px-5 py-3">
            <summary className="cursor-pointer font-medium text-teal-dark">What the statuses mean</summary>
            <dl className="mt-3 space-y-2 text-sm">
                {REGISTRATION_STATUSES.map((status) => (
                    <div key={status} className="sm:grid sm:grid-cols-[13rem_1fr] sm:gap-3">
                        <dt className="mb-1 sm:mb-0">
                            <StatusBadge status={status} label={REGISTRATION_STATUS_LABELS[status]} />
                        </dt>
                        <dd>{REGISTRATION_STATUS_DESCRIPTIONS[status]}</dd>
                    </div>
                ))}
            </dl>
        </details>
    </div>
);

const AwaitingVerificationCallout = ({ count }: { count: number | null }) => {
    if (!count) return null;

    return (
        <p role="status" className="mb-6 rounded-2xl bg-gold/40 px-5 py-4 text-sm text-teal-dark">
            <span className="font-medium">
                {count} {count === 1 ? "member is" : "members are"} waiting for a membership check.
            </span>{" "}
            <Link
                href={attendeesHref(DEFAULT_ATTENDEE_QUERY, {
                    status: "awaiting_verification",
                })}
                scroll={false}
                className="font-medium underline underline-offset-4"
            >
                Show {count === 1 ? "them" : "only them"}
            </Link>
        </p>
    );
};

const AttendeesPage = async ({ searchParams }: PageProps<"/admin/attendees">) => {
    // Names and emails: a signed-in non-admin gets a 404 rather than an empty list (RLS also hides every row)
    await requireAdmin();
    const query = parseAttendeeSearchParams(await searchParams);
    const awaitingCount = await getAwaitingVerificationCount();

    return (
        <section id="attendees" className="card scroll-mt-6 md:scroll-mt-28 bg-white">
            <h2 className="mb-5 text-2xl leading-tight font-heading sm:text-3xl">Attendees</h2>
            <AttendeesIntro />
            <AwaitingVerificationCallout count={awaitingCount} />

            <div className="space-y-6">
                <AttendeeFilters query={query} />
                {/* keyed on the query so each filter, sort or page change shows the skeleton while it loads */}
                <Suspense key={attendeesHref(query)} fallback={<AttendeeListSkeleton />}>
                    <AttendeeResults query={query} />
                </Suspense>
            </div>
        </section>
    );
};

export default AttendeesPage;
