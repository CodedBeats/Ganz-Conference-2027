import type { Metadata } from "next";
import { ReturnPageView } from "@/components/register/ReturnPageView";
import { parsePublicRef } from "@/lib/registration/returnPage";

// Kept out of search results, and the reference in the URL is never sent on to other sites
export const metadata: Metadata = {
    title: "Your registration - GANZ Conference 2027",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
};

// Stripe Checkout's success URL: /register/success?ref=<public_ref>
const RegisterSuccessPage = async ({ searchParams }: PageProps<"/register/success">) => {
    const { ref } = await searchParams;
    return <ReturnPageView page="success" publicRef={parsePublicRef(ref)} />;
};

export default RegisterSuccessPage;
