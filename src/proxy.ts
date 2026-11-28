import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
    return updateSession(request);
}

// api/stripe is skipped: Stripe's webhook calls carry no session, so refreshing one is wasted work
export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon\\.ico|design/|api/stripe/).*)"],
};
