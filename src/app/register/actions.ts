"use server";

/**
 * The `/register` form's submit action: saves a pending registration and returns where to pay.
 *
 * @remarks
 * A Server Action is a public POST endpoint, so nothing from the browser is trusted: the input is
 * re-validated, and the price, the tier and the audience are all decided by the database
 * (`create_pending_registration`). Paying happens on Stripe Checkout; the webhook, not the
 * browser, confirms it.
 */

import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { getPageContent } from "@/lib/content/getPageContent";
import { startCheckout } from "@/lib/registration/checkout.server";
import { isHoneypotFilled, formDataToRegistrationInput } from "@/lib/registration/formData";
import { getRegistrationPolicy } from "@/lib/registration/policy";
import { checkRateLimit } from "@/lib/registration/rateLimit.server";
import { registrationInputSchema, toFieldErrors, type CreateRegistrationResult } from "@/lib/registration/schema";

const NOT_OPEN_YET = "Registration isn't open yet. Sign in with the admin account to test this form.";

/**
 * Checks a registration, saves it as pending and returns the Stripe Checkout URL.
 *
 * @remarks
 * In order: the caller must be an admin (only admins can test the form for now, and this endpoint is
 * reachable whatever the page shows), the honeypot (a bot gets an uneventful `idle`), the rate limit
 * (failing closed: every submission now saves something), validation, the policy version (the terms
 * may have changed in the CMS since the page loaded), then {@link startCheckout}.
 */
export async function submitRegistration(
    _previous: CreateRegistrationResult,
    formData: FormData,
): Promise<CreateRegistrationResult> {
    const user = await getCurrentUser();
    if (!user || !isAdminUser(user)) {
        console.warn("[register] rejected a submission from a non-admin");
        return { status: "invalid", fieldErrors: { form: [NOT_OPEN_YET] } };
    }

    if (isHoneypotFilled(formData)) {
        console.warn("[register] honeypot filled, ignoring submission");
        return { status: "idle" };
    }

    if (!(await checkRateLimit("register", { failOpen: false }))) return { status: "error", error: "rate_limited" };

    const parsed = registrationInputSchema.safeParse(formDataToRegistrationInput(formData));
    if (!parsed.success) return { status: "invalid", fieldErrors: toFieldErrors(parsed.error) };
    const input = parsed.data;

    const content = await getPageContent();
    const policy = await getRegistrationPolicy(content.policies, content.register);
    if (input.policyVersion !== policy.version) return { status: "error", error: "policy_changed" };

    const checkout = await startCheckout(input, policy.sha256);
    if (!checkout.ok) return { status: "error", error: checkout.error };
    return { status: "redirect", checkoutUrl: checkout.checkoutUrl };
}
