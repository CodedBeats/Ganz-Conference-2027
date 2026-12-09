import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { siteOrigin } from "@/lib/registration/checkout";
import { EMAIL_RECIPIENT, EMAIL_TEMPLATE_LABELS, type EmailTemplate } from "@/lib/registration/emails";
import { DIFFERENCE_RECEIPT_PREVIEW, EMAIL_PREVIEW_ORDER, emailPreviewContent } from "@/lib/registration/emailTemplates/previews";
import { renderEmail, type EmailContent } from "@/lib/registration/emailTemplates/templates";

export const metadata: Metadata = {
    title: "Emails",
};

// What sets each email off, in GANZ's words
const WHEN_SENT = {
    non_member_confirmation: "When a non-member pays (or a member pays the difference to the non-member price).",
    member_payment_received: "When a member (or someone joining GANZ) pays at the member price.",
    membership_approved: "When you approve a membership.",
    membership_difference_requested: "When you click “Charge the difference” for a membership you couldn’t find.",
    membership_not_verified: "When you reject a membership. Any reason you write is included.",
    refund_processed: "When a payment is refunded in full (except a rejected membership, which already got the email above).",
    admin_new_registration_alert: "To GANZ, whenever someone registers and pays.",
    payment_receipt: "With every registration payment, members included (alongside Stripe’s own receipt).",
} as const satisfies Record<EmailTemplate, string>;

interface Preview {
    id: string;
    label: string;
    whenSent: string;
    content: EmailContent;
}

function previews(): Preview[] {
    const content = emailPreviewContent();
    return EMAIL_PREVIEW_ORDER.flatMap((template): Preview[] => {
        const preview = { id: template, label: EMAIL_TEMPLATE_LABELS[template], whenSent: WHEN_SENT[template], content: content[template] };
        if (template !== "payment_receipt") return [preview];
        return [
            preview,
            {
                id: "payment_receipt_difference",
                label: `${EMAIL_TEMPLATE_LABELS.payment_receipt} for a paid difference`,
                whenSent: "When a member whose membership you couldn’t find pays the difference. It covers that payment only.",
                content: DIFFERENCE_RECEIPT_PREVIEW,
            },
        ];
    });
}

/**
 * Every registration email with sample details, so GANZ can review the wording and look (P2-19,
 * P2-19b).
 *
 * @remarks
 * Rendered by the same code that sends them. The previews sit in sandboxed iframes, so their styles
 * don't mix with the dashboard's and their links don't navigate.
 */
const EmailsPage = async () => {
    await requireAdmin();
    const origin = siteOrigin(process.env);

    return (
        <section id="emails" className="card scroll-mt-6 md:scroll-mt-28 bg-white">
            <h2 className="mb-5 text-2xl leading-tight font-heading sm:text-3xl">Emails</h2>
            <div className="mb-8 max-w-3xl space-y-3 text-teal-dark/70">
                <p>
                    These are the emails the site sends, shown with made-up details. Each one goes out automatically, once, when the
                    registration reaches that point. You can see every email sent to a person on their attendee page.
                </p>
                <p>
                    Emails about test registrations (made on the staging site with a Stripe test card) have &ldquo;[TEST]&rdquo; at the start of the subject
                    and a banner at the top. Stripe also sends its own payment receipt for real payments.
                </p>
            </div>

            <div className="space-y-12">
                {previews().map(({ id, label, whenSent, content }) => {
                    const email = renderEmail(content, origin);
                    return (
                        <article key={id} id={`email-${id}`} className="scroll-mt-6 md:scroll-mt-28 space-y-3">
                            <h3 className="text-xl leading-tight font-heading">{label}</h3>
                            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
                                <dt className="text-teal-dark/60">Sent</dt>
                                <dd>{whenSent}</dd>
                                <dt className="text-teal-dark/60">To</dt>
                                <dd>{EMAIL_RECIPIENT[content.template] === "admin" ? "GANZ (the alert inboxes)" : "The attendee"}</dd>
                                <dt className="text-teal-dark/60">Subject</dt>
                                <dd className="font-medium">{email.subject}</dd>
                            </dl>
                            <iframe
                                title={`Preview: ${label}`}
                                srcDoc={email.html}
                                sandbox=""
                                className="h-[56rem] w-full rounded-2xl border border-teal-dark/10 bg-cream"
                            />
                            <details className="rounded-2xl bg-teal-pale px-5 py-3 text-sm">
                                <summary className="cursor-pointer font-medium">Plain-text version</summary>
                                <pre className="mt-3 font-sans whitespace-pre-wrap">{email.text}</pre>
                            </details>
                        </article>
                    );
                })}
            </div>
        </section>
    );
};

export default EmailsPage;
