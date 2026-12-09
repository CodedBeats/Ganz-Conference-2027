"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ADMIN_HOME_PATH } from "@/lib/supabase/middleware";
import { handleError } from "@/lib/errors";
import { emailAddressSchema } from "@/lib/registration/schema";
import { checkRateLimit } from "@/lib/registration/rateLimit.server";
import {
    newPasswordSchema,
    parseRecoveryTokenHash,
    PASSWORD_CHANGED_REDIRECT,
    RESET_LINK_INVALID_MESSAGE,
    RESET_REQUESTED_MESSAGE,
} from "@/lib/passwordReset";

export type LoginActionState = { error: string | null };

export async function loginAction(_prevState: LoginActionState, formData: FormData): Promise<LoginActionState> {
    const email = String(formData.get("email") ?? "").trim();
    const password = String(formData.get("password") ?? "");

    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) return { error: handleError(error, "login").message };

    console.log(`[auth] signed in as ${data.user.id}`);

    // outside any try/catch - redirect() works by throwing
    redirect(ADMIN_HOME_PATH);
}

export async function signOutAction(): Promise<void> {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut();

    // still redirect on failure - the proxy sends them back to /admin if the session survived
    if (error) handleError(error, "sign-out");
    else console.log("[auth] signed out");

    redirect("/login");
}

export type ForgotPasswordState = { status: "idle" | "sent" | "error"; message: string | null };

/**
 * Emails a password reset link (the "forgot password" form).
 *
 * @remarks
 * Answers "sent" whether or not the email has an account, and for any failure except a rate
 * limit: Supabase only tries to send for real accounts, so reporting a send failure would tell
 * a stranger the address is an admin's. Failures are logged (code only) for a developer instead.
 */
export async function requestPasswordReset(_prevState: ForgotPasswordState, formData: FormData): Promise<ForgotPasswordState> {
    const parsed = emailAddressSchema.safeParse(formData.get("email") ?? "");
    if (!parsed.success) return { status: "error", message: "Enter a valid email address." };

    if (!(await checkRateLimit("password_reset"))) {
        return { status: "error", message: "Too many reset requests. Please wait a few minutes and try again." };
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data);

    if (error) {
        const handled = handleError(error, "password-reset-request");
        if (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
            return { status: "error", message: handled.message };
        }
    } else {
        console.log("[auth] password reset requested");
    }

    return { status: "sent", message: RESET_REQUESTED_MESSAGE };
}

export type ResetPasswordState = {
    error: string | null;
    /** The link has been used: later tries go through the session it started, and the form stops sending the token. */
    isLinkUsed: boolean;
    /** The link was refused (expired or already used), so the page offers a new one instead of the form. */
    isLinkInvalid: boolean;
};

/**
 * Sets a new password from a reset link, or for an admin who's already signed in.
 *
 * @remarks
 * The token is only verified here, on submit, never when the page loads: mail scanners open
 * links, and a token verified on load would be used up before the admin got to it. Verifying
 * signs the admin in, so if Supabase then refuses the password (too weak, same as before) the
 * next try goes through that session instead of the spent token.
 *
 * A finished change signs out every session (`scope: "global"`), so anyone still signed in with
 * the old password is cut off, and sends the admin to log in with the new one.
 */
export async function resetPassword(prevState: ResetPasswordState, formData: FormData): Promise<ResetPasswordState> {
    const parsed = newPasswordSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
    if (!parsed.success) return { ...prevState, error: parsed.error.issues[0]?.message ?? "Check the new password and try again." };

    const supabase = await createClient();
    const tokenHash = parseRecoveryTokenHash(formData.get("token_hash"), "recovery");

    let userId: string;
    if (tokenHash) {
        const { data, error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
        if (error || !data.user) {
            if (error) handleError(error, "password-reset-verify");
            return { error: RESET_LINK_INVALID_MESSAGE, isLinkUsed: false, isLinkInvalid: true };
        }
        userId = data.user.id;
    } else {
        const { data } = await supabase.auth.getUser();
        if (!data.user) return { error: RESET_LINK_INVALID_MESSAGE, isLinkUsed: false, isLinkInvalid: true };
        userId = data.user.id;
    }

    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error) return { error: handleError(error, "password-reset-update").message, isLinkUsed: true, isLinkInvalid: false };

    console.log(`[auth] password changed for ${userId}`);

    const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
    if (signOutError) handleError(signOutError, "password-reset-sign-out");

    redirect(PASSWORD_CHANGED_REDIRECT);
}
