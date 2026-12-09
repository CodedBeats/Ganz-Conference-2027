"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ForgotPasswordState } from "@/app/login/actions";
import { LOGIN_PATH } from "@/lib/passwordReset";
import { INPUT_CLASS, LABEL_CLASS } from "@/components/register/FormFields";
import { FormMessage } from "@/components/auth/FormMessage";

interface ForgotPasswordFormProps {
    /** `requestPasswordReset`, passed in so the form can be tested without server code. */
    action: (prevState: ForgotPasswordState, formData: FormData) => Promise<ForgotPasswordState>;
}

/** Asks for the admin's email and has Supabase send a reset link. */
export const ForgotPasswordForm = ({ action }: ForgotPasswordFormProps) => {
    const [state, formAction, isPending] = useActionState(action, { status: "idle", message: null });

    return (
        <form action={formAction} className="flex flex-col gap-5">
            <div>
                <label htmlFor="forgot-email" className={LABEL_CLASS}>
                    Email
                </label>
                <input id="forgot-email" type="email" name="email" required autoFocus autoComplete="email" className={INPUT_CLASS} />
            </div>

            {state.status === "sent" && (
                <FormMessage tone="success">
                    {state.message} If it doesn&apos;t arrive within a few minutes, check your spam folder.
                </FormMessage>
            )}
            {state.status === "error" && <FormMessage tone="error">{state.message}</FormMessage>}

            <button type="submit" disabled={isPending} className="btn-pill btn-dark mt-1 w-full disabled:opacity-60">
                {isPending ? "Sending…" : state.status === "sent" ? "Send another link" : "Email me a reset link"}
            </button>

            <Link href={LOGIN_PATH} className="inline-flex items-center justify-center gap-2 text-sm text-teal underline-offset-4 hover:underline">
                <ArrowLeft className="size-4" aria-hidden="true" />
                Back to sign in
            </Link>
        </form>
    );
};
