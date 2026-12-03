"use client";

import { useId, useState, useTransition } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { HandledError } from "@/lib/errors";
import { updateAttendeeDetails } from "@/lib/registration/adminActions";
import { AUDIT_NOTE_MAX_LENGTH } from "@/lib/registration/adminActions.shared";
import { FIELD_LIMITS } from "@/lib/registration/schema";

interface EditAttendeeButtonProps {
    registrationId: string;
    fullName: string;
    email: string;
}

const INPUT_CLASS = "w-full rounded-2xl border border-teal-dark/20 bg-white px-4 py-2 text-sm";

/**
 * "Edit name or email": a ticket transfer, or a correction (P2-24).
 *
 * @remarks
 * Only the attendee's name and email change, never the payment; the dialog says so, since that's
 * the part that's easy to assume otherwise. The server re-checks everything (`update_attendee_details`)
 * and records the change in the history. The fields start from the current details each time the
 * dialog opens.
 */
export const EditAttendeeButton = ({ registrationId, fullName, email }: EditAttendeeButtonProps) => {
    const [isOpen, setIsOpen] = useState(false);
    const [values, setValues] = useState({ fullName, email, note: "" });
    const [error, setError] = useState<HandledError | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [isSaving, startSaving] = useTransition();
    const ids = { name: useId(), email: useId(), note: useId() };

    const open = () => {
        setValues({ fullName, email, note: "" });
        setError(null);
        setNotice(null);
        setIsOpen(true);
    };

    const close = () => {
        if (isSaving) return;
        setIsOpen(false);
    };

    const save = () => {
        startSaving(async () => {
            const result = await updateAttendeeDetails({ registrationId, ...values });
            if (!result.ok) {
                setError(result.error);
                return;
            }
            setIsOpen(false);
            setNotice(
                result.applied
                    ? "Saved. To send them their confirmation, use “Resend” in the Emails section."
                    : "Nothing had changed.",
            );
        });
    };

    return (
        <div className="mb-4 flex flex-wrap items-center gap-3">
            <button type="button" onClick={open} className="btn-pill btn-cream border border-teal-dark/20 text-sm">
                <Pencil className="size-4" aria-hidden="true" />
                Edit name or email
            </button>
            {notice && (
                <p role="status" className="text-sm text-teal-dark">
                    {notice}
                </p>
            )}

            <Dialog open={isOpen} onOpenChange={(next) => !next && close()}>
                <DialogContent className="gap-5 rounded-3xl bg-cream p-7 text-teal-dark sm:max-w-md">
                    <DialogTitle className="text-xl leading-snug font-medium">Edit the attendee</DialogTitle>
                    <DialogDescription render={<div />} className="space-y-3 text-base leading-relaxed text-teal-dark">
                        <p>
                            Use this to transfer the ticket to someone else (when they&apos;ve asked in writing) or to fix a typo.
                        </p>
                        <p className="rounded-2xl bg-white px-4 py-3 text-sm">
                            This only changes who the ticket is for. The payment, the price, Stripe&apos;s receipt and the membership
                            details you checked all stay as they are. The old and new details, and your note, are kept in the history.
                        </p>
                    </DialogDescription>

                    <form
                        className="space-y-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            save();
                        }}
                        noValidate
                    >
                        <div className="space-y-1">
                            <label htmlFor={ids.name} className="text-sm font-medium">
                                Full name
                            </label>
                            <input
                                id={ids.name}
                                value={values.fullName}
                                onChange={(event) => setValues((prev) => ({ ...prev, fullName: event.target.value }))}
                                maxLength={FIELD_LIMITS.name}
                                autoComplete="off"
                                disabled={isSaving}
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div className="space-y-1">
                            <label htmlFor={ids.email} className="text-sm font-medium">
                                Email
                            </label>
                            <input
                                id={ids.email}
                                type="email"
                                value={values.email}
                                onChange={(event) => setValues((prev) => ({ ...prev, email: event.target.value }))}
                                maxLength={FIELD_LIMITS.email}
                                autoComplete="off"
                                disabled={isSaving}
                                className={INPUT_CLASS}
                            />
                        </div>
                        <div className="space-y-1">
                            <label htmlFor={ids.note} className="text-sm font-medium">
                                Note <span className="font-normal text-teal-dark/60">(optional, kept in the history)</span>
                            </label>
                            <textarea
                                id={ids.note}
                                value={values.note}
                                onChange={(event) => setValues((prev) => ({ ...prev, note: event.target.value }))}
                                maxLength={AUDIT_NOTE_MAX_LENGTH}
                                rows={2}
                                placeholder="e.g. Transferred at their written request of 3 Dec"
                                disabled={isSaving}
                                className={INPUT_CLASS}
                            />
                        </div>

                        {error && (
                            <div role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-900">
                                <p className="font-medium">{error.message}</p>
                                {error.hint && <p className="mt-1">{error.hint}</p>}
                            </div>
                        )}

                        <div className="flex flex-wrap justify-end gap-3 pt-1">
                            <button type="button" className="btn-pill btn-cream border border-teal-dark/20" onClick={close} disabled={isSaving}>
                                Cancel
                            </button>
                            <button type="submit" className="btn-pill btn-dark" disabled={isSaving}>
                                {isSaving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                                Save
                            </button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
};
