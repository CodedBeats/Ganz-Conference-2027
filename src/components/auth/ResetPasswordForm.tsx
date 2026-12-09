"use client";

import { useActionState } from "react";
import Link from "next/link";
import type { ResetPasswordState } from "@/app/login/actions";
import { FORGOT_PASSWORD_PATH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/passwordReset";
import { HINT_CLASS, LABEL_CLASS } from "@/components/register/FormFields";
import { FormMessage } from "@/components/auth/FormMessage";
import { PasswordInput } from "@/components/auth/PasswordInput";

interface ResetPasswordFormProps {
    /** `resetPassword`, passed in so the form can be tested without server code. */
    action: (prevState: ResetPasswordState, formData: FormData) => Promise<ResetPasswordState>;
    /** The reset link's token hash, or `null` for an admin who's already signed in. */
    tokenHash: string | null;
}

/**
 * The new password, twice.
 *
 * @remarks
 * Sends the link's token with the first try only: once the server has used it (`isLinkUsed`),
 * later tries go through the session it started. A refused link swaps the form for a way to
 * request a new one.
 */
export const ResetPasswordForm = ({ action, tokenHash }: ResetPasswordFormProps) => {
    const [state, formAction, isPending] = useActionState(action, { error: null, isLinkUsed: false, isLinkInvalid: false });

    if (state.isLinkInvalid) {
        return (
            <div className="flex flex-col gap-5">
                <FormMessage tone="error">{state.error}</FormMessage>
                <Link href={FORGOT_PASSWORD_PATH} className="btn-pill btn-dark w-full">
                    Request a new link
                </Link>
            </div>
        );
    }

    return (
        <form action={formAction} className="flex flex-col gap-5">
            {tokenHash && !state.isLinkUsed && <input type="hidden" name="token_hash" value={tokenHash} />}

            <div>
                <label htmlFor="reset-password" className={LABEL_CLASS}>
                    New password
                </label>
                <p id="reset-password-hint" className={HINT_CLASS}>
                    At least {PASSWORD_MIN_LENGTH} characters. A short phrase is easier to remember than a jumble.
                </p>
                <PasswordInput
                    id="reset-password"
                    name="password"
                    autoComplete="new-password"
                    autoFocus
                    minLength={PASSWORD_MIN_LENGTH}
                    maxLength={PASSWORD_MAX_LENGTH}
                    aria-describedby="reset-password-hint"
                />
            </div>

            <div>
                <label htmlFor="reset-confirm" className={LABEL_CLASS}>
                    Type it again
                </label>
                <PasswordInput id="reset-confirm" name="confirm" autoComplete="new-password" maxLength={PASSWORD_MAX_LENGTH} />
            </div>

            {state.error && <FormMessage tone="error">{state.error}</FormMessage>}

            <button type="submit" disabled={isPending} className="btn-pill btn-dark mt-1 w-full disabled:opacity-60">
                {isPending ? "Saving…" : "Save new password"}
            </button>
        </form>
    );
};
