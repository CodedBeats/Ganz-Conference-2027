import type { Metadata } from "next";
import { ReturnPageView } from "@/components/register/ReturnPageView";
import { isDifferenceReturn, parsePublicRef } from "@/lib/registration/returnPage";

// Kept out of search results, and the reference in the URL is never sent on to other sites
export const metadata: Metadata = {
    // Not "payment cancelled": the page shows the real status, which may be paid after all
    title: "Your registration - GANZ Conference 2027",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
};

// Stripe Checkout's cancel URL: /register/cancelled?ref=<public_ref> (plus &for=difference from a "pay the difference" link)
const RegisterCancelledPage = async ({ searchParams }: PageProps<"/register/cancelled">) => {
    const { ref, for: purpose } = await searchParams;
    return <ReturnPageView page="cancelled" publicRef={parsePublicRef(ref)} isDifference={isDifferenceReturn(purpose)} />;
};

export default RegisterCancelledPage;
