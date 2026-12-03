import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
    return updateSession(request);
}

// api/stripe and api/cron are skipped: Stripe's webhook and Vercel Cron carry no session, so refreshing one is wasted work
export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon\\.ico|design/|api/stripe/|api/cron/).*)"],
};
