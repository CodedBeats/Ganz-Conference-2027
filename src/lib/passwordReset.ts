/**
 * Admin password reset: the paths, the new-password rules and the wording, shared by the pages,
 * the forms and the server actions. Client-safe.
 *
 * @remarks
 * The flow: `/login/forgot` asks Supabase to email a recovery link
 * (`supabase.auth.resetPasswordForEmail`). The "Reset Password" email template links to
 * {@link RESET_PASSWORD_PATH} with `?token_hash=...&type=recovery`, and that page only verifies the
 * token when the form is submitted, so a mail scanner opening the link can't use it up. The local
 * template is `supabase/templates/recovery.html` (wired up in `supabase/config.toml`); the hosted
 * project's template has to be set to the same link in the Supabase dashboard.
 *
 * @module
 */
import { z } from "zod";

export const LOGIN_PATH = "/login";
export const FORGOT_PASSWORD_PATH = "/login/forgot";
export const RESET_PASSWORD_PATH = "/login/reset";

/** Where a finished reset lands: the login page with {@link PASSWORD_CHANGED_MESSAGE} showing. */
export const PASSWORD_CHANGED_REDIRECT = `${LOGIN_PATH}?reset=done`;

/** Longer than Supabase's minimum of 6, which is too short for the one account that runs the site. */
export const PASSWORD_MIN_LENGTH = 8;

/** Supabase hashes passwords with bcrypt, which ignores anything past 72 bytes, and refuses longer ones. */
export const PASSWORD_MAX_LENGTH = 72;

/** How long a reset link lasts: Supabase's email OTP expiry (`otp_expiry`, 1 hour locally and on the hosted project). */
export const RESET_LINK_LIFETIME = "1 hour";

/**
 * Shown after any reset request that wasn't refused for being too frequent.
 *
 * @remarks
 * The same whether or not the email has an account, so the form can't be used to find out which
 * addresses are admins.
 */
export const RESET_REQUESTED_MESSAGE = `If that email belongs to an admin account, a link to choose a new password is on its way. It works for ${RESET_LINK_LIFETIME}.`;

export const RESET_LINK_INVALID_MESSAGE = "This reset link has expired or has already been used. Request a new one below.";

export const PASSWORD_CHANGED_MESSAGE = "Your password has been changed. Sign in with your new password.";

/** The new-password form: the password twice. */
export const newPasswordSchema = z
    .object({
        password: z
            .string()
            .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
            .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters.`),
        confirm: z.string(),
    })
    .refine((values) => values.password === values.confirm, { message: "The two passwords don't match.", path: ["confirm"] });

// Supabase's token hashes are hex, with a `pkce_` prefix when the request came through the SSR client
const TOKEN_HASH_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * The recovery token hash from a reset link's query (or the form's hidden field), or `null`.
 *
 * @remarks
 * Only `type=recovery` links count: the same page must never verify a
 * sign-up or email-change token. Anything that doesn't look like a token hash is dropped rather
 * than sent to Supabase.
 *
 * @param tokenHash - The `token_hash` value, as it came in.
 * @param type - The link's `type` value. Required, so a link without one counts as not a recovery link; the
 * form's hidden field, which only ever holds a recovery token, passes `"recovery"`.
 */
export function parseRecoveryTokenHash(tokenHash: unknown, type: unknown): string | null {
    if (type !== "recovery" || typeof tokenHash !== "string") return null;
    return TOKEN_HASH_PATTERN.test(tokenHash) ? tokenHash : null;
}
