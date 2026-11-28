// @vitest-environment node
/**
 * `/register` is admin-only while GANZ test it: the page guard (`requireAdmin`) and the submit
 * action's own check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getUser: vi.fn(),
    redirect: vi.fn((path: string) => {
        throw new Error(`redirect:${path}`);
    }),
    notFound: vi.fn(() => {
        throw new Error("notFound");
    }),
    checkRateLimit: vi.fn(),
    getPageContent: vi.fn(),
    startCheckout: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/lib/registration/rateLimit.server", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/content/getPageContent", () => ({ getPageContent: mocks.getPageContent }));
vi.mock("@/lib/registration/checkout.server", () => ({ startCheckout: mocks.startCheckout }));

import { requireAdmin } from "../src/lib/auth";
import { submitRegistration } from "../src/app/register/actions";
import { getRegistrationPolicy } from "../src/lib/registration/policy";

const signedInAs = (role: string | undefined) =>
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "someone@example.com", app_metadata: { role } } as Partial<User> } });
const signedOut = () => mocks.getUser.mockResolvedValue({ data: { user: null } });

beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("requireAdmin", () => {
    it("sends signed-out visitors to /login", async () => {
        signedOut();
        await expect(requireAdmin()).rejects.toThrow("redirect:/login");
    });

    it("gives a signed-in non-admin a 404", async () => {
        signedInAs(undefined);
        await expect(requireAdmin()).rejects.toThrow("notFound");
    });

    it("lets the admin through", async () => {
        signedInAs("admin");
        await expect(requireAdmin()).resolves.toMatchObject({ id: "user-1" });
    });
});

describe("submitRegistration access", () => {
    it.each([
        ["a signed-out caller", signedOut],
        ["a signed-in non-admin", () => signedInAs("editor")],
    ])("refuses %s before doing any work", async (_label, signIn) => {
        signIn();
        const result = await submitRegistration({ status: "idle" }, new FormData());

        expect(result).toEqual({ status: "invalid", fieldErrors: { form: [expect.stringContaining("isn't open yet")] } });
        expect(mocks.checkRateLimit).not.toHaveBeenCalled();
        expect(mocks.startCheckout).not.toHaveBeenCalled();
    });

    it("lets the admin through to validation, with the rate limit failing closed", async () => {
        signedInAs("admin");
        mocks.checkRateLimit.mockResolvedValue(true);

        const result = await submitRegistration({ status: "idle" }, new FormData());
        expect(mocks.checkRateLimit).toHaveBeenCalledWith("register", { failOpen: false });
        expect(result.status).toBe("invalid");
        expect(result.status === "invalid" && result.fieldErrors.form).toBeUndefined();
    });
});

describe("submitRegistration checkout", () => {
    /** A valid non-member submission, as the form would post it. */
    const validForm = async (overrides: Record<string, string> = {}) => {
        const { version } = await getRegistrationPolicy(undefined, undefined);
        const fields: Record<string, string> = {
            membershipChoice: "non_member",
            ticketOption: "conference_only",
            quotedTier: "early_bird",
            fullName: "Sam Taylor",
            email: "sam@example.com",
            dietary: "none",
            policyAccepted: "on",
            policyVersion: version,
            ...overrides,
        };
        const formData = new FormData();
        for (const [name, value] of Object.entries(fields)) formData.append(name, value);
        return formData;
    };

    beforeEach(() => {
        signedInAs("admin");
        mocks.checkRateLimit.mockResolvedValue(true);
        mocks.getPageContent.mockResolvedValue({ policies: undefined, register: undefined });
    });

    it("saves the registration and returns the Stripe Checkout URL", async () => {
        mocks.startCheckout.mockResolvedValue({ ok: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
        const { sha256 } = await getRegistrationPolicy(undefined, undefined);

        const result = await submitRegistration({ status: "idle" }, await validForm());
        expect(result).toEqual({ status: "redirect", checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
        expect(mocks.startCheckout).toHaveBeenCalledWith(
            expect.objectContaining({ fullName: "Sam Taylor", ticketOption: "conference_only", membership: { choice: "non_member" } }),
            sha256,
        );
    });

    it("passes on why checkout couldn't start", async () => {
        mocks.startCheckout.mockResolvedValue({ ok: false, error: "sold_out" });
        const result = await submitRegistration({ status: "idle" }, await validForm());
        expect(result).toEqual({ status: "error", error: "sold_out" });
    });

    it("asks the person to accept again when the terms changed since the page loaded", async () => {
        const result = await submitRegistration({ status: "idle" }, await validForm({ policyVersion: "000000000000" }));
        expect(result).toEqual({ status: "error", error: "policy_changed" });
        expect(mocks.startCheckout).not.toHaveBeenCalled();
    });

    it("stops at the rate limit without saving anything", async () => {
        mocks.checkRateLimit.mockResolvedValue(false);
        const result = await submitRegistration({ status: "idle" }, await validForm());
        expect(result).toEqual({ status: "error", error: "rate_limited" });
        expect(mocks.startCheckout).not.toHaveBeenCalled();
    });

    it("gives a bot that filled the honeypot nothing", async () => {
        const result = await submitRegistration({ status: "idle" }, await validForm({ hp_extra_info: "spam" }));
        expect(result).toEqual({ status: "idle" });
        expect(mocks.startCheckout).not.toHaveBeenCalled();
    });

    it("never takes a price from the browser", async () => {
        mocks.startCheckout.mockResolvedValue({ ok: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
        const result = await submitRegistration({ status: "idle" }, await validForm({ amount: "1", price_cents: "1" }));
        expect(result.status).toBe("redirect");
        const [input] = mocks.startCheckout.mock.calls.at(-1) ?? [];
        expect(Object.keys(input).some((key) => /amount|price|cents/i.test(key))).toBe(false);
    });
});