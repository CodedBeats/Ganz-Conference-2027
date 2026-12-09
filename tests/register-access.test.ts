// @vitest-environment node
/**
 * `/register` is open to everyone since go-live (P2-34): a signed-out visitor can load the page and
 * submit, still through the honeypot, the rate limit and the schema, while `/admin` keeps its login.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { makePricing } from "./fixtures/pricing";

const mocks = vi.hoisted(() => ({
    getUser: vi.fn(),
    getClaims: vi.fn(),
    redirect: vi.fn((path: string) => {
        throw new Error(`redirect:${path}`);
    }),
    notFound: vi.fn(() => {
        throw new Error("notFound");
    }),
    checkRateLimit: vi.fn(),
    getPageContent: vi.fn(),
    getPricing: vi.fn(),
    startCheckout: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: mocks.getClaims } }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/lib/registration/rateLimit.server", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/content/getPageContent", () => ({ getPageContent: mocks.getPageContent }));
vi.mock("@/lib/registration/queries.server", () => ({ getPricing: mocks.getPricing }));
vi.mock("@/lib/registration/checkout.server", () => ({ startCheckout: mocks.startCheckout }));

import { updateSession } from "../src/lib/supabase/middleware";
import RegisterPage, { metadata as registerMetadata } from "../src/app/register/page";
import { metadata as successMetadata } from "../src/app/register/success/page";
import { metadata as cancelledMetadata } from "../src/app/register/cancelled/page";
import { submitRegistration } from "../src/app/register/actions";
import { getRegistrationPolicy } from "../src/lib/registration/policy";

const signedInAs = (role: string | undefined) =>
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "someone@example.com", app_metadata: { role } } as Partial<User> } });
const signedOut = () => mocks.getUser.mockResolvedValue({ data: { user: null } });

beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    signedOut();
    mocks.getClaims.mockResolvedValue({ data: null });
    mocks.getPageContent.mockResolvedValue({ policies: undefined, register: undefined });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("the proxy", () => {
    const visit = (path: string) => updateSession(new NextRequest(`https://example.com${path}`));

    it.each(["/register", "/register/success?ref=abc", "/register/cancelled?ref=abc"])("lets a signed-out visitor open %s", async (path) => {
        const response = await visit(path);
        expect(response.headers.get("location")).toBeNull();
    });

    it.each(["/admin", "/admin/attendees", "/admin/summary/export"])("still sends a signed-out visitor from %s to /login", async (path) => {
        const response = await visit(path);
        expect(response.headers.get("location")).toBe("https://example.com/login");
    });
});

describe("the /register page", () => {
    it("loads for a signed-out visitor without asking who they are", async () => {
        mocks.getPricing.mockResolvedValue(makePricing());
        await expect(RegisterPage({ searchParams: Promise.resolve({}) } as Parameters<typeof RegisterPage>[0])).resolves.toBeTruthy();
        expect(mocks.getUser).not.toHaveBeenCalled();
        expect(mocks.redirect).not.toHaveBeenCalled();
        expect(mocks.notFound).not.toHaveBeenCalled();
    });

    it("can be indexed, while the Stripe return pages stay noindex and send no referrer", () => {
        expect(registerMetadata.robots).toBeUndefined();
        for (const metadata of [successMetadata, cancelledMetadata]) {
            expect(metadata.robots).toEqual({ index: false, follow: false });
            expect(metadata.referrer).toBe("no-referrer");
        }
    });
});

describe("submitRegistration access", () => {
    it.each([
        ["a signed-out visitor", signedOut],
        ["a signed-in non-admin", () => signedInAs("editor")],
        ["the admin", () => signedInAs("admin")],
    ])("takes %s through to validation, with the rate limit failing closed", async (_label, signIn) => {
        signIn();
        mocks.checkRateLimit.mockResolvedValue(true);

        const result = await submitRegistration({ status: "idle" }, new FormData());
        expect(mocks.checkRateLimit).toHaveBeenCalledWith("register", { failOpen: false });
        expect(result.status).toBe("invalid");
        expect(result.status === "invalid" && result.fieldErrors.form).toBeUndefined();
        expect(mocks.startCheckout).not.toHaveBeenCalled();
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
        mocks.checkRateLimit.mockResolvedValue(true);
    });

    it("saves a signed-out visitor's registration and returns the Stripe Checkout URL", async () => {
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