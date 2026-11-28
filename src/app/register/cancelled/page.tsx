import type { Metadata } from "next";
import { ReturnPageView } from "@/components/register/ReturnPageView";
import { parsePublicRef } from "@/lib/registration/returnPage";

// Kept out of search results, and the reference in the URL is never sent on to other sites
export const metadata: Metadata = {
    // Not "payment cancelled": the page shows the real status, which may be paid after all
    title: "Your registration - GANZ Conference 2027",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
};

// Stripe Checkout's cancel URL: /register/cancelled?ref=<public_ref>
const RegisterCancelledPage = async ({ searchParams }: PageProps<"/register/cancelled">) => {
    const { ref } = await searchParams;
    return <ReturnPageView page="cancelled" publicRef={parsePublicRef(ref)} />;
};

export default RegisterCancelledPage;
