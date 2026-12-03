import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { ATTENDEES_PATH } from "@/lib/registration/attendees";
import { canEditAttendee, resendableStatusEmails } from "@/lib/registration/adminActions.shared";
import { getAttendeeDetail } from "@/lib/registration/attendeeDetail.server";
import { EMAIL_TEMPLATE_LABELS } from "@/lib/registration/emails";
import { AttendeeDetailView } from "@/components/admin/attendee-detail/AttendeeDetailView";
import { EditAttendeeButton } from "@/components/admin/attendee-detail/EditAttendeeButton";
import { RegistrationActions } from "@/components/admin/attendee-detail/RegistrationActions";
import { ResendEmailButtons } from "@/components/admin/attendee-detail/ResendEmailButtons";

// Generic on purpose: the attendee's name would otherwise end up in browser history and tab titles
export const metadata: Metadata = {
    title: "Attendee",
};

const AttendeePage = async ({ params }: PageProps<"/admin/attendees/[id]">) => {
    // Private details are on this page: a signed-in non-admin gets a 404 (RLS also hides every row)
    await requireAdmin();
    const { id } = await params;
    const result = await getAttendeeDetail(id);

    if (!result.ok && result.reason === "not_found") notFound();

    if (!result.ok) {
        return (
            <section className="card bg-white">
                <p role="alert" className="rounded-2xl bg-teal-light px-5 py-4 text-teal-dark">
                    This registration couldn&apos;t be loaded. Refresh the page to try again - if it keeps happening, sign out and
                    back in.
                </p>
                <Link href={ATTENDEES_PATH} className="mt-4 inline-block text-sm font-medium text-teal underline-offset-4 hover:underline">
                    ← All attendees
                </Link>
            </section>
        );
    }

    const { detail } = result;
    return (
        <AttendeeDetailView
            detail={detail}
            timeline={result.timeline}
            reviewFlags={result.reviewFlags}
            emails={result.emails}
            editAttendee={
                canEditAttendee(detail.status) && (
                    <EditAttendeeButton registrationId={detail.id} fullName={detail.answers.fullName} email={detail.answers.email} />
                )
            }
            emailActions={
                <ResendEmailButtons
                    registrationId={detail.id}
                    statusEmailLabels={resendableStatusEmails(detail.status).map((template) => EMAIL_TEMPLATE_LABELS[template])}
                    hasReceipt={detail.payment.receiptNumbers.length > 0}
                />
            }
            actions={
                <RegistrationActions
                    registrationId={detail.id}
                    name={detail.name}
                    status={detail.status}
                    membershipCheck={detail.membershipCheck}
                    difference={result.difference}
                    refundText={detail.payment.amountPaidText}
                />
            }
        />
    );
};

export default AttendeePage;
