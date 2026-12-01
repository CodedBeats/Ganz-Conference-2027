import "server-only";

/**
 * The Stripe client and webhook secret, for trusted server code only.
 *
 * @remarks
 * GANZ's Stripe account is shared with their WooCommerce shop, so this is deliberately cautious:
 * the key should be a restricted key (Checkout Sessions: Write, PaymentIntents: Read, Refunds: Write
 * for rejected memberships), and a live
 * key is refused anywhere but the Vercel Production deployment, so a copied `.env.local` or a
 * preview deployment can never take real money. Once registration opens, Production refuses a test
 * key for the same reason in reverse: people would think they had paid. Until then GANZ preview it on
 * prod with test cards ({@link ALLOW_TEST_PAYMENTS_IN_PRODUCTION}).
 *
 * Both values are read with one name per Vercel environment (sandbox values locally and in
 * Preview, live values only in Production). See "STRIPE SETUP" in `tempPlan.md`.
 *
 * @module
 */
import Stripe from "stripe";

/**
 * The Stripe API version every request and webhook payload uses.
 *
 * @remarks
 * Pinned to the version the installed SDK was built for, so its types match what Stripe sends.
 * The webhook endpoints in the Stripe dashboard must be set to this same version - not the
 * account default, which the shop may keep on an older one.
 */
export const STRIPE_API_VERSION = Stripe.API_VERSION;

/**
 * Lets Vercel Production run on a sandbox (test) key.
 *
 * @remarks
 * GANZ test registration on the real domain, admin-only, paying with Stripe test cards, and every
 * registration made that way is saved with `livemode = false`. **Set this to `false` at go-live
 * (P2-34)**, in the same change that swaps Production to the live key and opens `/register`.
 */
export const ALLOW_TEST_PAYMENTS_IN_PRODUCTION = true;

type EnvSource = Record<string, string | undefined>;

/** Whether a key belongs to a sandbox / test mode or to the live account. */
export type StripeKeyMode = "test" | "live";

/**
 * Reads the mode off a secret or restricted key's prefix.
 *
 * @returns `null` for anything that isn't a Stripe secret (`sk_`) or restricted (`rk_`) key,
 * e.g. a publishable key pasted into the wrong variable.
 */
export function stripeKeyMode(key: string): StripeKeyMode | null {
    const match = /^(?:sk|rk)_(test|live)_/.exec(key);
    if (!match) return null;
    return match[1] === "live" ? "live" : "test";
}

export type StripeKeyCheck = { ok: true; key: string; mode: StripeKeyMode } | { ok: false; problem: string };

/**
 * Checks `STRIPE_SECRET_KEY` against the deployment it's running in.
 *
 * @remarks
 * Production is the Vercel Production Branch (`VERCEL_ENV=production`); local dev and previews
 * are everything else. The problem text names the variable, never its value.
 *
 * @param env - Defaults to `process.env`; tests pass their own.
 * @param allowTestInProduction - Defaults to {@link ALLOW_TEST_PAYMENTS_IN_PRODUCTION}; tests pass both.
 */
export function checkStripeKey(
    env: EnvSource = process.env,
    allowTestInProduction: boolean = ALLOW_TEST_PAYMENTS_IN_PRODUCTION,
): StripeKeyCheck {
    const key = env.STRIPE_SECRET_KEY?.trim();
    if (!key) return { ok: false, problem: "STRIPE_SECRET_KEY isn't set" };

    const mode = stripeKeyMode(key);
    if (!mode) return { ok: false, problem: "STRIPE_SECRET_KEY isn't a Stripe secret or restricted key" };

    const isProduction = env.VERCEL_ENV === "production";
    if (mode === "live" && !isProduction) {
        return { ok: false, problem: "STRIPE_SECRET_KEY is a live key, which is only allowed in Vercel Production" };
    }
    if (mode === "test" && isProduction && !allowTestInProduction) {
        return { ok: false, problem: "STRIPE_SECRET_KEY is a test key, but this is Vercel Production" };
    }
    return { ok: true, key, mode };
}

/** A Stripe client and the mode its key is in (saved on each registration as `livemode`). */
export interface StripeConnection {
    stripe: Stripe;
    mode: StripeKeyMode;
}

/**
 * A Stripe client for this deployment.
 *
 * @remarks
 * Created per call, like `createAdminClient`. Retries network failures twice; the same
 * idempotency key goes with every retry, so a retry can't create a second object.
 *
 * @param env - Defaults to `process.env`; tests pass their own.
 * @returns The client and its mode, or `null` (with the reason logged) when the key is missing or
 * not allowed here, so each caller decides how to fail.
 */
export function getStripe(env: EnvSource = process.env): StripeConnection | null {
    const check = checkStripeKey(env);
    if (!check.ok) {
        console.error(`[stripe] ${check.problem}`);
        return null;
    }

    const stripe = new Stripe(check.key, {
        apiVersion: STRIPE_API_VERSION,
        maxNetworkRetries: 2,
        appInfo: { name: "ganz-conference-2027" },
    });
    return { stripe, mode: check.mode };
}

/**
 * The signing secret for the webhook endpoint this deployment receives events on.
 *
 * @remarks
 * Different in each place: locally it's the `whsec_` printed by `stripe listen`; on Vercel it's
 * the signing secret of the endpoint added in the Stripe dashboard for that URL.
 *
 * @param env - Defaults to `process.env`; tests pass their own.
 * @returns The secret, or `null` (logged) when it's missing or doesn't look like one.
 */
export function getWebhookSecret(env: EnvSource = process.env): string | null {
    const secret = env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!secret) {
        console.error("[stripe] STRIPE_WEBHOOK_SECRET isn't set");
        return null;
    }
    if (!secret.startsWith("whsec_")) {
        console.error("[stripe] STRIPE_WEBHOOK_SECRET isn't a webhook signing secret (whsec_...)");
        return null;
    }
    return secret;
}
