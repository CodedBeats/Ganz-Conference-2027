import { cn } from "@/lib/utils";
import type { MembershipCheck } from "@/lib/registration/attendeeDetail";
import { DetailSection } from "./DetailList";

/**
 * The details GANZ check against their membership records: what the person used to join GANZ,
 * next to what they registered with.
 *
 * @remarks
 * A difference isn't a problem in itself (people often join with a work email), so it's only
 * pointed out, not flagged as an error.
 */
export const MembershipCheckPanel = ({ check }: { check: MembershipCheck }) => {
    const hasDifference = check.isNameDifferent || check.isEmailDifferent;

    return (
        <DetailSection title="Membership check" headingId="membership-check" className="bg-gold/15">
            <p className="mb-4 text-sm text-teal-dark/70">
                {check.choiceLabel}. Look these up in GANZ&apos;s membership records.
            </p>

            <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                    <thead className="text-teal-dark/60">
                        <tr>
                            <th scope="col" className="pr-4 pb-2 font-normal">
                                <span className="sr-only">Detail</span>
                            </th>
                            <th scope="col" className="pr-4 pb-2 font-medium text-teal-dark">
                                Used to join GANZ
                            </th>
                            <th scope="col" className="pb-2 font-normal">
                                On the registration
                            </th>
                        </tr>
                    </thead>
                    <tbody className="align-top">
                        <CheckRow label="Name" membership={check.membershipName} registration={check.registrationName} isDifferent={check.isNameDifferent} />
                        <CheckRow label="Email" membership={check.membershipEmail} registration={check.registrationEmail} isDifferent={check.isEmailDifferent} />
                    </tbody>
                </table>
            </div>

            {hasDifference && (
                <p className="mt-3 text-sm text-teal-dark/70">
                    The highlighted details differ from the registration. That&apos;s often fine (for example a work email), but
                    search the membership records for both.
                </p>
            )}
        </DetailSection>
    );
};

interface CheckRowProps {
    label: string;
    membership: string;
    registration: string;
    isDifferent: boolean;
}

const CheckRow = ({ label, membership, registration, isDifferent }: CheckRowProps) => (
    <tr>
        <th scope="row" className="py-1 pr-4 font-normal text-teal-dark/60">
            {label}
        </th>
        <td className="py-1 pr-4 font-medium break-all select-all">
            <span className={cn(isDifferent && "rounded bg-gold px-1")}>{membership}</span>
            {isDifferent && <span className="sr-only"> (differs from the registration)</span>}
        </td>
        <td className="py-1 break-all text-teal-dark/70">{registration}</td>
    </tr>
);
