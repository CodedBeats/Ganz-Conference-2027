import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { getPageContent } from "@/lib/content/getPageContent";
import { getRegisterCta } from "@/lib/content/site";

interface AuthShellProps {
    heading: string;
    intro: ReactNode;
    children: ReactNode;
}

/**
 * The frame for the login and password reset pages: the site's navbar, a card with the logo and
 * the form, and a note sending attendees back to the site.
 *
 * @remarks
 * The navbar is there so a visitor who lands on `/login` by mistake can get straight back to the
 * site. Its register button comes from the CMS like on every other page.
 */
export const AuthShell = async ({ heading, intro, children }: AuthShellProps) => {
    const content = await getPageContent();
    const registerCta = getRegisterCta(content.registrations);

    return (
        <div className="flex min-h-screen flex-col bg-teal-dark">
            <Navbar registerCta={registerCta} />

            {/* isolate: the ring sits behind the content but still in front of the page background */}
            <main className="relative isolate container-site flex flex-1 flex-col items-center justify-center overflow-hidden py-12 sm:py-16">
                {/* one decorative gold ring, centred on the page, framing the card */}
                <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-[46rem] -translate-x-1/2 -translate-y-1/2 rounded-full border-1 border-gold sm:size-[48rem]"
                />

                <div className="w-full max-w-md">
                    <Link
                        href="/"
                        className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-cream/80 transition-colors hover:text-gold"
                    >
                        <ArrowLeft className="size-4" aria-hidden="true" />
                        Back to the website
                    </Link>

                    <section className="card bg-white text-center text-teal-dark shadow-2xl shadow-black/25">
                        <Image
                            src="/design/logo/GANZLogo_FullColour.png"
                            alt="GANZ - Gestalt Australia & New Zealand"
                            width={96}
                            height={84}
                            priority
                            className="mx-auto mb-6 h-20 w-auto"
                        />
                        <span className="eyebrow mb-2 text-teal">Organiser admin</span>
                        <h1 className="text-3xl leading-tight font-heading sm:text-4xl">{heading}</h1>
                        <div className="mt-3 text-base leading-relaxed text-teal-dark/70">{intro}</div>

                        <div className="mt-8 text-left">{children}</div>
                    </section>

                    {/* for attendees who end up here: there's nothing to sign in to */}
                    <aside className="mt-6 rounded-3xl border border-cream/15 bg-teal-dark/80 px-6 py-5 text-center text-sm leading-relaxed text-cream/75 backdrop-blur-sm">
                        <p>
                            <span className="font-medium text-cream">Coming to the conference?</span> You don&apos;t need an
                            account. This login is only for the GANZ team who look after the site.
                        </p>
                        {registerCta.isOpen && (
                            <a href={registerCta.href} className="btn-pill btn-gold mt-4">
                                {registerCta.label}
                            </a>
                        )}
                    </aside>
                </div>
            </main>
        </div>
    );
};
