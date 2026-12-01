import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { CmsPage } from "@/components/cms/CmsPage";
import { SectionTag } from "@/components/shared/SectionTag";
import { getPageContent } from "@/lib/content/getPageContent";
import { getRegisterCta, sectionHref } from "@/lib/content/site";
import { formatCents, toCents } from "@/lib/registration/money";
import { AUDIENCE_LABELS, PRICE_TIER_LABELS, TICKET_OPTION_LABELS } from "@/lib/registration/options";
import {
    refreshesItself,
    RETURN_PAGE_COPY,
    TEST_REGISTRATION_NOTE,
    toReturnPageState,
    type ReturnPage,
    type ReturnPageAction,
    type ReturnPageRegistration,
} from "@/lib/registration/returnPage";
import { getReturnPageRegistration } from "@/lib/registration/returnPage.server";
import { PaymentStatusRefresher } from "./PaymentStatusRefresher";

interface ReturnPageViewProps {
    page: ReturnPage;
    /** From `parsePublicRef`; `null` shows "not found". */
    publicRef: string | null;
    /** Came back from a "pay the difference" link (`isDifferenceReturn`). */
    isDifference?: boolean;
}

/**
 * The page people land on after Stripe Checkout, for both the success and the cancel URL.
 *
 * @remarks
 * Shows what the database says about the registration (`toReturnPageState`), not what the URL
 * claims. While a payment is being confirmed it refreshes itself until the webhook has landed.
 * Only the ticket, membership price and amount are shown - no personal details.
 */
export const ReturnPageView = async ({ page, publicRef, isDifference = false }: ReturnPageViewProps) => {
    const [content, lookup] = await Promise.all([getPageContent(), getReturnPageRegistration(publicRef)]);
    const state = toReturnPageState(lookup, page, new Date(), { isDifference });
    const copy = RETURN_PAGE_COPY[state];
    const registration = lookup.kind === "found" ? lookup.registration : null;

    return (
        <CmsPage>
            <Navbar registerCta={getRegisterCta(content.registrations)} />
            <main className="section-block container-site flex-1">
                <div className="mx-auto max-w-2xl">
                    <SectionTag>{copy.eyebrow}</SectionTag>
                    <h1 className="section-heading mb-6">{copy.heading}</h1>

                    {registration && !registration.livemode && (
                        <p className="mb-6 rounded-2xl bg-gold/40 px-5 py-3 text-sm font-medium text-teal-dark">{TEST_REGISTRATION_NOTE}</p>
                    )}

                    <div className="space-y-4 text-lg leading-relaxed text-teal-dark/80">
                        {copy.paragraphs.map((paragraph) => (
                            <p key={paragraph}>{paragraph}</p>
                        ))}
                    </div>

                    {refreshesItself(state) && (
                        <div className="mt-8">
                            <PaymentStatusRefresher />
                        </div>
                    )}

                    {copy.showsSummary && registration && <RegistrationSummary registration={registration} />}

                    {copy.actions.length > 0 && (
                        <div className="mt-10 flex flex-col gap-4 sm:flex-row">
                            {copy.actions.map((action) => (
                                <ActionLink key={action} action={action} />
                            ))}
                        </div>
                    )}
                </div>
            </main>
            <Footer section={content.footer} />
        </CmsPage>
    );
};

const RegistrationSummary = ({ registration }: { registration: ReturnPageRegistration }) => (
    <section aria-label="Your registration" className="card mt-10 bg-teal-dark text-cream">
        <h2 className="mb-5 text-2xl leading-tight font-heading">Your registration</h2>
        <dl className="space-y-3 text-base">
            <SummaryRow label="Option" value={TICKET_OPTION_LABELS[registration.ticketOption]} />
            <SummaryRow label="Membership" value={AUDIENCE_LABELS[registration.audience]} />
            <SummaryRow label="Pricing" value={PRICE_TIER_LABELS[registration.tier]} />
            <div className="flex items-baseline justify-between gap-4 border-t border-cream/15 pt-3">
                <dt className="text-cream/70">Total</dt>
                <dd className="text-2xl font-bold text-gold">{formatCents(toCents(registration.priceCents))}</dd>
            </div>
        </dl>
    </section>
);

const SummaryRow = ({ label, value }: { label: string; value: string }) => (
    <div className="flex items-baseline justify-between gap-4">
        <dt className="text-cream/70">{label}</dt>
        <dd className="text-right font-medium">{value}</dd>
    </div>
);

const ActionLink = ({ action }: { action: ReturnPageAction }) => {
    switch (action) {
        case "try_again":
            return (
                <Link href="/register" className="btn-pill btn-gold">
                    Try again
                </Link>
            );
        case "contact":
            return (
                <a href={sectionHref("contact")} className="btn-pill btn-dark">
                    Contact us
                </a>
            );
        case "home":
            return (
                <Link href="/" className="btn-pill btn-dark">
                    Back to the conference site
                </Link>
            );
    }
};
