import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { ATTENDEES_PATH } from "@/lib/registration/attendees";
import { REGISTRATION_STATUS_LABELS } from "@/lib/registration/status";
import { parseSummarySearchParams } from "@/lib/registration/summary";
import { getAttendeeSummary } from "@/lib/registration/summary.server";
import { SummaryCards } from "@/components/admin/summary/SummaryCards";
import { SummaryExport } from "@/components/admin/summary/SummaryExport";
import { TestToggle } from "@/components/admin/summary/TestToggle";

export const metadata: Metadata = {
    title: "Summary",
};

const CARD_TITLE = "mb-5 text-2xl leading-tight font-heading sm:text-3xl";

const COMING_LABELS = [
    REGISTRATION_STATUS_LABELS.confirmed,
    REGISTRATION_STATUS_LABELS.awaiting_verification,
    REGISTRATION_STATUS_LABELS.approved,
].join(", ");

/**
 * The main numbers at a glance, and the attendee exports (P2-24d).
 *
 * @remarks
 * Counts come from the `attendee_summary` SQL function, which checks the admin itself. The test
 * toggle lives in the URL (`?test=exclude`) and applies to the counts and the exports alike.
 */
const SummaryPage = async ({ searchParams }: PageProps<"/admin/summary">) => {
    await requireAdmin();
    const query = parseSummarySearchParams(await searchParams);
    const result = await getAttendeeSummary(query.includeTest);

    return (
        <div className="space-y-6">
            <section id="numbers" className="card scroll-mt-28 bg-white">
                <h2 className={CARD_TITLE}>Summary</h2>
                <div className="mb-6 max-w-3xl space-y-3 text-teal-dark/70">
                    <p>
                        The people who are coming: everyone who has paid and hasn&apos;t been refunded or cancelled ({COMING_LABELS}).
                        People who didn&apos;t finish paying aren&apos;t counted. Access requirements and typed-in dietary details
                        aren&apos;t counted either; they&apos;re on each attendee&apos;s own page in the{" "}
                        <Link href={ATTENDEES_PATH} className="font-medium text-teal underline-offset-4 hover:underline">
                            attendee list
                        </Link>
                        .
                    </p>
                    <p>
                        Test registrations (paid with a Stripe test card while you preview the site) are included until you choose
                        &ldquo;Real registrations only&rdquo;. They&apos;re deleted when registration opens.
                    </p>
                </div>

                <div className="mb-6">
                    <TestToggle query={query} />
                </div>

                {result.ok ? (
                    <SummaryCards summary={result.summary} />
                ) : (
                    <p role="alert" className="rounded-2xl bg-teal-pale px-5 py-4 text-teal-dark">
                        The numbers couldn&apos;t be loaded. Refresh the page to try again.
                    </p>
                )}
            </section>

            <section id="export" className="card scroll-mt-28 bg-white">
                <h2 className={CARD_TITLE}>Export</h2>
                <p className="mb-4 max-w-3xl text-teal-dark/70">
                    Download a spreadsheet of the people who are coming, sorted by name (for the register and name badges), or copy
                    their email addresses one per line (for MailChimp). There&apos;s one list per ticket, plus everyone together. The
                    spreadsheet has each person&apos;s name, email, ticket, member or non-member, price tier, status, amount paid,
                    the date they registered, and whether it&apos;s a test registration.
                </p>
                <SummaryExport includeTest={query.includeTest} />
            </section>
        </div>
    );
};

export default SummaryPage;
