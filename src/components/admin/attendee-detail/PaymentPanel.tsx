import type { PaymentSummary, ReviewFlag } from "@/lib/registration/attendeeDetail";
import { DetailList, DetailRow, DetailSection } from "./DetailList";

/** The price, what was paid and refunded, and a link to the payment in Stripe. */
export const PaymentPanel = ({ payment, reviewFlags }: { payment: PaymentSummary; reviewFlags: ReviewFlag[] }) => (
    <DetailSection title="Payment" headingId="payment">
        <DetailList>
            <DetailRow label="Price">{payment.priceText}</DetailRow>
            <DetailRow label="Paid">
                {payment.amountPaidText}
                {payment.paidAt && payment.paidAtIso && (
                    <span className="text-teal-dark/60">
                        {" "}
                        on <time dateTime={payment.paidAtIso}>{payment.paidAt}</time>
                    </span>
                )}
            </DetailRow>
            {payment.refundedText && (
                <DetailRow label="Refunded">
                    {payment.refundedText}
                    {payment.refundedAt && <span className="text-teal-dark/60"> on {payment.refundedAt}</span>}
                </DetailRow>
            )}
            {payment.paymentIntentId && payment.stripeUrl && (
                <DetailRow label="Stripe payment">
                    <a
                        href={payment.stripeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-xs break-all text-teal underline-offset-4 hover:underline"
                    >
                        {payment.paymentIntentId}
                        <span className="sr-only"> (opens the Stripe dashboard in a new tab)</span>
                    </a>
                </DetailRow>
            )}
            {payment.receiptNumbers.length > 0 && (
                <DetailRow label={payment.receiptNumbers.length === 1 ? "GANZ receipt" : "GANZ receipts"}>
                    <span className="font-mono text-xs">{payment.receiptNumbers.join(", ")}</span>
                </DetailRow>
            )}
        </DetailList>

        {reviewFlags.length > 0 && (
            <div role="status" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-900">
                <p className="mb-1 font-medium">Stripe reported something that needs checking</p>
                <ul className="list-disc space-y-1 pl-5">
                    {reviewFlags.map((flag) => (
                        <li key={flag.eventId}>
                            {flag.message} <span className="text-red-900/70">({flag.at})</span>
                        </li>
                    ))}
                </ul>
            </div>
        )}
    </DetailSection>
);
