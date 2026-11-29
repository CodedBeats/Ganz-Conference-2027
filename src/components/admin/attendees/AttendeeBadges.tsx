import { cn } from "@/lib/utils";
import type { RegistrationStatus } from "@/lib/registration/status";

const BADGE = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

/** Attending reads teal, the one that needs GANZ reads gold, everything else is muted. */
const STATUS_TONE = {
    pending_payment: "bg-teal-dark/5 text-teal-dark/60",
    confirmed: "bg-teal-light text-teal-dark",
    awaiting_verification: "bg-gold text-teal-dark",
    approved: "bg-teal-light text-teal-dark",
    rejected: "bg-red-100 text-red-800",
    refunded: "bg-teal-dark/10 text-teal-dark/70",
    abandoned: "bg-teal-dark/5 text-teal-dark/60",
    cancelled: "bg-teal-dark/10 text-teal-dark/70",
} as const satisfies Record<RegistrationStatus, string>;

export const StatusBadge = ({ status, label }: { status: RegistrationStatus; label: string }) => (
    <span className={cn(BADGE, STATUS_TONE[status])}>{label}</span>
);

/** Marks a registration paid with a Stripe test card during GANZ's preview. */
export const TestBadge = () => (
    <span
        title="Paid with a Stripe test card during the preview. Deleted when registration opens."
        className={cn(BADGE, "border border-dashed border-teal-dark/40 tracking-[0.1em] text-teal-dark/70")}
    >
        TEST
    </span>
);
