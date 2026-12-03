import type { ReactNode } from "react";
import type { AttendeeAnswers, PrivateAnswers } from "@/lib/registration/attendeeDetail";
import { DetailList, DetailRow, DetailSection } from "./DetailList";

/** Everything the person entered on the form, including the dietary and access answers. */
export const FormAnswers = ({
    answers,
    privateAnswers,
    policy,
    editAction,
}: {
    answers: AttendeeAnswers;
    privateAnswers: PrivateAnswers | null;
    policy: { version: string; acceptedAt: string };
    /** The "Edit name or email" control (P2-24), when the registration can be edited. */
    editAction?: ReactNode;
}) => (
    <DetailSection title="Form answers" headingId="form-answers">
        {editAction}
        <DetailList>
            <DetailRow label="Name">{answers.fullName}</DetailRow>
            <DetailRow label="Pronouns">{answers.pronouns}</DetailRow>
            <DetailRow label="Email">
                <a href={`mailto:${answers.email}`} className="break-all text-teal underline-offset-4 hover:underline">
                    {answers.email}
                </a>
            </DetailRow>
            <DetailRow label="Phone">{answers.phone}</DetailRow>
            <DetailRow label="Connection to Gestalt">{answers.connectionToGestalt}</DetailRow>
            <DetailRow label="Heard about the conference">{answers.heardAbout}</DetailRow>
            <DetailRow label="Terms accepted">
                {policy.acceptedAt} <span className="text-teal-dark/60">(version {policy.version})</span>
            </DetailRow>
        </DetailList>

        <h4 className="mt-5 mb-2 text-sm font-medium">Dietary and access</h4>
        {privateAnswers ? (
            <DetailList>
                <DetailRow label="Dietary requirements">{privateAnswers.dietary.join(", ")}</DetailRow>
                {privateAnswers.dietaryDetails && (
                    <DetailRow label="Dietary details">
                        <span className="whitespace-pre-line">{privateAnswers.dietaryDetails}</span>
                    </DetailRow>
                )}
                <DetailRow label="Access requirements">
                    {privateAnswers.accessRequirements && (
                        <span className="whitespace-pre-line">{privateAnswers.accessRequirements}</span>
                    )}
                </DetailRow>
            </DetailList>
        ) : (
            <p className="text-sm text-teal-dark/60">These answers have been deleted.</p>
        )}
    </DetailSection>
);
