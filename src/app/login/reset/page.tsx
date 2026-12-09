import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { FORGOT_PASSWORD_PATH, parseRecoveryTokenHash, RESET_LINK_INVALID_MESSAGE } from "@/lib/passwordReset";
import { AuthShell } from "@/components/auth/AuthShell";
import { FormMessage } from "@/components/auth/FormMessage";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { resetPassword } from "../actions";

// The reset link's token is in the URL, so it's kept out of search results and never sent on as a referrer
export const metadata: Metadata = {
    title: "GANZ 2027 - Choose a new password",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
};

/**
 * Where the reset email's link lands: `/login/reset?token_hash=...&type=recovery`.
 *
 * @remarks
 * Loading the page never touches the token (see `resetPassword`). A signed-in admin can also open
 * it without a token to change their password.
 */
const ResetPasswordPage = async ({ searchParams }: PageProps<"/login/reset">) => {
    const { token_hash: tokenHashParam, type } = await searchParams;
    const tokenHash = parseRecoveryTokenHash(tokenHashParam, type);
    const isSignedIn = tokenHash === null && (await getCurrentUser()) !== null;

    if (!tokenHash && !isSignedIn) {
        return (
            <AuthShell heading="Link not valid" intro="This page only works from the link in a password reset email.">
                <div className="flex flex-col gap-5">
                    <FormMessage tone="error">{RESET_LINK_INVALID_MESSAGE}</FormMessage>
                    <Link href={FORGOT_PASSWORD_PATH} className="btn-pill btn-dark w-full">
                        Request a new link
                    </Link>
                </div>
            </AuthShell>
        );
    }

    return (
        <AuthShell
            heading={tokenHash ? "Choose a new password" : "Change your password"}
            intro="Once it's saved you'll be signed out everywhere, then you can sign in with the new one."
        >
            <ResetPasswordForm action={resetPassword} tokenHash={tokenHash} />
        </AuthShell>
    );
};

export default ResetPasswordPage;
