import Link from "next/link";
import { SignOutButton } from "@/components/auth/SignOutButton";
import { RESET_PASSWORD_PATH } from "@/lib/passwordReset";

interface AdminHeaderProps {
    email: string | undefined;
    role: string;
}

export const AdminHeader = ({ email, role }: AdminHeaderProps) => {
    return (
        // sticky only from md up: on a phone it wraps to several lines and would eat the screen.
        // the sections' scroll-mt follows suit (small on mobile, md:scroll-mt-28 beside the sticky header)
        <header className="z-10 bg-teal-dark text-cream md:sticky md:top-0">
            {/* one line from md up keeps the height fixed - AdminSidebar's sticky offset and the
                sections' md:scroll-mt both assume it */}
            <div className="container-site flex flex-wrap items-center justify-between gap-x-6 gap-y-4 py-5 md:flex-nowrap">
                <div className="shrink-0">
                    <span className="eyebrow mb-1 text-gold">Admin</span>
                    <p className="text-2xl leading-tight font-heading">GANZ 2027 Dashboard</p>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-3 md:flex-nowrap">
                    <div className="flex min-w-0 flex-col">
                        <p className="flex min-w-0 flex-wrap items-center gap-3 text-cream/80 md:flex-nowrap">
                            <span className="truncate font-medium text-cream">{email}</span>
                            <span className="eyebrow shrink-0 rounded-full bg-cream/10 px-3 py-1 text-gold">{role}</span>
                        </p>
                        <Link
                            href={RESET_PASSWORD_PATH}
                            className="mt-1 self-start text-sm text-cream/70 underline-offset-4 transition-colors hover:text-gold hover:underline"
                        >
                            Change password
                        </Link>
                    </div>
                    {/* only the email gives way when space runs out */}
                    <Link href="/" className="btn-pill btn-gold shrink-0 whitespace-nowrap">
                        View site →
                    </Link>
                    <SignOutButton className="whitespace-nowrap" />
                </div>
            </div>
        </header>
    );
};