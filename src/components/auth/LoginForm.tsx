"use client";

import { useActionState } from "react";
import Link from "next/link";
import { loginAction } from "@/app/login/actions";
import { FORGOT_PASSWORD_PATH } from "@/lib/passwordReset";
import { INPUT_CLASS, LABEL_CLASS } from "@/components/register/FormFields";
import { FormMessage } from "@/components/auth/FormMessage";
import { PasswordInput } from "@/components/auth/PasswordInput";

export const LoginForm = () => {
    const [state, formAction, isPending] = useActionState(loginAction, { error: null });

    return (
        <form action={formAction} className="flex flex-col gap-5">
            <div>
                <label htmlFor="login-email" className={LABEL_CLASS}>
                    Email
                </label>
                <input id="login-email" type="email" name="email" required autoFocus autoComplete="email" className={INPUT_CLASS} />
            </div>

            <div>
                <div className="mb-2 flex items-baseline justify-between gap-4">
                    <label htmlFor="login-password" className="font-medium text-teal-dark">
                        Password
                    </label>
                    <Link href={FORGOT_PASSWORD_PATH} className="text-sm text-teal underline-offset-4 hover:underline">
                        Forgot your password?
                    </Link>
                </div>
                <PasswordInput id="login-password" name="password" autoComplete="current-password" />
            </div>

            {state.error && <FormMessage tone="error">{state.error}</FormMessage>}

            <button type="submit" disabled={isPending} className="btn-pill btn-dark mt-1 w-full disabled:opacity-60">
                {isPending ? "Signing in…" : "Sign in"}
            </button>
        </form>
    );
};
