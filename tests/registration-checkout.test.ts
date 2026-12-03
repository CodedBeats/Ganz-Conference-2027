// @vitest-environment node
/**
 * Starting a payment (P2-15): the exact Checkout Session parameters, the double-submit key, the
 * return URLs, and `startCheckout`'s handling of a repeat submission and of Stripe failing.
 *
 * Supabase and Stripe are stand-ins here; `create_pending_registration` itself is covered against
 * the real database in `tests/db`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
    createAdminClient: vi.fn(),
    getStripe: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/stripe/server", () => ({ getStripe: mocks.getStripe }));

import {
    buildCheckoutSessionParams,
    checkoutIdempotencyKey,
    checkoutReturnUrl,
    registrationDedupeKey,
    siteOrigin,
    type CheckoutRegistration,
} from "../src/lib/registration/checkout";
import { startCheckout } from "../src/lib/registration/checkout.server";
import { CHECKOUT_TAX } from "../src/lib/registration/config";
import { toCents } from "../src/lib/registration/money";
import { registrationInputSchema, type RegistrationInput } from "../src/lib/registration/schema";

const REGISTRATION_ID = "6f1c2a9e-3b7d-4c55-9a1e-2f4b8d6c0e11";
const PUBLIC_REF = "0123456789abcdef0123456789abcdef";
const SHA = "a".repeat(64);
const ORIGIN = "https://ganzconference2027.com.au";

const input = (overrides: Record<string, unknown> = {}): RegistrationInput =>
    registrationInputSchema.parse({
        ticketOption: "conference_only",
        quotedTier: "early_bird",
        fullName: "Sam Taylor",
        email: "sam@example.com",
        membership: { choice: "non_member" },
        dietary: ["none"],
        policyAccepted: true,
        policyVersion: "abc123def456",
        ...overrides,
    });

const registration = (overrides: Partial<CheckoutRegistration> = {}): CheckoutRegistration => ({
    id: REGISTRATION_ID,
    publicRef: PUBLIC_REF,
    ticketOption: "conference_only",
    audience: "non_member",
    tier: "early_bird",
    price: toCents(63500),
    email: "sam@example.com",
    checkoutExpiresAt: new Date("2027-01-10T09:35:00Z"),
    ...overrides,
});

describe("buildCheckoutSessionParams", () => {
    const params = buildCheckoutSessionParams(registration(), ORIGIN);

    it("charges the price snapshot in AUD, once, by card only", () => {
        expect(params.mode).toBe("payment");
        expect(params.allowed_payment_method_types).toEqual(["card"]);
        expect(params.line_items).toHaveLength(1);
        expect(params.line_items?.[0]).toMatchObject({ quantity: 1, price_data: { currency: "aud", unit_amount: 63500 } });
    });

    it("describes the ticket, the price it was charged at, the dates and GST", () => {
        const product = params.line_items?.[0].price_data?.product_data;
        expect(product?.name).toBe("GANZ Conference 2027 - Three-day conference only");
        expect(product?.description).toContain("Early Bird non-member price.");
        expect(product?.description).toContain("June 2027");
        expect(product?.description).toContain(CHECKOUT_TAX.note);
        expect(product?.description).not.toContain("workshop");

        const workshop = buildCheckoutSessionParams(registration({ ticketOption: "conference_workshop", audience: "member" }), ORIGIN);
        expect(workshop.line_items?.[0].price_data?.product_data?.description).toMatch(/^Early Bird GANZ member price. Pre-conference workshop/);
    });

    it("marks the session and its payment intent as ours, with the registration id", () => {
        const metadata = { source: "ganz-conference-2027", registration_id: REGISTRATION_ID };
        expect(params.client_reference_id).toBe(REGISTRATION_ID);
        expect(params.metadata).toEqual(metadata);
        expect(params.payment_intent_data?.metadata).toEqual(metadata);
    });

    it("prefills the email and expires with the registration's place hold", () => {
        expect(params.customer_email).toBe("sam@example.com");
        // Stripe's own receipt goes to the same address in live mode, whatever the account setting
        expect(params.payment_intent_data?.receipt_email).toBe("sam@example.com");
        expect(params.expires_at).toBe(Math.floor(new Date("2027-01-10T09:35:00Z").getTime() / 1000));
    });

    it("comes back to the return pages by public reference, never the id", () => {
        expect(params.success_url).toBe(`${ORIGIN}/register/success?ref=${PUBLIC_REF}`);
        expect(params.cancel_url).toBe(`${ORIGIN}/register/cancelled?ref=${PUBLIC_REF}`);
        expect(params.success_url).not.toContain(REGISTRATION_ID);
    });

    it("creates no invoice while GANZ only need a receipt (P2-03 item 8)", () => {
        expect(CHECKOUT_TAX.createInvoice).toBe(false);
        expect(params.invoice_creation).toBeUndefined();
    });

    it("leaves out personal details beyond the email", () => {
        expect(JSON.stringify(params)).not.toContain("Sam Taylor");
    });
});

describe("siteOrigin", () => {
    it("uses the real domain in Production, the branch URL in previews and localhost in dev", () => {
        expect(siteOrigin({ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "ganzconference2027.com.au" })).toBe(
            "https://ganzconference2027.com.au",
        );
        expect(siteOrigin({ VERCEL_ENV: "preview", VERCEL_BRANCH_URL: "ganz-git-master.vercel.app", VERCEL_URL: "ganz-abc123.vercel.app" })).toBe(
            "https://ganz-git-master.vercel.app",
        );
        expect(siteOrigin({ VERCEL_ENV: "preview", VERCEL_URL: "ganz-abc123.vercel.app" })).toBe("https://ganz-abc123.vercel.app");
        expect(siteOrigin({})).toBe("http://localhost:3000");
        expect(siteOrigin({ PORT: "3001" })).toBe("http://localhost:3001");
    });

    it("builds return URLs with the reference encoded", () => {
        expect(checkoutReturnUrl("http://localhost:3000", "cancelled", PUBLIC_REF)).toBe(
            `http://localhost:3000/register/cancelled?ref=${PUBLIC_REF}`,
        );
    });
});

describe("registrationDedupeKey", () => {
    it("is the same for the same answers, whatever order the dietary options were ticked in", async () => {
        const first = await registrationDedupeKey(input({ dietary: ["vegan", "gluten_free"] }), SHA);
        const second = await registrationDedupeKey(input({ dietary: ["gluten_free", "vegan"] }), SHA);
        expect(first).toMatch(/^[0-9a-f]{64}$/);
        expect(second).toBe(first);
    });

    it("changes with any answer, the tier shown or the terms", async () => {
        const base = await registrationDedupeKey(input(), SHA);
        const variants = [
            input({ ticketOption: "conference_workshop" }),
            input({ quotedTier: "full" }),
            input({ fullName: "Sam Taylor-Jones" }),
            input({ email: "sam2@example.com" }),
            input({ accessRequirements: "Step-free access" }),
            input({ membership: { choice: "current_member", name: "Sam Taylor", email: "sam@example.com" } }),
        ];
        for (const variant of variants) expect(await registrationDedupeKey(variant, SHA)).not.toBe(base);
        expect(await registrationDedupeKey(input(), "b".repeat(64))).not.toBe(base);
    });
});

describe("startCheckout", () => {
    const createdRow = (overrides: Record<string, unknown> = {}) => ({
        registration_id: REGISTRATION_ID,
        public_ref: PUBLIC_REF,
        price_cents: 63500,
        tier: "early_bird",
        checkout_expires_at: "2027-01-10T09:35:00Z",
        is_existing: false,
        stripe_checkout_session_id: null,
        ...overrides,
    });

    let rpc: ReturnType<typeof vi.fn>;
    let savedSessionId: string | null;
    let saveSucceeds: boolean;
    const stripe = {
        checkout: {
            sessions: {
                create: vi.fn(),
                retrieve: vi.fn(),
                expire: vi.fn(),
            },
        },
    };

    beforeEach(() => {
        savedSessionId = null;
        saveSucceeds = true;
        rpc = vi.fn(async (name: string) => {
            if (name === "create_pending_registration") return { data: [createdRow()], error: null };
            if (name === "abandon_unstarted_checkout") return { data: true, error: null };
            throw new Error(`unexpected rpc ${name}`);
        });

        const update = (values: { stripe_checkout_session_id: string }) => {
            const query = {
                eq: () => query,
                is: () => query,
                select: async () => {
                    if (!saveSucceeds) return { data: [], error: null };
                    savedSessionId = values.stripe_checkout_session_id;
                    return { data: [{ id: REGISTRATION_ID }], error: null };
                },
            };
            return query;
        };
        const select = () => ({ eq: () => ({ single: async () => ({ data: { stripe_checkout_session_id: savedSessionId }, error: null }) }) });

        mocks.createAdminClient.mockReturnValue({ rpc, from: () => ({ update, select }) });
        mocks.getStripe.mockReturnValue({ stripe, mode: "test" });
        stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });

        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("saves the registration, creates its session and saves the session id", async () => {
        const result = await startCheckout(input(), SHA);

        expect(result).toEqual({ ok: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
        expect(rpc).toHaveBeenCalledWith(
            "create_pending_registration",
            expect.objectContaining({
                p_policy_text_sha256: SHA,
                p_dedupe_key: await registrationDedupeKey(input(), SHA),
                p_livemode: false,
            }),
        );
        expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
            expect.objectContaining({ client_reference_id: REGISTRATION_ID, expires_at: Math.floor(Date.parse("2027-01-10T09:35:00Z") / 1000) }),
            { idempotencyKey: checkoutIdempotencyKey(REGISTRATION_ID) },
        );
        expect(savedSessionId).toBe("cs_test_1");
    });

    it("saves live registrations as live", async () => {
        mocks.getStripe.mockReturnValue({ stripe, mode: "live" });
        await startCheckout(input(), SHA);
        expect(rpc).toHaveBeenCalledWith("create_pending_registration", expect.objectContaining({ p_livemode: true }));
    });

    it("passes on the database's refusals without touching Stripe", async () => {
        for (const refusal of ["sold_out", "tier_changed", "price_unavailable"]) {
            rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: refusal } });
            expect(await startCheckout(input(), SHA)).toEqual({ ok: false, error: refusal });
        }
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("says payment is unavailable for any other database error", async () => {
        rpc.mockResolvedValueOnce({ data: null, error: { code: "08006", message: "connection failure" } });
        expect(await startCheckout(input(), SHA)).toEqual({ ok: false, error: "payment_unavailable" });
    });

    it("says payment is unavailable when Stripe isn't configured, before saving anything", async () => {
        mocks.getStripe.mockReturnValue(null);
        expect(await startCheckout(input(), SHA)).toEqual({ ok: false, error: "payment_unavailable" });
        expect(rpc).not.toHaveBeenCalled();
    });

    it("abandons the registration when Stripe can't create the session", async () => {
        stripe.checkout.sessions.create.mockRejectedValue(Object.assign(new Error("Invalid email address: sam@example.com"), { type: "StripeInvalidRequestError", requestId: "req_123" }));

        expect(await startCheckout(input(), SHA)).toEqual({ ok: false, error: "payment_unavailable" });
        expect(rpc).toHaveBeenCalledWith("abandon_unstarted_checkout", { p_registration_id: REGISTRATION_ID });

        // the Stripe message can quote personal details, so only its type and request id are logged
        const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
        expect(logged).toContain("req_123");
        expect(logged).not.toContain("sam@example.com");
    });

    it("closes the session and abandons the registration when its id can't be saved", async () => {
        saveSucceeds = false;
        expect(await startCheckout(input(), SHA)).toEqual({ ok: false, error: "payment_unavailable" });
        expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_test_1");
        expect(rpc).toHaveBeenCalledWith("abandon_unstarted_checkout", { p_registration_id: REGISTRATION_ID });
    });

    it("sends a repeat submission back to its open session instead of making another", async () => {
        rpc.mockResolvedValueOnce({ data: [createdRow({ is_existing: true, stripe_checkout_session_id: "cs_test_1" })], error: null });
        stripe.checkout.sessions.retrieve.mockResolvedValue({ id: "cs_test_1", status: "open", url: "https://checkout.stripe.com/c/pay/cs_test_1" });

        expect(await startCheckout(input(), SHA)).toEqual({ ok: true, checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1" });
        expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    });

    it("sends a repeat submission that already paid to the success page", async () => {
        rpc.mockResolvedValueOnce({ data: [createdRow({ is_existing: true, stripe_checkout_session_id: "cs_test_1" })], error: null });
        stripe.checkout.sessions.retrieve.mockResolvedValue({ id: "cs_test_1", status: "complete", url: null });

        const result = await startCheckout(input(), SHA);
        expect(result).toEqual({ ok: true, checkoutUrl: `http://localhost:3000/register/success?ref=${PUBLIC_REF}` });
    });

    it("finishes a repeat whose session was never saved with the same idempotency key", async () => {
        rpc.mockResolvedValueOnce({ data: [createdRow({ is_existing: true })], error: null });

        expect(await startCheckout(input(), SHA)).toMatchObject({ ok: true });
        expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(expect.anything(), { idempotencyKey: checkoutIdempotencyKey(REGISTRATION_ID) });
    });
});
