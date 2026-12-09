import type { Metadata } from "next";
import { RESET_LINK_LIFETIME } from "@/lib/passwordReset";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { requestPasswordReset } from "../actions";

export const metadata: Metadata = {
    title: "GANZ 2027 - Reset your password",
    robots: { index: false, follow: false },
};

const ForgotPasswordPage = () => (
    <AuthShell
        heading="Forgot your password?"
        intro={`Enter the email you sign in with and we'll send you a link to choose a new password. The link works for ${RESET_LINK_LIFETIME}.`}
    >
        <ForgotPasswordForm action={requestPasswordReset} />
    </AuthShell>
);

export default ForgotPasswordPage;
