"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DifferenceLink } from "@/lib/registration/difference";

/**
 * The open "pay the difference" link (emailed to the person, and here to copy) and the deadline,
 * plus earlier links.
 *
 * @remarks
 * The deadline is the link's expiry. Once it has passed, Stripe expires the session and the row is
 * marked expired by the webhook; until that lands the link is shown as past its deadline, without
 * the URL.
 */
export const DifferenceLinks = ({ links }: { links: DifferenceLink[] }) => {
    if (links.length === 0) return null;
    const [latest, ...earlier] = links;

    return (
        <div className="space-y-3 text-sm">
            <LatestLink link={latest} />
            {earlier.length > 0 && (
                <details>
                    <summary className="cursor-pointer text-teal-dark/70">Earlier links ({earlier.length})</summary>
                    <ul className="mt-2 space-y-1 text-teal-dark/70">
                        {earlier.map((link) => (
                            <li key={link.id}>
                                {link.amountText}, sent {link.sentAt}: {link.statusLabel.toLowerCase()}
                                {link.paidAt && ` ${link.paidAt}`}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
};

const LatestLink = ({ link }: { link: DifferenceLink }) => {
    if (link.status === "paid") {
        return (
            <p className="rounded-2xl bg-teal-light px-4 py-3">
                Paid the difference ({link.amountText}) on {link.paidAt}.
            </p>
        );
    }

    if (link.status === "expired" || link.isPastDeadline) {
        return (
            <p className="rounded-2xl bg-gold/40 px-4 py-3">
                The link to pay the difference ({link.amountText}) {link.status === "expired" ? "expired" : "passed its deadline"} on{" "}
                <time dateTime={link.expiresAtIso}>{link.expiresAt}</time> without being paid. If they haven&apos;t joined GANZ either,
                the registration can be refunded.
            </p>
        );
    }

    return (
        <div className="space-y-2 rounded-2xl bg-gold/25 px-4 py-3">
            <p>
                <span className="font-medium">Waiting for them to pay the difference ({link.amountText}).</span> Deadline:{" "}
                <time dateTime={link.expiresAtIso} className="font-medium">
                    {link.expiresAt}
                </time>
                .
            </p>
            {link.url && <CopyLink url={link.url} />}
            <p className="text-teal-dark/70">If they join GANZ instead, approve the membership and the link is closed.</p>
        </div>
    );
};

const CopyLink = ({ url }: { url: string }) => {
    const [isCopied, setIsCopied] = useState(false);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setIsCopied(true);
        } catch {
            // Clipboard blocked (e.g. not a secure context): the link is selectable below
            setIsCopied(false);
        }
    };

    return (
        <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-3 py-2 text-xs select-all" title={url}>
                {url}
            </code>
            <button type="button" onClick={copy} className={cn("btn-pill btn-dark", isCopied && "bg-teal")}>
                {isCopied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                {isCopied ? "Copied" : "Copy link"}
            </button>
        </div>
    );
};
