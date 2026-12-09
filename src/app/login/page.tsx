import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ADMIN_HOME_PATH } from "@/lib/supabase/middleware";
import { PASSWORD_CHANGED_MESSAGE } from "@/lib/passwordReset";
import { AuthShell } from "@/components/auth/AuthShell";
import { FormMessage } from "@/components/auth/FormMessage";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = {
    title: "GANZ 2027 - Admin Login",
    robots: { index: false, follow: false },
};

// Checked here with the verified user rather than in the proxy - a revoked session still has a
// validly signed token, and redirecting on that would loop with /admin's own check.
const LoginPage = async ({ searchParams }: PageProps<"/login">) => {
    if (await getCurrentUser()) redirect(ADMIN_HOME_PATH);
    const { reset } = await searchParams;

    return (
        <AuthShell heading="Sign in" intro="Sign in to manage the conference site, tickets and registrations.">
            {reset === "done" && (
                <div className="mb-6">
                    <FormMessage tone="success">{PASSWORD_CHANGED_MESSAGE}</FormMessage>
                </div>
            )}
            <LoginForm />
        </AuthShell>
    );
};

export default LoginPage;
