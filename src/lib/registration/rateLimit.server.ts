import "server-only";

/**
 * Server-side rate limiting for public form submissions (registration and the admin password reset),
 * stored in Supabase (`hit_rate_limit`).
 *
 * @module
 */
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

/** Limits per action: at most `maxHits` submissions per `windowSeconds` from one IP. */
export const RATE_LIMITS = {
    register: { maxHits: 10, windowSeconds: 10 * 60 },
    // the admin "forgot password" form: each request can send an email, so it's kept tight
    password_reset: { maxHits: 10, windowSeconds: 15 * 60 },
} as const;

export type RateLimitedAction = keyof typeof RATE_LIMITS;

/**
 * The caller's IP, from the headers Vercel sets.
 *
 * @remarks
 * `x-forwarded-for` can be a list (client, then proxies); the client is the first entry.
 */
async function clientIp(): Promise<string | null> {
    const requestHeaders = await headers();
    const forwarded = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
    return forwarded || requestHeaders.get("x-real-ip")?.trim() || null;
}

/**
 * Records a submission and says whether the caller is still within the limit.
 *
 * @remarks
 * The key is a sha256 of the IP, so the table never holds raw addresses, and its rows are cleared
 * after two windows.
 *
 * When the IP is unknown, the secret key isn't configured or the database call fails, it logs why
 * and returns `failOpen`. Registration passes `failOpen: false`, since every submission now saves a
 * registration and starts a Stripe session.
 *
 * @param options.failOpen - What to answer when the limit can't be checked. Defaults to `true`.
 */
export async function checkRateLimit(action: RateLimitedAction, { failOpen = true }: { failOpen?: boolean } = {}): Promise<boolean> {
    const ip = await clientIp();
    const supabase = createAdminClient();
    if (!ip || !supabase) {
        console.warn(
            `[rateLimit:${action}] couldn't check (${ip ? "SUPABASE_SECRET_KEY isn't set" : "no client IP"}), ${failOpen ? "allowing" : "refusing"} the request`,
        );
        return failOpen;
    }

    const { maxHits, windowSeconds } = RATE_LIMITS[action];
    const key = `${action}:${createHash("sha256").update(ip).digest("hex")}`;
    const { data, error } = await supabase.rpc("hit_rate_limit", {
        p_key: key,
        p_max_hits: maxHits,
        p_window_seconds: windowSeconds,
    });

    if (error) {
        console.error(`[rateLimit:${action}] check failed (${error.code}), ${failOpen ? "allowing" : "refusing"} the request`);
        return failOpen;
    }
    if (!data) console.warn(`[rateLimit:${action}] limit reached`);
    return data;
}
