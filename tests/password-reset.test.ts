// @vitest-environment node
/**
 * Admin password reset: the "forgot password" request never says whether an account exists, and a
 * new password is only saved through a recovery link or an existing session, after which every
 * session is signed out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    redirect: vi.fn((path: string) => {
        throw new Error(`redirect:${path}`);
    }),
    checkRateLimit: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    verifyOtp: vi.fn(),
    getUser: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/registration/rateLimit.server", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/supabase/server", () => ({
    createClient: async () => ({
        auth: {
            resetPasswordForEmail: mocks.resetPasswordForEmail,
            verifyOtp: mocks.verifyOtp,
            getUser: mocks.getUser,
            updateUser: mocks.updateUser,
            signOut: mocks.signOut,
        },
    }),
}));

import { requestPasswordReset, resetPassword, type ResetPasswordState } from "../src/app/login/actions";
import {
    newPasswordSchema,
    parseRecoveryTokenHash,
    PASSWORD_CHANGED_REDIRECT,
    RESET_LINK_INVALID_MESSAGE,
    RESET_REQUESTED_MESSAGE,
} from "../src/lib/passwordReset";

const TOKEN = "pkce_0123456789abcdef0123456789abcdef0123456789abcdef01234567";
const FRESH: ResetPasswordState = { error: null, isLinkUsed: false, isLinkInvalid: false };

const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
};

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.checkRateLimit.mockResolvedValue(true);
    mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    mocks.verifyOtp.mockResolvedValue({ data: { user: { id: "admin-1" }, session: {} }, error: null });
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    mocks.updateUser.mockResolvedValue({ data: { user: { id: "admin-1" } }, error: null });
    mocks.signOut.mockResolvedValue({ error: null });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("parseRecoveryTokenHash", () => {
    it("takes a recovery token hash", () => {
        expect(parseRecoveryTokenHash(TOKEN, "recovery")).toBe(TOKEN);
    });

    it("refuses other link types and anything that isn't a token hash", () => {
        expect(parseRecoveryTokenHash(TOKEN, "signup")).toBeNull();
        expect(parseRecoveryTokenHash(TOKEN, undefined)).toBeNull();
        expect(parseRecoveryTokenHash([TOKEN], "recovery")).toBeNull();
        expect(parseRecoveryTokenHash("short", "recovery")).toBeNull();
        expect(parseRecoveryTokenHash(`${TOKEN}&next=//evil.example`, "recovery")).toBeNull();
    });
});

describe("newPasswordSchema", () => {
    it("wants at least 8 characters, typed the same twice", () => {
        expect(newPasswordSchema.safeParse({ password: "short", confirm: "short" }).success).toBe(false);
        expect(newPasswordSchema.safeParse({ password: "long enough", confirm: "long enougH" }).success).toBe(false);
        expect(newPasswordSchema.safeParse({ password: "long enough", confirm: "long enough" }).success).toBe(true);
    });

    it("refuses more than bcrypt's 72", () => {
        const long = "a".repeat(73);
        expect(newPasswordSchema.safeParse({ password: long, confirm: long }).success).toBe(false);
    });
});

describe("requestPasswordReset", () => {
    const request = (email: string) => requestPasswordReset({ status: "idle", message: null }, form({ email }));

    it("sends the link to the normalised address and says the same thing it says for anyone", async () => {
        await expect(request("  Admin@Example.com ")).resolves.toEqual({ status: "sent", message: RESET_REQUESTED_MESSAGE });
        expect(mocks.checkRateLimit).toHaveBeenCalledWith("password_reset");
        expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith("admin@example.com");
    });

    it("refuses a malformed email without asking Supabase", async () => {
        await expect(request("not an email")).resolves.toMatchObject({ status: "error" });
        expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
    });

    it("refuses once the rate limit is reached", async () => {
        mocks.checkRateLimit.mockResolvedValue(false);
        await expect(request("admin@example.com")).resolves.toMatchObject({ status: "error" });
        expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled();
    });

    it("still answers 'sent' when sending fails, so a failure can't reveal a real account", async () => {
        mocks.resetPasswordForEmail.mockResolvedValue({ data: null, error: new AuthError("Error sending recovery email", 500, "unexpected_failure") });
        await expect(request("admin@example.com")).resolves.toEqual({ status: "sent", message: RESET_REQUESTED_MESSAGE });
    });

    it("passes on Supabase's email rate limit", async () => {
        mocks.resetPasswordForEmail.mockResolvedValue({ data: null, error: new AuthError("rate limited", 429, "over_email_send_rate_limit") });
        await expect(request("admin@example.com")).resolves.toMatchObject({ status: "error" });
    });
});

describe("resetPassword", () => {
    const submit = (fields: Record<string, string>, prev: ResetPasswordState = FRESH) =>
        resetPassword(prev, form({ password: "a new password", confirm: "a new password", ...fields }));

    it("verifies the link, saves the password, signs out everywhere and sends them to log in", async () => {
        await expect(submit({ token_hash: TOKEN })).rejects.toThrow(`redirect:${PASSWORD_CHANGED_REDIRECT}`);

        expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: TOKEN });
        expect(mocks.updateUser).toHaveBeenCalledWith({ password: "a new password" });
        expect(mocks.signOut).toHaveBeenCalledWith({ scope: "global" });
    });

    it("checks the password before touching the link, so a typo doesn't use it up", async () => {
        const result = await submit({ token_hash: TOKEN, confirm: "something else" });

        expect(result.error).toBe("The two passwords don't match.");
        expect(mocks.verifyOtp).not.toHaveBeenCalled();
        expect(mocks.updateUser).not.toHaveBeenCalled();
    });

    it("offers a new link when Supabase refuses the token", async () => {
        mocks.verifyOtp.mockResolvedValue({ data: { user: null, session: null }, error: new AuthError("expired", 403, "otp_expired") });

        await expect(submit({ token_hash: TOKEN })).resolves.toEqual({ error: RESET_LINK_INVALID_MESSAGE, isLinkUsed: false, isLinkInvalid: true });
        expect(mocks.updateUser).not.toHaveBeenCalled();
    });

    it("refuses without a link or a session", async () => {
        await expect(submit({})).resolves.toMatchObject({ isLinkInvalid: true });
        expect(mocks.updateUser).not.toHaveBeenCalled();
    });

    it("lets a signed-in admin change their password without a link", async () => {
        mocks.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } } });

        await expect(submit({})).rejects.toThrow(`redirect:${PASSWORD_CHANGED_REDIRECT}`);
        expect(mocks.verifyOtp).not.toHaveBeenCalled();
        expect(mocks.updateUser).toHaveBeenCalledOnce();
    });

    it("keeps the session the link started when Supabase refuses the password, so the next try needs no token", async () => {
        mocks.updateUser.mockResolvedValue({ data: { user: null }, error: new AuthError("weak", 422, "weak_password") });

        const result = await submit({ token_hash: TOKEN });

        expect(result).toMatchObject({ isLinkUsed: true, isLinkInvalid: false });
        expect(result.error).toMatch(/too weak/);
        expect(mocks.signOut).not.toHaveBeenCalled();
    });
});
